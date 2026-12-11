"""Stratus Weather — Pure Python 3 CSV-only SSR HTTP server and PWA asset host (no API endpoints)."""

from __future__ import annotations

import argparse
import json
import mimetypes
import os
import traceback
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from ui_renderer import render_dashboard_html
from weather_math import train_and_evaluate_ridge_forecaster
from weather_service import build_csv_dashboard_payload

BASE_DIR = os.path.dirname(os.path.realpath(__file__))
STATIC_DIR = os.path.realpath(os.path.join(BASE_DIR, "static"))
PUBLIC_DIR = os.path.realpath(os.path.join(BASE_DIR, "public"))

MANIFEST_DATA = {
    "id": "/",
    "name": "Stratus Weather",
    "short_name": "Stratus",
    "description": "Pure Python CSV-powered weather telemetry dashboard, daily trends, and Ridge Regression temperature forecaster.",
    "theme_color": "#0f172a",
    "background_color": "#f8fafc",
    "display": "standalone",
    "start_url": "/",
    "scope": "/",
    "icons": [
        {"src": "/pwa-192x192.png", "sizes": "192x192", "type": "image/png", "purpose": "any"},
        {"src": "/pwa-512x512.png", "sizes": "512x512", "type": "image/png", "purpose": "any"},
        {"src": "/pwa-maskable-512x512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable"},
    ],
}

# Self-destructing replacement for any legacy Vite PWA dev service worker (/dev-sw.js)
LEGACY_SW_CLEANUP_JS = b"""
self.addEventListener('install', () => {
  self.skipWaiting();
});
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
      .then(() => self.registration.unregister())
      .then(() => self.clients.matchAll({ type: 'window', includeUncontrolled: true }))
      .then((clients) => Promise.all(clients.map((client) => client.navigate(client.url))))
  );
});
"""

# Self-healing recovery module if a returning browser serves a stale cached React index.html
LEGACY_CLIENT_RECOVERY_JS = b"""
(async () => {
  try {
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister()));
    }
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
  } catch {}
  try {
    if (!sessionStorage.getItem('stratus_py_recovered')) {
      sessionStorage.setItem('stratus_py_recovered', '1');
      window.location.replace('/?py_reload=' + Date.now());
      return;
    }
  } catch {}
  window.location.reload();
})();
"""


def resolve_confined_file(base_dir: str, rel_path: str) -> str | None:
    """Safely resolves a static file strictly inside base_dir, blocking path traversal."""
    cleaned = rel_path.lstrip("/")
    candidate = os.path.realpath(os.path.join(base_dir, cleaned))
    if not candidate.startswith(base_dir + os.sep):
        return None
    if not os.path.isfile(candidate):
        return None
    return candidate


class ReusableThreadingHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True


