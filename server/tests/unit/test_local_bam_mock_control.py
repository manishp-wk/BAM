"""A developer's local BAM controls the shared mock API through the sandbox gateway.

The sandbox reaches the mock API at MOCK_API_URL / MOCK_API_IP; the worker may control it somewhere
else (MOCK_API_CONTROL_URL). See docs/runbooks/local-bam-on-shared-cubesandbox.md.
"""

from typing import Any

from sbam_workers.sandbox.activity import mock_api_of, mock_control_of
from sbam_workers.settings import WorkerSettings


def conf(**overrides: Any) -> WorkerSettings:
    values: dict[str, Any] = {
        "temporal_host": "temporal:7233",
        "database_url": "postgresql://x",
        "mock_api_url": "http://sbam-mock-api:8090",
        "mock_api_ip": "172.20.3.5",
        "mock_control_token": "tok",
    }
    return WorkerSettings(**{**values, **overrides})


def test_hosted_stack_controls_the_mock_api_where_the_sandbox_reaches_it() -> None:
    client = mock_control_of(conf())
    assert client is not None and client.base == "http://sbam-mock-api:8090"


def test_local_bam_controls_it_through_the_gateway_but_the_sandbox_targets_the_mock() -> None:
    s = conf(mock_api_control_url="http://100.1.2.3:23000/mock/")
    client = mock_control_of(s)
    assert client is not None and client.base == "http://100.1.2.3:23000/mock"
    target = mock_api_of(s)
    assert target is not None and target.ip == "172.20.3.5" and target.port == 8090


def test_no_token_or_no_url_means_no_mock_control() -> None:
    assert mock_control_of(conf(mock_control_token="")) is None
    assert mock_control_of(conf(mock_api_url="", mock_api_ip="")) is None
