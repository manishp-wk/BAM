"""E1.22 (#219) against the Compose stack: /internal/* is not reachable on the published API port.

tusd still reaches the hook over sbam_internal on the unpublished listener: E1.22-T02 is
test_uploads_stack.py, which uploads through the real tusd and its hooks.
"""

import json
import urllib.error
import urllib.request

import pytest

from .conftest import port
from .test_profiles import env_value

pytestmark = pytest.mark.integration

API = f"http://127.0.0.1:{port('API_PORT', 8000)}"


def test_e1_22_t01_the_hook_with_the_real_secret_is_404_on_the_published_port() -> None:
    request = urllib.request.Request(  # noqa: S310 - a fixed local http URL
        f"{API}/api/v1/internal/tusd/hooks",
        data=json.dumps({"Type": "pre-create", "Event": {"Upload": {}}}).encode(),
        headers={
            "content-type": "application/json",
            "x-tusd-hook-secret": env_value("TUSD_HOOK_SECRET"),
        },
        method="POST",
    )
    with pytest.raises(urllib.error.HTTPError) as refused:
        urllib.request.urlopen(request, timeout=10)  # noqa: S310

    assert refused.value.code == 404
    assert json.loads(refused.value.read())["code"] == "NOT_FOUND"
