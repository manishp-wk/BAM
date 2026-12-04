"""The CubeSandbox access gateway: authentication, ownership, quotas, request policy, reconcile.

Real HTTP against a fake CubeAPI and a fake CubeProxy running in this process (no host needed).
The names follow the gateway's rules, so a failing test says which rule broke.
"""

import http.client
import http.server
import importlib.util
import ipaddress
import json
import sys
import threading
import time
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest

_DIR = Path(__file__).parents[3] / "compose" / "sandbox-host"


def _load(name: str):  # type: ignore[no-untyped-def]
    spec = importlib.util.spec_from_file_location(name, _DIR / f"{name}.py")
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod  # dataclasses resolve their module here
    spec.loader.exec_module(mod)
    return mod


gw = _load("cube_gateway")
keys = _load("cube_keys")


class FakeCube:
    """A CubeAPI and CubeProxy stand-in that records what the gateway sent upstream."""

    def __init__(self) -> None:
        self.sandboxes: dict[str, dict[str, Any]] = {}
        self.requests: list[tuple[str, str, dict[str, str], bytes]] = []
        self.counter = 0
        outer = self

        class Api(http.server.BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.0"

            def log_message(self, *a) -> None:  # type: ignore[no-untyped-def]
                return

            def _body(self) -> bytes:
                return self.rfile.read(int(self.headers.get("Content-Length") or 0))

            def _json(self, status: int, obj) -> None:  # type: ignore[no-untyped-def]
                data = json.dumps(obj).encode()
                self.send_response(status)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def do_POST(self) -> None:
                body = self._body()
                outer.requests.append(("POST", self.path, dict(self.headers), body))
                if self.path == "/sandboxes":
                    outer.counter += 1
                    sid = f"sbx{outer.counter:06d}"
                    outer.sandboxes[sid] = {
                        "sandboxID": sid,
                        "startedAt": "2026-12-03T10:00:00Z",
                        "metadata": json.loads(body).get("metadata"),
                    }
                    self._json(201, {"sandboxID": sid, "envdAccessToken": "envd-secret"})
                else:
                    self._json(200, {})

            def do_GET(self) -> None:
                outer.requests.append(("GET", self.path, dict(self.headers), b""))
                path = self.path.split("?")[0]
                if path in ("/sandboxes", "/v2/sandboxes"):
                    self._json(200, list(outer.sandboxes.values()))
                elif path.startswith("/v2/sandboxes/"):
                    self._json(200, {"logs": []})
                elif path.startswith("/sandboxes/"):
                    sid = self.path.split("/")[2]
                    (
                        self._json(200, outer.sandboxes[sid])
                        if sid in outer.sandboxes
                        else self._json(404, {})
                    )
                else:
                    self._json(200, {"templates": []})

            def do_DELETE(self) -> None:
                outer.requests.append(("DELETE", self.path, dict(self.headers), b""))
                sid = self.path.split("/")[2]
                existed = outer.sandboxes.pop(sid, None) is not None
                self._json(204 if existed else 404, {})

            def do_PUT(self) -> None:
                self.do_POST()

            def do_PATCH(self) -> None:
                self.do_POST()

        class Proxy(http.server.BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.0"

            def log_message(self, *a) -> None:  # type: ignore[no-untyped-def]
                return

            def do_GET(self) -> None:
                outer.requests.append(("PROXY", self.path, dict(self.headers), b""))
                data = f"host={self.headers.get('Host')}".encode()
                self.send_response(200)
                self.end_headers()
                self.wfile.write(data[:8])
                self.wfile.flush()
                self.wfile.write(data[8:])

            def do_POST(self) -> None:
                self.do_GET()

        self.api = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Api)
        self.proxy = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Proxy)
        for s in (self.api, self.proxy):
            threading.Thread(target=s.serve_forever, daemon=True).start()

    def close(self) -> None:
        self.api.shutdown()
        self.proxy.shutdown()


EVIDENCE_TOKEN = "internal-reader-token-never-given-to-callers"  # noqa: S105
MOCK_TOKEN = "internal-mock-control-token-never-given-to-callers"  # noqa: S105


class FakeMock:
    """The shared mock API's control endpoint: bearer token, `/_control/runs/<id>[/journal]`."""

    def __init__(self, tmp_path: Path) -> None:
        self.seen: list[tuple[str, str, str, bytes]] = []  # (method, path, Authorization, body)
        outer = self

        class H(http.server.BaseHTTPRequestHandler):
            def log_message(self, *a) -> None:  # type: ignore[no-untyped-def]
                return

            def _do(self) -> None:
                body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
                outer.seen.append(
                    (
                        self.command,
                        self.path,
                        self.headers.get("Authorization", ""),
                        body,
                    )
                )
                data = b'{"entries": []}' if self.path.endswith("/journal") else b""
                self.send_response(200 if data else 204)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            do_GET = do_PUT = do_DELETE = _do  # noqa: N815

        self.srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H)
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        self.token_file = str(tmp_path / "mock.token")
        Path(self.token_file).write_text(MOCK_TOKEN + "\n")
        self.hostport = f"127.0.0.1:{self.srv.server_address[1]}"

    def close(self) -> None:
        self.srv.shutdown()


