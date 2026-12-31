"""Read only local video containers. Stream poses without storing extracted images."""
from fractions import Fraction
import json
import math
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
BUILD = ROOT / ".build"
POSE = BUILD / "pose"
BALL = BUILD / "ball"
FF = shutil.which("ffmpeg") or "/opt/homebrew/bin/ffmpeg"
PROBE = shutil.which("ffprobe") or "/opt/homebrew/bin/ffprobe"
INPUT = ["-v", "error", "-protocol_whitelist", "file", "-format_whitelist", "mov,matroska,webm,avi,mpegts,mp4"]
LIMIT = 120
FLIGHT_LIMIT = 1800


def build():
    compile_swift(POSE, sorted((ROOT / "backend").glob("*.swift")))
    compile_swift(BALL, [ROOT / "backend/flight/BallScan.swift"])


def compile_swift(binary, sources):
    if binary.exists() and binary.stat().st_mtime >= max(p.stat().st_mtime for p in sources):
        return
    BUILD.mkdir(exist_ok=True)
    print("正在编译本机分析模块", binary.name, flush=True)
    with tempfile.TemporaryDirectory(dir=BUILD) as tmp:
        target = Path(tmp) / binary.name
        subprocess.run(["swiftc", "-O", "-module-cache-path", str(BUILD / "modules"),
                        *sources, "-o", target], check=True)
        os.replace(target, binary)


def metadata(path, flight=False):
    args = [PROBE, *INPUT, "-select_streams", "v:0", "-show_entries",
            "stream=width,height,avg_frame_rate,duration:stream_side_data=rotation:format=duration",
            "-of", "json", path]
    try:
        result = json.loads(subprocess.check_output(args, timeout=20, stderr=subprocess.DEVNULL))
        v = result["streams"][0]
        width, height = int(v["width"]), int(v["height"])
        if any(abs(item.get("rotation", 0)) % 180 == 90 for item in v.get("side_data_list", [])):
            width, height = height, width
        duration = float(v.get("duration") or result["format"]["duration"])
        fps = float(Fraction(v["avg_frame_rate"]))
    except (subprocess.SubprocessError, KeyError, IndexError, ValueError, ZeroDivisionError):
        raise ValueError("无法读取视频。请使用 MP4、MOV 或 WebM 视频。")
    if not 0 < duration <= (FLIGHT_LIMIT if flight else LIMIT):
        raise ValueError("后场分析支持最长 30 分钟的视频。" if flight else "请选择不超过 2 分钟的片段。")
    if not (0 < fps <= 480 and 0 < width * height <= 36000000):
        raise ValueError("视频分辨率或帧率超出处理范围。")
    return width, height, duration, fps


def transcode(path, flight=False):
    metadata(path, flight)
    out = path.with_suffix(".mp4")
    cmd = [FF, *INPUT, "-i", path, "-map", "0:v:0", "-an", "-t", str(FLIGHT_LIMIT if flight else LIMIT),
           "-vf", "scale=1920:1920:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1",
           "-c:v", "libx264", "-preset", "veryfast", "-crf", "19", "-maxrate", "8M", "-bufsize", "12M",
           "-pix_fmt", "yuv420p", "-movflags", "+faststart", out]
    subprocess.run(cmd, check=True, timeout=2400 if flight else 240, stderr=subprocess.DEVNULL)
    return out


def timestamps(path):
    # Keep presentation timestamps so the viewer can step through variable-rate recordings.
    stamps = subprocess.check_output([PROBE, *INPUT, "-select_streams", "v:0", "-show_entries",
                                     "packet=pts_time", "-of", "csv=p=0", path],
                                     timeout=25, stderr=subprocess.DEVNULL)
    ts = sorted(float(x.split(b",")[0]) for x in stamps.splitlines()
                if x and x[:1] in b"-0123456789")
    if len(ts) < 2:
        raise ValueError("视频太短，至少需要两帧。")
    return [round(t - ts[0], 6) for t in ts]


def scan(path, flight=False):
    width, height, duration, fps = metadata(path, flight)
    ts = timestamps(path)
    if flight:
        # Follow the much smaller ball without Vision's letterboxing or pose sampling.
        step = max(1, math.ceil(fps/120), math.ceil(len(ts)/108000))
        ratio = min(1, 1920/max(width,height))
        w, h = (max(2, round(x*ratio/2)*2) for x in (width,height))
        vf = f"select=not(mod(n\\,{step})),scale={w}:{h}"
        yield dict(fps=fps, duration=duration, times=ts, step=step, target=len(ts[::step]), size=[w,h])
        yield from decode(path, ts[::step], vf, "rgb24", [BALL,str(w),str(h)], True)
        return
    step = max(1, round(fps / 20), math.ceil(len(ts)/620))
    target = len(ts[::step])
    # Use explicit dimensions, including padding, for correct projection back to the source.
    w, h = (max(2, round(256 * x / max(width,height))*2) for x in (width, height))
    vf = f"select=not(mod(n\\,{step})),scale={w}:{h},format=bgra,pad=512:512:(ow-iw)/2:(oh-ih)/2"
    yield dict(fps=fps, times=ts, step=step, target=target, scale=[w/512, h/512])
    yield from decode(path, ts[::step], vf, "bgra", [POSE], False)


def decode(path, times, vf, pixel_format, engine, flight):
    with subprocess.Popen([FF, *INPUT, "-i", path, "-map", "0:v:0", "-vf", vf, "-frames:v", str(len(times)),
                           "-fps_mode", "passthrough", "-f", "rawvideo", "-pix_fmt", pixel_format, "pipe:1"],
                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as decoder:
        try:
            with subprocess.Popen(engine, stdin=decoder.stdout, stdout=subprocess.PIPE,
                                  stderr=subprocess.DEVNULL) as pose:
                decoder.stdout.close()
                try:
                    count = 0
                    for line in pose.stdout:
                        frame = json.loads(line)
                        if flight and isinstance(frame, list):
                            frame = {"balls": frame}
                        frame["t"] = times[count]
                        count += 1
                        yield frame
                    if pose.wait() or decoder.wait() or not count or (flight and count != len(times)):
                        raise ValueError("未能完整读取视频帧，请检查编码或尝试原速 MP4。")
                finally:
                    if pose.poll() is None:
                        pose.kill()
        finally:
            if decoder.poll() is None:
                decoder.kill()
