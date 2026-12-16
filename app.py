"""Stratus Weather — Pure Python Offline Meteorological Intelligence Server (zero external APIs)."""

from __future__ import annotations

import argparse
import base64
import json
import mimetypes
import os
import traceback
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from stratus.geospatial import match_nearest_city, search_locations
from stratus.warehouse import save_uploaded_raw_dataset
from ui_renderer import render_dashboard_html
from weather_service import build_stratus_state

BASE_DIR = os.path.dirname(os.path.realpath(__file__))
STATIC_DIR = os.path.realpath(os.path.join(BASE_DIR, "static"))
PUBLIC_DIR = os.path.realpath(os.path.join(BASE_DIR, "public"))
GEO_DIR = os.path.realpath(os.path.join(BASE_DIR, "data", "geo"))

MANIFEST_DATA = {
    "id": "/",
    "name": "Stratus Weather",
    "short_name": "Stratus",
    "description": "Offline data-driven meteorological intelligence system powered by local datasets and CPU ML models.",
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

LEGACY_SW_CLEANUP_JS = b"""
self.addEventListener('install', () => { self.skipWaiting(); });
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
    server_version = "StratusOfflineMet/3.0"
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

    def do_POST(self) -> None:
        try:
            parsed = urllib.parse.urlparse(self.path)
            if parsed.path != "/local/import-dataset":
                self._send_json({"error": "Not found"}, status=404)
                return

            length = int(self.headers.get("Content-Length") or "0")
            if length <= 0 or length > 25 * 1024 * 1024:
                self._send_json({"error": "Invalid upload size (max 25 MB)."}, status=400)
                return

            raw_body = self.rfile.read(length)
            payload = json.loads(raw_body.decode("utf-8"))
            filename = str(payload.get("filename") or "").strip()
            content_b64 = payload.get("contentBase64")
            content_text = payload.get("contentText")
            metadata = payload.get("metadata") if isinstance(payload.get("metadata"), dict) else None

            if not filename:
                self._send_json({"error": "Filename is required."}, status=400)
                return
            if content_b64 is not None:
                file_bytes = base64.b64decode(content_b64)
            elif content_text is not None:
                file_bytes = str(content_text).encode("utf-8")
            else:
                self._send_json({"error": "Dataset content is required."}, status=400)
                return

            ds = save_uploaded_raw_dataset(filename, file_bytes, metadata=metadata)
            self._send_json({
                "ok": True,
                "station": ds["station"],
                "validRows": ds["validRows"],
                "quality": ds["quality"],
            })
        except Exception as exc:
            traceback.print_exc()
            self._send_json({"error": str(exc)}, status=400)

    def _handle_request(self, send_body: bool = True) -> None:
        try:
            self._route_request(send_body=send_body)
        except Exception:
            traceback.print_exc()
            err = b"<!doctype html><html><body><h1>Stratus Weather</h1><p>Internal server error.</p></body></html>"
            self._send_bytes(err, "text/html; charset=utf-8", status=500, cache_control="no-store", send_body=send_body)

    def _route_request(self, send_body: bool = True) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        qs = urllib.parse.parse_qs(parsed.query)

        # Explicitly block all legacy external-proxy /api/* endpoints
        if path.startswith("/api/"):
            self._send_json({"error": "External API endpoints are permanently disabled in Stratus Offline Mode."}, status=404, send_body=send_body)
            return

        if path == "/" or path == "/index.html":
            unit = "F" if (qs.get("unit", ["C"])[0] or "C").upper() == "F" else "C"
            date_iso = (qs.get("date", [""])[0] or "").strip()[:10] or None
            loc_q = (qs.get("location", [""])[0] or "").strip() or None
            ds_id = (qs.get("dataset", [""])[0] or "").strip() or None
            state_payload = build_stratus_state(location_query=loc_q, dataset_id=ds_id, date_iso=date_iso)
            html_doc = render_dashboard_html(state_payload, unit=unit)
            self._send_bytes(
                html_doc.encode("utf-8"),
                "text/html; charset=utf-8",
                cache_control="no-store, no-cache, must-revalidate",
                send_body=send_body,
            )
            return

        if path == "/local/state":
            date_iso = (qs.get("date", [""])[0] or "").strip()[:10] or None
            loc_q = (qs.get("location", [""])[0] or "").strip() or None
            ds_id = (qs.get("dataset", [""])[0] or "").strip() or None
            state_payload = build_stratus_state(location_query=loc_q, dataset_id=ds_id, date_iso=date_iso)
            # Exclude full gazetteer from incremental state responses to keep payload snappy
            compact = {k: v for k, v in state_payload.items() if k != "gazetteer"}
            self._send_json(compact, cache_control="no-store", send_body=send_body)
            return

        if path == "/local/geocode":
            q = (qs.get("q", [""])[0] or "").strip()
            self._send_json({"results": search_locations(q, limit=10)}, cache_control="no-cache", send_body=send_body)
            return

        if path == "/local/gps-match":
            try:
                lat = float(qs.get("lat", [""])[0])
                lon = float(qs.get("lon", [""])[0])
                if not (-90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0):
                    raise ValueError("Out of bounds")
            except (ValueError, IndexError):
                self._send_json({"error": "Invalid lat/lon coordinates."}, status=400, send_body=send_body)
                return
            matched = match_nearest_city(lat, lon)
            self._send_json(matched, cache_control="no-store", send_body=send_body)
            return

        if path.startswith("/data/geo/"):
            rel = path[len("/data/geo/"):]
            fpath = resolve_confined_file(GEO_DIR, rel)
            if fpath and fpath.endswith(".geojson"):
                with open(fpath, "rb") as fh:
                    self._send_bytes(fh.read(), "application/geo+json; charset=utf-8", cache_control="public, max-age=86400", send_body=send_body)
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
    parser = argparse.ArgumentParser(description="Stratus Weather Offline Meteorological Intelligence Server")
    parser.add_argument("--host", default=os.environ.get("HOST", "0.0.0.0"))
    parser.add_argument("--port", type=int, default=int(os.environ.get("PORT", "3000")))
    args, _ = parser.parse_known_args()

    server = ReusableThreadingHTTPServer((args.host, args.port), StratusRequestHandler)
    print(f"Stratus Weather (Offline Meteorological Intelligence) running on http://{args.host}:{args.port}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    run_server()
