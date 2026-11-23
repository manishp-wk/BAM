"""E1.22 (#219): /api/v1/internal/* answers only on the unpublished internal listener."""

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sbam_api.core.middleware import InternalOnlyMiddleware
from sbam_api.serve import main as serve_main

PUBLIC = "http://testserver:8000"
INTERNAL = "http://testserver:8001"


def app_with_a_new_internal_route() -> FastAPI:
    """A route added under /internal/ with no setting of its own (TestClient puts the URL's port in
    scope["server"], like uvicorn does for the socket that took the request)."""
    app = FastAPI()

    @app.post("/api/v1/internal/new-thing")
    def new_thing() -> dict[str, str]:
        return {"reached": "yes"}

    @app.get("/api/v1/projects")
    def projects() -> dict[str, list[str]]:
        return {"items": []}

    app.add_middleware(InternalOnlyMiddleware, prefix="/api/v1/internal", port=8001)
    return app


@pytest.mark.parametrize(
    "path", ["/api/v1/internal/new-thing", "/api/v1/internal", "/api/v1/internal/x/y"]
)
def test_e1_22_t03_a_new_internal_route_is_404_through_the_public_port(path: str) -> None:
    res = TestClient(app_with_a_new_internal_route(), base_url=PUBLIC).post(path)

    assert res.status_code == 404
    assert res.headers["content-type"].startswith("application/problem+json")
    assert res.json()["code"] == "NOT_FOUND"


def test_e1_22_t03_the_same_route_reaches_its_handler_through_the_internal_port() -> None:
    res = TestClient(app_with_a_new_internal_route(), base_url=INTERNAL).post(
        "/api/v1/internal/new-thing"
    )

    assert res.status_code == 200
    assert res.json() == {"reached": "yes"}


def test_e1_22_t03_other_routes_answer_on_both_ports_and_lookalikes_are_not_internal() -> None:
    app = app_with_a_new_internal_route()
    for base in (PUBLIC, INTERNAL):
        assert TestClient(app, base_url=base).get("/api/v1/projects").status_code == 200
    # "/api/v1/internalx" is not under /internal/: the router's own 404, not the guard's
    assert TestClient(app, base_url=PUBLIC).post("/api/v1/internalx").status_code == 404


def test_e1_22_t03_the_launcher_binds_the_public_and_the_internal_port(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import uvicorn

    bound: list[int] = []
    ran: list[int] = []
    monkeypatch.setenv("SBAM_INTERNAL_PORT", "8101")
    monkeypatch.setattr(uvicorn.Config, "bind_socket", lambda self: bound.append(self.port))
    monkeypatch.setattr(uvicorn.Server, "run", lambda self, sockets: ran.append(len(sockets)))

    serve_main([])

    assert bound == [8000, 8101]
    assert ran == [2]