class FakeEvidence:
    """The internal egress evidence service: bearer token, `GET /egress/<id>`, 200/404/409/503."""

    def __init__(self, tmp_path: Path) -> None:
        self.results: dict[str, tuple[int, bytes]] = {}
        self.seen: list[tuple[str, str]] = []  # (path, Authorization header)
        outer = self

        class H(http.server.BaseHTTPRequestHandler):
            def log_message(self, *a) -> None:  # type: ignore[no-untyped-def]
                return

            def do_GET(self) -> None:
                auth = self.headers.get("Authorization", "")
                outer.seen.append((self.path, auth))
                status, data = (
                    (401, b"")
                    if auth != f"Bearer {EVIDENCE_TOKEN}"
                    else outer.results.get(self.path.rsplit("/", 1)[-1], (404, b""))
                )
                self.send_response(status)
                self.send_header("Content-Type", "application/x-ndjson")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

        self.srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H)
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        self.token_file = str(tmp_path / "evidence.token")
        Path(self.token_file).write_text(EVIDENCE_TOKEN + "\n")
        self.hostport = f"127.0.0.1:{self.srv.server_address[1]}"

    def close(self) -> None:
        self.srv.shutdown()


class Stack:
    def __init__(self, tmp_path: Path) -> None:
        self.cube = FakeCube()
        self.evidence = FakeEvidence(tmp_path)
        self.mock = FakeMock(tmp_path)
        self.keys_path = str(tmp_path / "keys.json")
        self.tokens = {
            "alice": keys.add(self.keys_path, "alice", "developer", {"max_live": 2}),
            "bob": keys.add(self.keys_path, "bob", "developer", {}),
            "bam": keys.add(self.keys_path, "bam", "service", {}),
            "root": keys.add(self.keys_path, "root", "admin", {}),
        }
        self.gateway = gw.Gateway(
            keyring=gw.Keyring(self.keys_path),
            ledger=gw.Ledger(str(tmp_path / "ledger.db")),
            api=gw.Upstream(f"127.0.0.1:{self.cube.api.server_address[1]}"),
            proxy=gw.Upstream(f"127.0.0.1:{self.cube.proxy.server_address[1]}"),
            domain="cube.app",
            max_live_total=5,
            evidence=gw.Upstream(self.evidence.hostport),
            evidence_token_file=self.evidence.token_file,
            developer_allow_out=(ipaddress.ip_network("172.20.3.5/32"),),
            mock=gw.Upstream(self.mock.hostport),
            mock_token_file=self.mock.token_file,
        )
        self.servers = gw.make_servers(self.gateway, ["127.0.0.1:0"], ["127.0.0.1:0"])
        for s in self.servers:
            threading.Thread(target=s.serve_forever, daemon=True).start()
        self.api_port = self.servers[0].server_address[1]
        self.proxy_port = self.servers[1].server_address[1]

    def call(
        self,
        port: int,
        method: str,
        path: str,
        who: str | None = None,
        body: dict[str, Any] | None = None,
        host: str | None = None,
        header: str = "Authorization",
    ) -> tuple[int, bytes]:
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
        headers = {}
        if who:
            tok = self.tokens.get(who, who)
            headers[header] = f"Bearer {tok}" if header == "Authorization" else tok
        if host:
            headers["Host"] = host
        data = json.dumps(body).encode() if body is not None else None
        if data:
            headers["Content-Type"] = "application/json"
        conn.request(method, path, body=data, headers=headers)
        resp = conn.getresponse()
        out = resp.read()
        conn.close()
        return resp.status, out

    def api(
        self,
        method: str,
        path: str,
        who: str | None = None,
        body: dict[str, Any] | None = None,
        host: str | None = None,
        header: str = "Authorization",
    ) -> tuple[int, bytes]:
        return self.call(self.api_port, method, path, who, body, host=host, header=header)

    def create(self, who: str, body: dict[str, Any] | None = None) -> str:
        status, out = self.api("POST", "/sandboxes", who, body or {"templateID": "sbam-rt-x"})
        assert status == 201, out
        return str(json.loads(out)["sandboxID"])

    def close(self) -> None:
        for s in self.servers:
            s.shutdown()
        self.cube.close()
        self.evidence.close()
        self.mock.close()


@pytest.fixture
def stack(tmp_path: Path) -> Iterator[Stack]:
    s = Stack(tmp_path)
    yield s
    s.close()


# ---- per-run egress evidence through the gateway (a developer's local BAM) ------------------

EVENTS = b'{"vm_id": "x", "verdict": "BLOCK"}\n'


def test_gw_owner_reads_the_egress_evidence_of_their_own_sandbox(stack: Stack) -> None:
    sid = stack.create("alice")
    stack.evidence.results[sid] = (200, EVENTS)
    status, out = stack.api("GET", f"/egress/{sid}", "alice")
    assert (status, out) == (200, EVENTS)


