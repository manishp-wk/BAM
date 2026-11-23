"""Start the API on two listeners in one process (#219).

`python -m sbam_api.serve [--reload DIR]`: the published port (8000) and an internal-only port
(SBAM_INTERNAL_PORT, default 8001) that Compose never publishes. `/api/v1/internal/*` answers
only on the internal one (core.middleware.InternalOnlyMiddleware); the rest answers on both.
"""

import os
import sys

import uvicorn
from uvicorn.supervisors import ChangeReload

PUBLIC_PORT = 8000


def main(argv: list[str]) -> None:
    reload_dirs = argv[argv.index("--reload") + 1 :] if "--reload" in argv else []
    config = uvicorn.Config(
        "sbam_api.main:create_app",
        factory=True,
        host="0.0.0.0",  # noqa: S104 - inside the container; Compose decides what is published
        port=PUBLIC_PORT,
        reload=bool(reload_dirs),
        reload_dirs=reload_dirs or None,
    )
    internal = uvicorn.Config(
        config.app, host=config.host, port=int(os.environ.get("SBAM_INTERNAL_PORT", "8001"))
    )
    sockets = [config.bind_socket(), internal.bind_socket()]
    server = uvicorn.Server(config)
    if reload_dirs:
        ChangeReload(config, target=server.run, sockets=sockets).run()
    else:
        server.run(sockets=sockets)


if __name__ == "__main__":
    main(sys.argv[1:])
