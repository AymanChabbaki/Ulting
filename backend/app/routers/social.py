"""Session-authenticated gateway to the private Social Studio worker."""
import hashlib
import os
import re

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse
from starlette.background import BackgroundTask

from ..auth import require_session
from ..config import get_settings

router = APIRouter(prefix="/api/social", dependencies=[Depends(require_session)])
ALLOWED = re.compile(r"posts/[a-f0-9-]{36}(?:/(?:media|approve|revoke|delete|delete-published|tiktok-status|tiktok-manual-removal|youtube-status|manual-removal))?\Z")


@router.api_route("/{route:path}", methods=["GET", "POST"])
async def social_proxy(route: str, request: Request):
    settings = get_settings()
    secret = settings.social_gateway_secret
    if not secret:
        raise HTTPException(503, "Social Studio is not configured.")
    valid = route in ("state", "new", "verify/facebook", "verify/tiktok", "verify/youtube") or ALLOWED.fullmatch(route)
    if not valid:
        raise HTTPException(404, "Unknown Social Studio route.")
    read = route == "state" or route.endswith("/media")
    if (request.method == "GET") != read:
        raise HTTPException(405, "Method not allowed.")
    if request.method == "POST" and request.headers.get("origin") not in settings.cors_list:
        raise HTTPException(403, "Invalid request origin.")

    headers = {"X-Ulting-Social-Key": hashlib.sha256(
        ("ulting-social-v1:" + secret).encode()
    ).hexdigest()}
    for key in ("content-type", "content-length", "x-filename", "range"):
        if key in request.headers:
            headers[key] = request.headers[key]
    client = httpx.AsyncClient(timeout=httpx.Timeout(300, connect=5), trust_env=False)
    try:
        upstream = client.build_request(
            request.method,
            os.environ.get("SOCIAL_STUDIO_URL", "http://127.0.0.1:4179").rstrip("/") + "/api/" + route,
            headers=headers,
            content=request.stream() if request.method == "POST" else None,
        )
        response = await client.send(upstream, stream=True)
    except httpx.HTTPError:
        await client.aclose()
        raise HTTPException(503, "Social Studio worker unavailable. Contact the administrator.")

    async def close():
        await response.aclose()
        await client.aclose()

    return StreamingResponse(
        response.aiter_raw(), status_code=response.status_code,
        headers={key: value for key, value in response.headers.items()
                 if key.lower() in ("content-type", "content-length", "cache-control",
                                    "x-content-type-options", "content-range", "accept-ranges")},
        background=BackgroundTask(close),
    )