def test_gw_another_developers_evidence_is_404_like_an_unknown_id(stack: Stack) -> None:
    sid = stack.create("alice")
    stack.evidence.results[sid] = (200, EVENTS)
    assert stack.api("GET", f"/egress/{sid}", "bob") == stack.api(
        "GET", "/egress/sb-doesnotexist", "bob"
    )
    assert stack.api("GET", f"/egress/{sid}", "bob")[0] == 404
    assert [
        p for p, _ in stack.evidence.seen if p.endswith(sid)
    ] == []  # never even asked the collector


def test_gw_service_principal_is_owner_scoped_too_and_admin_reads_any(
    stack: Stack,
) -> None:
    sid = stack.create("alice")
    stack.evidence.results[sid] = (200, EVENTS)
    assert stack.api("GET", f"/egress/{sid}", "bam")[0] == 404
    assert stack.api("GET", f"/egress/{sid}", "root") == (200, EVENTS)


def test_gw_evidence_needs_a_credential(stack: Stack) -> None:
    sid = stack.create("alice")
    assert stack.api("GET", f"/egress/{sid}")[0] == 401


def test_gw_evidence_survives_the_sandbox_being_deleted(stack: Stack) -> None:
    sid = stack.create("alice")
    stack.evidence.results[sid] = (200, EVENTS)
    assert stack.api("DELETE", f"/sandboxes/{sid}", "alice")[0] in (200, 204)
    assert stack.api("GET", f"/egress/{sid}", "alice") == (200, EVENTS)
    assert stack.api("GET", f"/egress/{sid}", "bob")[0] == 404


@pytest.mark.parametrize("status", [404, 409, 503])
def test_gw_collector_statuses_pass_through_unchanged(stack: Stack, status: int) -> None:
    sid = stack.create("alice")
    stack.evidence.results[sid] = (status, b"")
    assert stack.api("GET", f"/egress/{sid}", "alice")[0] == status


def test_gw_collector_credential_is_internal_and_the_callers_is_not_forwarded(
    stack: Stack,
) -> None:
    sid = stack.create("alice")
    stack.evidence.results[sid] = (200, EVENTS)
    _, out = stack.api("GET", f"/egress/{sid}", "alice")
    assert [a for _, a in stack.evidence.seen] == [f"Bearer {EVIDENCE_TOKEN}"]
    assert (
        EVIDENCE_TOKEN.encode() not in out
        and stack.tokens["alice"] not in stack.evidence.seen[0][1]
    )


@pytest.mark.parametrize(
    "path",
    [
        "/egress/",
        "/egress/..%2fx",
        "/egress/a/b",
        "/egress/a;b",
        "/egress/%73b-1",
        "/egress/ab",
    ],
)
def test_gw_malformed_evidence_paths_are_404_or_400_and_never_reach_the_collector(
    stack: Stack, path: str
) -> None:
    assert stack.api("GET", path, "alice")[0] in (400, 404)
    assert stack.evidence.seen == []


def test_gw_evidence_is_read_only(stack: Stack) -> None:
    sid = stack.create("alice")
    for method in ("POST", "PUT", "DELETE"):
        assert stack.api(method, f"/egress/{sid}", "alice")[0] == 404


def test_gw_evidence_not_configured_is_503_not_an_empty_clean_result(
    stack: Stack,
) -> None:
    sid = stack.create("alice")
    stack.gateway.evidence = None
    assert stack.api("GET", f"/egress/{sid}", "alice")[0] == 503


def test_gw_unexpected_collector_status_is_502(stack: Stack) -> None:
    sid = stack.create("alice")
    stack.evidence.results[sid] = (500, b"boom")
    assert stack.api("GET", f"/egress/{sid}", "alice")[0] == 502


# ---- the shared mock API for a developer's local BAM -------------------------------------------

RUN = "11111111-2222-3333-4444-555555555555"


def _sent(stack: Stack) -> dict[str, Any]:
    payload = json.loads(stack.cube.requests[-1][3])
    assert isinstance(payload, dict)
    return payload


def test_gw_developer_may_allow_out_only_to_operator_approved_destinations(
    stack: Stack,
) -> None:
    stack.create(
        "alice",
        {"templateID": "sbam-rt-x", "network": {"allow_out": ["172.20.3.5/32"]}},
    )
    assert _sent(stack)["network"] == {"allow_out": ["172.20.3.5/32"]}


@pytest.mark.parametrize(
    "network",
    [
        {"allow_out": ["1.1.1.1/32"]},
        {"allow_out": ["172.20.3.5/32", "1.1.1.1/32"]},
        {"allow_out": ["172.20.0.0/16"]},
        {"allow_out": ["172.20.3.5/32"], "rules": []},
        {"allow_out": ["172.20.3.5/32"], "deny_out": ["10.0.0.0/8"]},
        {"allow_out": ["not-a-cidr"]},
        {"allow_out": []},
        "allow everything",
    ],
)
def test_gw_developer_network_with_anything_else_is_dropped_entirely(
    stack: Stack, network: Any
) -> None:
    stack.create("alice", {"templateID": "sbam-rt-x", "network": network})
    sent = _sent(stack)
    assert "network" not in sent and sent["allow_internet_access"] is False


