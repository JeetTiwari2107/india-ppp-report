"""Serve only the synthetic developer preview on loopback."""
import argparse
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent
ALLOWED = {"/", "/index.html", "/app.js", "/chart.js", "/data-client.js", "/style.css", "/favicon.svg", "/sitemap.xml", "/data/bootstrap.json", "/data/mpce-454bb0538f74663bffd7.json"}

class PreviewHandler(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".json": "application/json", ".js": "text/javascript"}
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)
    def send_head(self):
        port = self.server.server_port
        if self.headers.get("Host") not in {f"127.0.0.1:{port}", f"localhost:{port}"}:
            self.send_error(403); return None
        try:
            route = urlsplit(self.path).path
        except ValueError:
            self.send_error(400); return None
        if route not in ALLOWED:
            self.send_error(404); return None
        path = ROOT / (route.lstrip("/") or "index.html")
        if path.resolve() != path or not path.is_file():
            self.send_error(404); return None
        self.path = route
        return super().send_head()
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; object-src 'none'; form-action 'none'; frame-ancestors 'none'")
        super().end_headers()

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8879)
    args = parser.parse_args()
    with ThreadingHTTPServer(("127.0.0.1", args.port), PreviewHandler) as server:
        print(f"Synthetic preview: http://127.0.0.1:{server.server_port}/", flush=True)
        server.serve_forever()