class StratusRequestHandler(BaseHTTPRequestHandler):
    server_version = "StratusPythonCSV/2.0"
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args: object) -> None:
        print(f"[Stratus] {self.command} {self.path} -> {args[1] if len(args) > 1 else ''}")

    def _send_bytes(
        self,
        data: bytes,
        content_type: str,
        status: int = 200,
        cache_control: str = "no-cache",
        send_body: bool = True,
        extra_headers: dict[str, str] | None = None,
    ) -> None:
        try:
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", cache_control)
            self.send_header("X-Content-Type-Options", "nosniff")
            if extra_headers:
                for k, v in extra_headers.items():
                    self.send_header(k, v)
            self.end_headers()
            if send_body and data:
                self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _send_json(
        self,
        obj: object,
        status: int = 200,
        cache_control: str = "no-cache",
        send_body: bool = True,
    ) -> None:
        raw = json.dumps(obj).encode("utf-8")
        self._send_bytes(raw, "application/json; charset=utf-8", status=status, cache_control=cache_control, send_body=send_body)

    def do_HEAD(self) -> None:
        self._handle_request(send_body=False)

    def do_GET(self) -> None:
        self._handle_request(send_body=True)

    def _handle_request(self, send_body: bool = True) -> None:
        try:
            self._route_request(send_body=send_body)
        except Exception:
            traceback.print_exc()
            err = b"<!doctype html><html><body><h1>Stratus Weather</h1><p>Temporary server error. Please refresh.</p></body></html>"
            self._send_bytes(err, "text/html; charset=utf-8", status=500, cache_control="no-store", send_body=send_body)

    def _route_request(self, send_body: bool = True) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        qs = urllib.parse.parse_qs(parsed.query)

        if path == "/" or path == "/index.html":
            unit = "F" if (qs.get("unit", ["C"])[0] or "C").upper() == "F" else "C"
            date_iso = (qs.get("date", [""])[0] or "").strip()[:10] or None
            csv_state = build_csv_dashboard_payload(date_iso=date_iso)
            ml_report = train_and_evaluate_ridge_forecaster(csv_state.get("records", []))
            html_doc = render_dashboard_html(csv_state, ml_report=ml_report, unit=unit)
            self._send_bytes(
                html_doc.encode("utf-8"),
                "text/html; charset=utf-8",
                cache_control="no-store, no-cache, must-revalidate",
                send_body=send_body,
            )
            return

        if path == "/manifest.webmanifest":
            self._send_bytes(
                json.dumps(MANIFEST_DATA).encode("utf-8"),
                "application/manifest+json; charset=utf-8",
                cache_control="public, max-age=3600",
                send_body=send_body,
            )
            return

        if path == "/sw.js":
            sw_path = resolve_confined_file(STATIC_DIR, "sw.js")
            if sw_path:
                with open(sw_path, "rb") as fh:
                    self._send_bytes(
                        fh.read(),
                        "application/javascript; charset=utf-8",
                        cache_control="no-store, no-cache, must-revalidate",
                        send_body=send_body,
                        extra_headers={"Service-Worker-Allowed": "/"},
                    )
                return

        if path in ("/dev-sw.js", "/workbox-sw.js") or path.startswith("/workbox-"):
            self._send_bytes(
                LEGACY_SW_CLEANUP_JS,
                "application/javascript; charset=utf-8",
                cache_control="no-store, no-cache, must-revalidate",
                send_body=send_body,
                extra_headers={"Service-Worker-Allowed": "/"},
            )
            return

        if path in ("/src/main.tsx", "/registerSW.js", "/@vite/client") or (
            path.startswith("/assets/") and path.endswith(".js")
        ):
            self._send_bytes(
                LEGACY_CLIENT_RECOVERY_JS,
                "application/javascript; charset=utf-8",
                cache_control="no-store, no-cache, must-revalidate",
                send_body=send_body,
            )
            return

        if path.startswith("/static/"):
            rel = path[len("/static/"):]
            fpath = resolve_confined_file(STATIC_DIR, rel)
            if fpath:
                mime, _ = mimetypes.guess_type(fpath)
                with open(fpath, "rb") as fh:
                    self._send_bytes(
                        fh.read(),
                        mime or "application/octet-stream",
                        cache_control="no-cache",
                        send_body=send_body,
                    )
                return

        pub_file = resolve_confined_file(PUBLIC_DIR, path.lstrip("/"))
        if pub_file:
            mime, _ = mimetypes.guess_type(pub_file)
            with open(pub_file, "rb") as fh:
                self._send_bytes(
                    fh.read(),
                    mime or "application/octet-stream",
                    cache_control="public, max-age=86400",
                    send_body=send_body,
                )
            return

        self._send_json({"error": "Not found"}, status=404, send_body=send_body)


def run_server() -> None:
    parser = argparse.ArgumentParser(description="Stratus Weather Pure Python CSV Server")
    parser.add_argument("--host", default=os.environ.get("HOST", "0.0.0.0"))
    parser.add_argument("--port", type=int, default=int(os.environ.get("PORT", "3000")))
    args, _ = parser.parse_known_args()

    server = ReusableThreadingHTTPServer((args.host, args.port), StratusRequestHandler)
    print(f"Stratus Weather (Python CSV-Only) running on http://{args.host}:{args.port}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    run_server()