def test_gw_mock_run_is_installed_read_and_removed_by_its_owner_with_the_gateways_token(
    stack: Stack,
) -> None:
    assert stack.api("PUT", f"/mock/_control/runs/{RUN}", "alice", {"definitions": []})[0] == 204
    assert stack.api("GET", f"/mock/_control/runs/{RUN}/journal", "alice") == (
        200,
        b'{"entries": []}',
    )
    assert stack.api("DELETE", f"/mock/_control/runs/{RUN}", "alice")[0] == 204
    assert {a for _, _, a, _ in stack.mock.seen} == {
        f"Bearer {MOCK_TOKEN}"
    }  # never the developer's own token
    assert stack.mock.seen[0][3] == b'{"definitions": []}'


def test_gw_mock_run_of_another_developer_is_404_for_read_overwrite_and_delete(
    stack: Stack,
) -> None:
    stack.api("PUT", f"/mock/_control/runs/{RUN}", "alice", {"definitions": []})
    stack.mock.seen.clear()
    assert stack.api("GET", f"/mock/_control/runs/{RUN}/journal", "bob")[0] == 404
    assert stack.api("PUT", f"/mock/_control/runs/{RUN}", "bob", {"definitions": []})[0] == 404
    assert stack.api("DELETE", f"/mock/_control/runs/{RUN}", "bob")[0] == 404
    assert (
        stack.api(
            "GET",
            "/mock/_control/runs/99999999-aaaa-bbbb-cccc-dddddddddddd/journal",
            "bob",
        )[0]
        == 404
    )
    assert stack.mock.seen == []  # never reached the mock API
    assert stack.api("GET", f"/mock/_control/runs/{RUN}/journal", "root")[0] == 200


@pytest.mark.parametrize(
    "path",
    [
        "/mock/",
        "/mock/_control",
        "/mock/_control/runs",
        "/mock/_control/runs/short",
        f"/mock/_control/runs/{RUN}/x",
        f"/mock/_control/runs/{RUN}/journal/x",
        "/mock/health",
        "/mock/_control/runs/../x",
        f"/mock/_control/runs/{RUN}%2fjournal",
    ],
)
def test_gw_mock_only_the_per_run_control_paths_exist(stack: Stack, path: str) -> None:
    assert stack.api("PUT", path, "alice", {})[0] in (400, 404)
    assert stack.mock.seen == []


def test_gw_mock_methods_are_exact_and_need_a_credential(stack: Stack) -> None:
    assert stack.api("PUT", f"/mock/_control/runs/{RUN}")[0] == 401
    assert (
        stack.api("GET", f"/mock/_control/runs/{RUN}", "alice")[0] == 404
    )  # GET is for the journal only
    assert stack.api("POST", f"/mock/_control/runs/{RUN}", "alice", {})[0] == 404


def test_gw_mock_not_configured_is_503(stack: Stack) -> None:
    stack.gateway.mock = None
    assert stack.api("PUT", f"/mock/_control/runs/{RUN}", "alice", {})[0] == 503


# ---- authentication ------------------------------------------------------------------------------
def test_gw_no_credential_is_401_on_both_planes(stack: Stack) -> None:
    assert stack.api("GET", "/sandboxes")[0] == 401
    assert stack.call(stack.proxy_port, "GET", "/x", host="49983-sbx000001.cube.app")[0] == 401


def test_gw_wrong_token_is_401(stack: Stack) -> None:
    assert stack.api("GET", "/sandboxes", "cbk_not-a-real-token")[0] == 401


def test_gw_x_api_key_header_is_accepted(stack: Stack) -> None:
    assert stack.api("GET", "/sandboxes", "alice", header="X-API-Key")[0] == 200


def test_gw_credentials_are_never_forwarded_upstream(stack: Stack) -> None:
    stack.create("alice")
    for _m, _p, headers, _b in stack.cube.requests:
        assert "Authorization" not in headers and "X-API-Key" not in headers


def test_gw_keys_file_holds_digests_not_tokens(stack: Stack) -> None:
    text = Path(stack.keys_path).read_text()
    for token in stack.tokens.values():
        assert token not in text


# ---- request policy ------------------------------------------------------------------------------
def test_gw_create_rewrites_the_request_for_a_developer(stack: Stack) -> None:
    stack.create(
        "alice",
        {
            "templateID": "sbam-rt-x",
            "timeout": 99999,
            "cpu": 8,
            "memory": 65536,
            "allow_internet_access": True,
            "network": {"allow_out": ["1.1.1.1/32"]},
            "volumeMounts": [{"host": "/", "path": "/h"}],
            "metadata": {"sbam_owner": "bob", "run": "r1"},
        },
    )
    sent = json.loads(stack.cube.requests[-1][3])
    assert sent["allow_internet_access"] is False
    assert "network" not in sent and "volumeMounts" not in sent
    assert sent["timeout"] == 900 and sent["cpu"] == 1 and sent["memory"] == 1024
    assert sent["metadata"] == {"sbam_owner": "alice", "run": "r1"}


