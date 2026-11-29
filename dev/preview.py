#!/usr/bin/env python3
"""Open the dashboard as a plain web page with made-up data, to look at the interface
without loading the extension. Nothing here is used by the extension itself.

    python3 dev/preview.py          # serves http://127.0.0.1:4310/dashboard.html
    python3 dev/preview.py 4400     # another port
"""
import http.server, os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MOCK = os.path.join(ROOT, "dev", "mock.js")
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 4310


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=ROOT, **k)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_GET(self):
        path = self.path.split("?")[0]
        if path == "/dashboard.html":
            body = open(os.path.join(ROOT, "dashboard.html"), "rb").read().replace(
                b'<script type="module"', b'<script src="/dev/mock.js"></script>\n<script type="module"')
            self.send_response(200)
            self.send_header("Content-Type", "text/html")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        super().do_GET()

    def log_message(self, *a):
        pass


if __name__ == "__main__":
    print(f"Cookie Commander preview: http://127.0.0.1:{PORT}/dashboard.html  (Ctrl+C to stop)")
    http.server.ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
