#!/usr/bin/env python3
"""Single-user loopback server for SwingLab. No package installation or external listener."""
import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import mimetypes
from pathlib import Path
import secrets
import shutil
import subprocess
import sys
import tempfile
import threading
from urllib.parse import urlsplit
import webbrowser

from backend import media, coach, highlights

WEB = media.ROOT / "web"
STATIC = {"index.html", "assets/logo.svg", "assets/court-demo.mp4"}
STATIC.update(f"js/{name}.js" for name in (
    "app", "analysis", "icons", "flight", "court", "court-fit", "rally",
    "overview", "footwork", "playbook", "clips", "diagnosis", "review",
))
STATIC.update(f"css/{name}.css" for name in ("style", "court", "overview", "playbook", "review"))
STATIC.update(f"assets/phase-{i}.jpg" for i in range(6))
TOKEN = secrets.token_urlsafe(32)
PROCESSING = threading.BoundedSemaphore(2)


class Handler(BaseHTTPRequestHandler):
    def allowed(self):
        port = self.server.server_port
        return self.headers.get("Host") in (f"127.0.0.1:{port}", f"localhost:{port}")

    def respond(self, mime, length=None, status=200):
        self.send_response(status)
        self.send_header("Content-Type", mime)
        if length is not None:
            self.send_header("Content-Length", str(length))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.end_headers()

    def reply(self, data, status=200):
        raw = json.dumps(data, ensure_ascii=False).encode()
        self.respond("application/json", len(raw), status)
        self.wfile.write(raw)

    def do_GET(self):
        if not self.allowed():
            return self.send_error(403)
        path = urlsplit(self.path).path
        if path == "/api/status":
            return self.reply({"token": TOKEN, "codex": coach.status(), "vision": media.POSE.exists()})
        name = path[1:] or "index.html"
        if name not in STATIC or not (WEB / name).is_file():
            return self.send_error(404)
        raw = (WEB / name).read_bytes()
        self.respond(mimetypes.guess_type(name)[0], len(raw))
        self.wfile.write(raw)

    def do_POST(self):
        if (not self.allowed() or self.headers.get("Origin") != "http://" + self.headers["Host"]
                or self.headers.get("X-Swing-Token") != TOKEN):
            return self.send_error(403)
        if self.path not in ("/api/codex", "/api/scan", "/api/flight", "/api/convert", "/api/flight-convert", "/api/pose", "/api/highlights"):
            return self.send_error(404)
        streaming = False
        try:
            length = int(self.headers.get("Content-Length", 0))
            maximum = {"/api/codex": 14*1024*1024, "/api/pose": 512*512*4,
                       "/api/highlights": 2**31 + 65540,
                       "/api/flight": 2**31, "/api/flight-convert": 2**31}.get(self.path, 500*1024*1024)
            if not 0 < length <= maximum:
                return self.reply({"error": "数据大小超出限制。"}, 413)
            if self.path == "/api/codex":
                data = json.loads(self.rfile.read(length))
                return self.reply({"message": coach.analyze(data)})
            with PROCESSING, tempfile.TemporaryDirectory(prefix="swing-scan-") as folder:
                if self.path == "/api/pose":
                    output = subprocess.check_output([media.POSE], input=self.rfile.read(length),
                                                     timeout=15, stderr=subprocess.DEVNULL)
                    return self.reply(json.loads(output))
                if self.path == "/api/highlights":
                    # Binary body: 4-byte big-endian length, UTF-8 ranges, original file.
                    # Only numeric time ranges are accepted; paths are local to this request.
                    if length < 8:
                        raise ValueError("缺少剪辑信息。")
                    size = int.from_bytes(self.rfile.read(4), "big")
                    length -= 4 + size
                    if not 2 <= size <= 65536 or not 0 < length <= 2**31:
                        raise ValueError("剪辑范围或视频长度无效。")
                    try:
                        intervals = json.loads(self.rfile.read(size))
                    except (ValueError, RecursionError) as exc:
                        raise ValueError("剪辑列表格式错误。") from exc
                src = Path(folder) / "clip.bin"
                with src.open("wb") as f:
                    while length:
                        chunk = self.rfile.read(min(1024*1024, length))
                        if not chunk:
                            return
                        f.write(chunk)
                        length -= len(chunk)
                if self.path in ("/api/convert", "/api/flight-convert", "/api/highlights"):
                    dest = (highlights.render(src, intervals) if self.path == "/api/highlights"
                            else media.transcode(src, self.path == "/api/flight-convert"))
                    self.respond("video/mp4", dest.stat().st_size)
                    with dest.open("rb") as f:
                        shutil.copyfileobj(f, self.wfile)
                    return
                for record in media.scan(src, flight=self.path == "/api/flight"):
                    if not streaming:
                        self.respond("application/x-ndjson")
                        streaming = True
                    self.wfile.write(json.dumps(record).encode() + b"\n")
                self.wfile.write(b'{"done":true}\n')
        except (BrokenPipeError, ConnectionResetError):
            pass
        except (ValueError, KeyError, TypeError, AttributeError, IndexError, OSError, subprocess.SubprocessError) as exc:
            msg = str(exc) if type(exc) is ValueError and str(exc)[:1] and not str(exc).isascii() else "处理失败，请检查文件格式或本机分析模块。"
            if streaming:
                self.wfile.write(json.dumps({"error": msg}).encode() + b"\n")
            else:
                self.reply({"error": msg}, 400)