def test_gw_service_principal_keeps_its_network_allowlist(stack: Stack) -> None:
    stack.create("bam", {"templateID": "sbam-rt-x", "network": {"allow_out": ["203.0.113.5/32"]}})
    sent = json.loads(stack.cube.requests[-1][3])
    assert (
        sent["network"] == {"allow_out": ["203.0.113.5/32"]}
        and sent["allow_internet_access"] is False
    )


def test_gw_bad_create_body_is_400(stack: Stack) -> None:
    conn = http.client.HTTPConnection("127.0.0.1", stack.api_port)
    conn.request(
        "POST",
        "/sandboxes",
        body=b"not json",
        headers={
            "Authorization": f"Bearer {stack.tokens['alice']}",
            "Content-Length": "8",
        },
    )
    assert conn.getresponse().status == 400


def test_gw_developer_cannot_reach_admin_paths_or_network_rules(stack: Stack) -> None:
    sid = stack.create("alice")
    assert stack.api("GET", "/templates", "alice")[0] == 403
    assert (
        stack.api("PUT", f"/sandboxes/{sid}/network", "alice", {"allow_out": ["0.0.0.0/0"]})[0]
        == 403
    )
    assert stack.api("POST", f"/sandboxes/{sid}/fork", "alice", {})[0] == 403
    assert stack.api("GET", "/templates", "root")[0] == 200


# ---- ownership ----------------------------------------------------------------------------------
def test_gw_another_callers_sandbox_is_404_never_403(stack: Stack) -> None:
    sid = stack.create("alice")
    assert stack.api("GET", f"/sandboxes/{sid}", "alice")[0] == 200
    assert stack.api("GET", f"/sandboxes/{sid}", "bob")[0] == 404
    assert stack.api("DELETE", f"/sandboxes/{sid}", "bob")[0] == 404
    assert sid in stack.cube.sandboxes  # bob's delete never reached the upstream
    assert stack.api("GET", "/sandboxes/sbx999999", "alice")[0] == 404


def test_gw_list_shows_only_the_callers_sandboxes(stack: Stack) -> None:
    a, b = stack.create("alice"), stack.create("bob")
    mine = json.loads(stack.api("GET", "/sandboxes", "alice")[1])
    assert [i["sandboxID"] for i in mine] == [a]
    assert {i["sandboxID"] for i in json.loads(stack.api("GET", "/sandboxes", "root")[1])} == {a, b}


def test_gw_admin_sees_and_deletes_any_sandbox(stack: Stack) -> None:
    sid = stack.create("alice")
    assert stack.api("DELETE", f"/sandboxes/{sid}", "root")[0] == 204


def test_gw_delete_frees_the_quota_slot(stack: Stack) -> None:
    ids = [stack.create("alice"), stack.create("alice")]
    assert stack.api("POST", "/sandboxes", "alice", {"templateID": "x"})[0] == 429
    assert stack.api("DELETE", f"/sandboxes/{ids[0]}", "alice")[0] == 204
    stack.create("alice")


# ---- quotas -------------------------------------------------------------------------------------
def test_gw_per_principal_quota_is_429_and_does_not_block_others(stack: Stack) -> None:
    stack.create("alice")
    stack.create("alice")
    assert stack.api("POST", "/sandboxes", "alice", {"templateID": "x"})[0] == 429
    stack.create("bob")  # a full neighbour does not take bob's slot


def test_gw_cluster_capacity_is_429(stack: Stack) -> None:
    for who in ("alice", "alice", "bob", "bob", "bam"):
        stack.create(who)
    assert stack.api("POST", "/sandboxes", "bam", {"templateID": "x"})[0] == 429
    assert len(stack.cube.sandboxes) == 5


