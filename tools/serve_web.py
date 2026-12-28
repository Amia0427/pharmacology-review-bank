#!/usr/bin/env python3
"""Lightweight local & LAN static HTTP server for the Pharmacology Review Web App."""

from __future__ import annotations

import argparse
import functools
import http.server
import mimetypes
import pathlib
import socket
import sys

ROOT_DIR = pathlib.Path(__file__).resolve().parent.parent
WEB_DIR = ROOT_DIR / "web"

EXTRA_MIME_TYPES = {
    ".webmanifest": "application/manifest+json; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".html": "text/html; charset=utf-8",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon",
    ".png": "image/png",
    ".webp": "image/webp",
}


class StaticWebHandler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        **EXTRA_MIME_TYPES,
    }

    def end_headers(self) -> None:
        # Avoid stale service-worker / JSON caches during local development & testing
        if self.path.endswith((".json", "sw.js", ".webmanifest")):
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()


def detect_lan_ips() -> list[str]:
    ips: set[str] = set()
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
            sock.connect(("8.8.8.8", 80))
            ip = sock.getsockname()[0]
            if ip and not ip.startswith("127."):
                ips.add(ip)
    except OSError:
        pass
    try:
        hostname = socket.gethostname()
        for info in socket.getaddrinfo(hostname, None, socket.AF_INET):
            ip = info[4][0]
            if ip and not ip.startswith("127."):
                ips.add(ip)
    except OSError:
        pass
    return sorted(ips)


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Serve web/ over HTTP for local & mobile/tablet LAN testing."
    )
    parser.add_argument("--host", default="0.0.0.0", help="Bind address (default: 0.0.0.0)")
    parser.add_argument("--port", type=int, default=8080, help="Port number (default: 8080)")
    args = parser.parse_args()

    if not WEB_DIR.is_dir():
        print(f"Error: web directory not found at {WEB_DIR}", file=sys.stderr)
        return 1

    for ext, mime in EXTRA_MIME_TYPES.items():
        mimetypes.add_type(mime, ext)

    handler_cls = functools.partial(StaticWebHandler, directory=str(WEB_DIR))
    server = http.server.ThreadingHTTPServer((args.host, args.port), handler_cls)

    print(f"Serving {WEB_DIR}")
    print(f"  Local: http://127.0.0.1:{args.port}/")
    if args.host in ("0.0.0.0", ""):
        for ip in detect_lan_ips():
            print(f"  LAN:   http://{ip}:{args.port}/")
    elif args.host != "127.0.0.1":
        print(f"  Bind:  http://{args.host}:{args.port}/")
    print("Press Ctrl+C to stop.")

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nServer stopped.")
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