def prepare_runtime(check=False):
    """Report missing local prerequisites without installing or signing in."""
    if sys.platform != "darwin":
        raise SystemExit("当前版本依赖 Apple Vision，请在 Mac 上运行。")
    if sys.version_info < (3, 9):
        raise SystemExit("请使用 Python 3.9 或更高版本。")
    if (not shutil.which("swiftc") or not shutil.which("xcode-select") or
            subprocess.run(["xcode-select", "-p"], capture_output=True).returncode):
        raise SystemExit("缺少 Swift 编译环境。请先按 README 安装或选择 Xcode 命令行工具。")
    missing = [name for name, path in (("ffmpeg", media.FF), ("ffprobe", media.PROBE))
               if not shutil.which(path)]
    if missing:
        raise SystemExit("找不到 " + "、".join(missing) + "。请按 README 检查 FFmpeg 和 PATH。")
    if check:
        absent = sorted(name for name in STATIC if not (WEB / name).is_file())
        if absent:
            raise SystemExit("项目文件不完整，缺少 " + "、".join(absent))
        print("已找到 Python、Swift、FFmpeg 和 ffprobe。")
    try:
        media.build()
    except (OSError, subprocess.SubprocessError) as exc:
        raise SystemExit("无法编译分析模块，请检查 Xcode 命令行工具版本和项目目录写入权限。") from exc
    if check:
        # Exercise real decoding, detection and H.264 export, never the user's files or account.
        try:
            with tempfile.TemporaryDirectory(prefix="swing-check-") as folder:
                demo = Path(folder) / "demo.mp4"
                shutil.copyfile(WEB / "assets/court-demo.mp4", demo)
                records = media.scan(demo, flight=True)
                meta = next(records)
                frames = sum(1 for _ in records)
                if not frames or frames != meta["target"]:
                    raise ValueError("模拟视频未完整解码。")
                highlights.render(demo, [[0, .5]])
        except (OSError, ValueError, StopIteration, subprocess.SubprocessError) as exc:
            raise SystemExit("示例检查失败。请使用支持 libx264 和 -fps_mode 的 FFmpeg，并检查 ffprobe。") from exc
        print(f"自检通过，模拟视频共 {frames} 帧，已验证球路处理和 MP4 导出。")


def main():
    args = argparse.ArgumentParser()
    args.add_argument("--port", type=int, default=8765)
    args.add_argument("--open", action="store_true")
    args.add_argument("--check", action="store_true", help="检查环境、编译模块并处理模拟视频，然后退出")
    opt = args.parse_args()
    prepare_runtime(opt.check)
    if opt.check:
        return
    with ThreadingHTTPServer(("127.0.0.1", opt.port), Handler) as server:
        url = f"http://127.0.0.1:{server.server_port}"
        print(f"SwingLab  {url}   ·   按 Control + C 结束", flush=True)
        if opt.open:
            webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