def test_gw_concurrent_creates_never_exceed_the_quota(stack: Stack) -> None:
    stack.gateway.max_live_total = 50
    results: list[int] = []
    lock = threading.Lock()

    def one() -> None:
        status, _ = stack.api("POST", "/sandboxes", "bob", {"templateID": "x"})
        with lock:
            results.append(status)

    threads = [threading.Thread(target=one) for _ in range(8)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert results.count(201) == 2 and results.count(429) == 6  # exactly the quota, never more
    assert stack.gateway.ledger.live_count("bob", time.time()) == results.count(201)


# ---- data plane ---------------------------------------------------------------------------------
def test_gw_data_plane_forwards_only_to_the_owner_and_keeps_the_host(
    stack: Stack,
) -> None:
    sid = stack.create("alice")
    host = f"49983-{sid}.cube.app"
    status, body = stack.call(stack.proxy_port, "GET", "/files", "alice", host=host)
    assert status == 200 and body.decode() == f"host={host}"
    assert stack.call(stack.proxy_port, "GET", "/files", "bob", host=host)[0] == 404
    assert (
        stack.call(stack.proxy_port, "GET", "/files", "alice", host="49983-sbx999999.cube.app")[0]
        == 404
    )
    assert (
        stack.call(stack.proxy_port, "GET", "/files", "alice", host=f"49983-{sid}.evil.example")[0]
        == 404
    )
    assert stack.call(stack.proxy_port, "GET", "/files", "alice", host="localhost")[0] == 404


# ---- reconcile ----------------------------------------------------------------------------------
def test_gw_reconcile_forgets_vanished_and_kills_expired_and_unowned(
    stack: Stack,
) -> None:
    gone, expired, kept = (
        stack.create("alice"),
        stack.create("bob"),
        stack.create("bam"),
    )
    del stack.cube.sandboxes[gone]  # the host's own TTL removed it
    now = time.time()
    stack.gateway.ledger.add(expired, "bob", now - 5000, now - 4000)  # past its TTL plus grace
    stack.cube.sandboxes["orphan1"] = {
        "sandboxID": "orphan1",
        "startedAt": "2020-01-01T00:00:00Z",
    }
    counts = gw.reconcile(stack.gateway, grace_s=120)
    assert counts == {"marked_gone": 1, "expired_killed": 1, "unowned_killed": 1}
    assert set(stack.cube.sandboxes) == {kept}
    assert stack.gateway.ledger.owner_of(gone) is None


def test_gw_reconcile_spares_a_young_unowned_sandbox(stack: Stack) -> None:
    from datetime import UTC, datetime

    stack.cube.sandboxes["fresh01"] = {
        "sandboxID": "fresh01",
        "startedAt": datetime.now(UTC).isoformat().replace("+00:00", "Z"),
    }
    assert gw.reconcile(stack.gateway, grace_s=120)["unowned_killed"] == 0


# ---- availability -------------------------------------------------------------------------------
def test_gw_upstream_down_is_502_not_a_hang(stack: Stack) -> None:
    stack.cube.api.shutdown()
    stack.cube.api.server_close()
    assert stack.api("GET", "/sandboxes", "alice")[0] == 502


# ---- key tool -----------------------------------------------------------------------------------
def test_keys_add_revoke_and_duplicate(tmp_path: Path) -> None:
    path = str(tmp_path / "k.json")
    token = keys.add(path, "carol", "developer", {})
    assert token.startswith("cbk_") and len(token) > 40
    assert gw.Keyring(path).authenticate(token).name == "carol"
    with pytest.raises(SystemExit):
        keys.add(path, "carol", "developer", {})
    keys.revoke(path, "carol")
    assert gw.Keyring(path).authenticate(token) is None
    assert oct(Path(path).stat().st_mode & 0o777) == "0o600"


def test_keys_reject_a_bad_role_and_name(tmp_path: Path) -> None:
    with pytest.raises(SystemExit):
        keys.add(str(tmp_path / "k.json"), "x", "root", {})
    with pytest.raises(SystemExit):
        keys.add(str(tmp_path / "k.json"), "a b; rm", "developer", {})


def test_gw_reconcile_leaves_a_create_in_flight_alone(stack: Stack) -> None:
    now = time.time()
    rid = stack.gateway.ledger.reserve("alice", now, 2, 5, hold_s=300)
    assert rid and rid.startswith("pending-")
    gw.reconcile(stack.gateway, grace_s=120)
    assert stack.gateway.ledger.live_count("alice", now) == 1  # still holds its slot
    stack.cube.sandboxes["sbxlate1"] = {
        "sandboxID": "sbxlate1",
        "startedAt": "2099-01-01T00:00:00Z",
    }
    stack.gateway.ledger.confirm(rid, "sbxlate1", now + 300)
    assert stack.gateway.ledger.owner_of("sbxlate1") == "alice"
    stack.gateway.ledger.reserve("alice", now, 2, 5, hold_s=-1)  # an abandoned hold, already past
    gw.reconcile(stack.gateway, grace_s=120)
    assert stack.gateway.ledger.live_count("alice", now) == 1


def test_gw_basic_authorization_reaches_the_upstream_but_our_bearer_does_not() -> None:
    sent = gw.forward_headers(
        {
            "Authorization": "Basic c2JhbTo=",
            "X-API-Key": "k",
            "Host": "h",
            "Accept": "x",
        },
        "up",
    )
    assert sent == {"Authorization": "Basic c2JhbTo=", "Accept": "x", "Host": "up"}
    assert "Authorization" not in gw.forward_headers({"Authorization": "Bearer cbk_x"}, None)


def test_gw_v2_paths_follow_the_same_policy(stack: Stack) -> None:
    a, b = stack.create("alice"), stack.create("bob")
    mine = json.loads(stack.api("GET", "/v2/sandboxes?state=running", "alice")[1])
    assert [i["sandboxID"] for i in mine] == [a]
    assert stack.api("POST", f"/v2/sandboxes/{b}/connect", "alice", {})[0] == 404
    assert stack.api("GET", f"/v2/sandboxes/{a}/logs", "alice")[0] == 200
    assert stack.api("GET", "/v2/volumes", "alice")[0] == 403
    assert {i["sandboxID"] for i in json.loads(stack.api("GET", "/v2/sandboxes", "root")[1])} == {
        a,
        b,
    }


# ---- egress policy and path hardening ------------------------------------------------------
@pytest.mark.parametrize(
    "cidr",
    [
        "10.0.0.0/8",
        "192.168.1.0/24",
        "172.20.3.1/32",
        "100.114.192.63/32",  # the host's tailnet address
        "127.0.0.1/32",
        "169.254.169.254/32",
        "0.0.0.0/0",  # covers every private range
        "100.64.0.0/10",
    ],
)
def test_gw_service_allow_out_cannot_open_private_or_host_ranges(stack: Stack, cidr: str) -> None:
    status, _ = stack.api(
        "POST",
        "/sandboxes",
        "bam",
        {"templateID": "sbam-rt-x", "network": {"allow_out": [cidr]}},
    )
    assert status == 400 and not stack.cube.requests


def test_gw_service_cannot_pass_l7_rules_or_unknown_network_fields(
    stack: Stack,
) -> None:
    nets: list[dict[str, Any]] = [
        {"rules": []},
        {"allowPublicTraffic": True},
        {"surprise": 1},
    ]
    for net in nets:
        status, _ = stack.api(
            "POST", "/sandboxes", "bam", {"templateID": "sbam-rt-x", "network": net}
        )
        assert status == 400, net


def test_gw_operator_listed_private_exception_is_honoured(stack: Stack) -> None:
    import ipaddress

    stack.gateway.allowed_private = (ipaddress.ip_network("172.20.3.0/24"),)
    stack.create("bam", {"templateID": "sbam-rt-x", "network": {"allow_out": ["172.20.3.9/32"]}})
    status, _ = stack.api(
        "POST",
        "/sandboxes",
        "bam",
        {"templateID": "sbam-rt-x", "network": {"allow_out": ["172.21.0.1/32"]}},
    )
    assert status == 400


def test_gw_service_network_update_is_sanitised_and_never_opens_internet(
    stack: Stack,
) -> None:
    sid = stack.create("bam")
    status, _ = stack.api(
        "PUT",
        f"/sandboxes/{sid}/network",
        "bam",
        {"allowInternetAccess": True, "allowOut": ["203.0.113.7/32"]},
    )
    assert status < 300
    body = stack.cube.requests[-1][3]
    assert json.loads(body) == {
        "allowOut": ["203.0.113.7/32"],
        "allowInternetAccess": False,
    }
    assert (
        stack.api("PUT", f"/sandboxes/{sid}/network", "bam", {"allowOut": ["10.0.0.0/8"]})[0] == 400
    )
    assert stack.api("PUT", f"/sandboxes/{sid}/network", "bam", {"rules": []})[0] == 400


def test_gw_admin_network_policy_is_not_restricted(stack: Stack) -> None:
    stack.create("root", {"templateID": "sbam-rt-x", "network": {"allow_out": ["10.0.0.0/8"]}})


@pytest.mark.parametrize(
    "suffix",
    [
        "/%6eetwork",
        "/./network",
        "//network",
        "/network;x",
        "/..%2fnetwork",
        "\\network",
    ],
)
def test_gw_developer_cannot_smuggle_a_forbidden_path_by_encoding(
    stack: Stack, suffix: str
) -> None:
    sid = stack.create("alice")
    n = len(stack.cube.requests)
    status, _ = stack.api("PUT", f"/sandboxes/{sid}{suffix}", "alice", {"allowOut": ["1.1.1.1/32"]})
    assert status in (400, 403, 404) and len(stack.cube.requests) == n


def test_gw_developer_cannot_set_internet_or_network_at_create(stack: Stack) -> None:
    stack.create(
        "alice",
        {
            "templateID": "sbam-rt-x",
            "allow_internet_access": True,
            "network": {"allow_out": ["1.1.1.1/32"], "rules": []},
            "volumeMounts": [{"name": "x", "path": "/h"}],
        },
    )
    sent = json.loads(stack.cube.requests[-1][3])
    assert sent["allow_internet_access"] is False
    assert "network" not in sent and "volumeMounts" not in sent


# ---- capacity reserve and key hot-reload ---------------------------------------------------
def test_gw_shared_cap_leaves_the_rest_to_the_service_principal(stack: Stack) -> None:
    stack.gateway.max_live_shared = 2  # of max_live_total 5: BAM always has 3
    stack.create("alice")
    stack.create("bob")
    assert stack.api("POST", "/sandboxes", "alice", {"templateID": "sbam-rt-x"})[0] == 429
    assert stack.api("POST", "/sandboxes", "root", {"templateID": "sbam-rt-x"})[0] == 429
    for _ in range(
        3
    ):  # developers have used their whole pool; BAM still gets every one of its slots
        stack.create("bam")
    assert (
        stack.api("POST", "/sandboxes", "bam", {"templateID": "sbam-rt-x"})[0] == 429
    )  # cluster full


def test_gw_a_revoked_token_stops_working_without_a_restart(stack: Stack) -> None:
    assert stack.api("GET", "/sandboxes", "bob")[0] == 200
    keys.revoke(stack.keys_path, "bob")
    assert stack.api("GET", "/sandboxes", "bob")[0] == 401
    assert stack.api("GET", "/sandboxes", "alice")[0] == 200


def test_gw_a_new_token_works_without_a_restart(stack: Stack) -> None:
    token = keys.add(stack.keys_path, "carol", "developer", {})
    assert stack.api("GET", "/sandboxes", token)[0] == 200


def test_gw_a_corrupt_keys_file_keeps_the_last_good_set(stack: Stack) -> None:
    Path(stack.keys_path).write_text("{ not json")
    assert stack.api("GET", "/sandboxes", "alice")[0] == 200


def test_gw_metrics_are_admin_only_and_count_live_sandboxes_and_requests(
    stack: Stack,
) -> None:
    stack.create("alice")
    stack.api("GET", "/sandboxes", None)  # a 401
    assert stack.api("GET", "/metrics", "alice")[0] == 403
    status, body = stack.api("GET", "/metrics", "root")
    text = body.decode()
    assert status == 200 and "cube_gateway_up 1" in text
    assert 'cube_gateway_sandboxes_live_by_owner{owner="alice"} 1' in text
    assert "cube_gateway_capacity_total 5" in text
    assert 'cube_gateway_requests_total{plane="api",status="4xx"}' in text


# ---- control-plane TLS ---------------------------------------------------------------------
def _self_signed(tmp_path: Path) -> tuple[str, str]:
    import datetime
    import ipaddress

    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    from cryptography.x509.oid import NameOID

    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "gateway.test")])
    now = datetime.datetime.now(datetime.UTC)
    cert = (
        x509.CertificateBuilder()
        .subject_name(name)
        .issuer_name(name)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - datetime.timedelta(days=1))
        .not_valid_after(now + datetime.timedelta(days=1))
        .add_extension(
            x509.SubjectAlternativeName([x509.IPAddress(ipaddress.ip_address("127.0.0.1"))]),
            critical=False,
        )
        .sign(key, hashes.SHA256())
    )
    cert_path, key_path = tmp_path / "cert.pem", tmp_path / "key.pem"
    cert_path.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    key_path.write_bytes(
        key.private_bytes(
            serialization.Encoding.PEM,
            serialization.PrivateFormat.TraditionalOpenSSL,
            serialization.NoEncryption(),
        )
    )
    return str(cert_path), str(key_path)


