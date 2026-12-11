#!/usr/bin/env python3
"""本地预览服务器：静态文件 + 禁用缓存。

浏览器会把 ES Module 缓存得很狠，改完 js/css 常常看不到效果。
这个服务器给每个响应都加上 no-store，改一行刷新一次就能看到。

用法：
    python3 serve.py            # 默认 http://127.0.0.1:8777
    python3 serve.py 8080       # 换端口
"""

import os
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8777
ROOT = os.path.dirname(os.path.abspath(__file__))


class NoCacheHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")
        super().end_headers()

    def log_message(self, fmt, *args):
        # 只打错误，别把终端刷满
        if str(args[1] if len(args) > 1 else "").startswith(("4", "5")):
            super().log_message(fmt, *args)


if __name__ == "__main__":
    print(f"CYBER TIME CAPSULE  →  http://127.0.0.1:{PORT}/index.html")
    print("Ctrl+C 停止")
    ThreadingHTTPServer(("127.0.0.1", PORT), NoCacheHandler).serve_forever()