def test_gw_tls_control_plane_serves_over_tls_and_refuses_plain_http(
    stack: Stack, tmp_path: Path
) -> None:
    import ssl as _ssl

    cert, key = _self_signed(tmp_path)
    servers = gw.make_servers(stack.gateway, [], [], ["127.0.0.1:0"], gw.tls_context(cert, key))
    for s in servers:
        threading.Thread(target=s.serve_forever, daemon=True).start()
    port = servers[0].server_address[1]
    try:
        ctx = _ssl.create_default_context(cafile=cert)
        conn = http.client.HTTPSConnection("127.0.0.1", port, timeout=10, context=ctx)
        conn.request(
            "GET",
            "/sandboxes",
            headers={"Authorization": f"Bearer {stack.tokens['alice']}"},
        )
        assert conn.getresponse().status == 200  # a verified TLS session, the same authentication
        conn.close()
        conn = http.client.HTTPSConnection(
            "127.0.0.1", port, timeout=10, context=_ssl.create_default_context()
        )
        with pytest.raises(_ssl.SSLError):  # an unknown CA is refused by the client
            conn.request("GET", "/sandboxes")
        plain = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        plain.request("GET", "/sandboxes")
        with pytest.raises(
            (http.client.HTTPException, OSError)
        ):  # plain HTTP on a TLS port gets no answer
            plain.getresponse().read()
    finally:
        for s in servers:
            s.shutdown()


def test_gw_tls_a_stalled_handshake_does_not_block_other_clients(
    stack: Stack, tmp_path: Path
) -> None:
    import socket as _socket
    import ssl as _ssl

    cert, key = _self_signed(tmp_path)
    servers = gw.make_servers(stack.gateway, [], [], ["127.0.0.1:0"], gw.tls_context(cert, key))
    for s in servers:
        threading.Thread(target=s.serve_forever, daemon=True).start()
    port = servers[0].server_address[1]
    stalled = _socket.create_connection(("127.0.0.1", port))  # connects and says nothing
    try:
        ctx = _ssl.create_default_context(cafile=cert)
        conn = http.client.HTTPSConnection("127.0.0.1", port, timeout=5, context=ctx)
        conn.request(
            "GET",
            "/sandboxes",
            headers={"Authorization": f"Bearer {stack.tokens['alice']}"},
        )
        assert conn.getresponse().status == 200
    finally:
        stalled.close()
        for s in servers:
            s.shutdown()


def test_gw_tls_listener_without_a_certificate_is_refused_at_start(
    stack: Stack,
) -> None:
    with pytest.raises(ValueError, match="CUBE_GW_TLS_CERT"):
        gw.make_servers(stack.gateway, [], [], ["127.0.0.1:0"], None)
