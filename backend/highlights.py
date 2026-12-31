"""Export selected original-speed video ranges from a private upload directory."""
from pathlib import Path
import subprocess
import tempfile

from backend import media


def _ranges(intervals, duration):
    """Validate the browser's [start, end) times; normalize once to FFmpeg microseconds."""
    if not isinstance(intervals, list) or not 1 <= len(intervals) <= 600:
        raise ValueError("请选择 1 至 600 个剪辑片段。")
    ranges = []
    previous = 0
    for pair in intervals:
        if not isinstance(pair, (list, tuple)) or len(pair) != 2:
            raise ValueError("每个片段需要开始和结束时间。")
        if not all(type(t) in (int, float) and 0 <= t <= duration + .001 for t in pair):
            raise ValueError("剪辑时间超出视频范围。")
        a, b = pair
        if a < previous or a >= b:
            raise ValueError("片段须按时间排列，不能重叠或倒序。")
        previous = b
        start, stop = round(a * 1e6), round(min(b, duration) * 1e6)
        if start >= stop:
            raise ValueError("剪辑片段过短。")
        if ranges and ranges[-1][1] == start:
            ranges[-1] = (ranges[-1][0], stop)
        else:
            ranges.append((start, stop))
    return ranges


def _filters(ranges, width, height):
    # Binary trees keep the expression depth and per-frame work logarithmic.
    # A single streaming decoder avoids retaining one frame queue per interval.
    # Seek on an integer second. A fractional input seek rounds in the source
    # time base and can turn an exact end boundary into an extra selected frame.
    base = ranges[0][0] // 1000000 * 1000000
    spans = []
    elapsed = 0
    for a, b in ranges:
        spans.append((a-base, b-base, a-base-elapsed))
        elapsed += b-a

    def tree(lo, hi, select):
        a, b, gap = spans[lo]
        if hi-lo == 1:
            return f"lt(pts,{b})" if select else str(gap)
        mid = (lo+hi)//2
        # Between starts, frames after the current end are discarded.
        t = "pts" if select else "PTS"
        return (f"if(lt({t},{spans[mid][0]}),"
                f"{tree(lo,mid,select)},{tree(mid,hi,select)})")

    # Compare integer microseconds so decimal boundaries do not duplicate a frame.
    filters = ["settb=AVTB", f"trim=start_pts={spans[0][0]}:end_pts={spans[-1][1]}"]
    if len(spans) > 1:
        filters.append(f"select='{tree(0,len(spans),True)}'")
        # Subtract only gaps. Frame-number resampling would change variable-rate timing.
        filters.append(f"setpts='PTS-({tree(0,len(spans),False)})'")
    filters.append("setpts=PTS-STARTPTS")
    ratio = min(1, 1920/max(width,height))
    w, h = (max(2, 2*round(n*ratio/2)) for n in (width,height))
    # scale preserves the display aspect ratio, including non-square source pixels.
    filters.append(f"scale={w}:{h}")
    return ",".join(filters)


def render(src, intervals):
    """Return a new, silent H.264 MP4 next to src. The caller owns both files."""
    if (not isinstance(src, Path) or src.is_symlink() or not src.is_file()
            or not 0 < src.stat().st_size <= 2**31):
        raise ValueError("请选择有效的本机视频文件。")
    src = src.absolute()
    width, height, duration, _ = media.metadata(src, flight=True)
    if width < 2 or height < 2:
        raise ValueError("视频画面尺寸无效。")
    ranges = _ranges(intervals, duration)
    start, stop = ranges[0][0] // 1000000, ranges[-1][1]
    with tempfile.NamedTemporaryFile(dir=src.parent, prefix="highlights-", suffix=".mp4", delete=False) as tmp:
        out = Path(tmp.name)
    cmd = [
        media.FF, *media.INPUT, "-nostdin", "-y", "-ss", str(start),
        "-t", f"{stop/1e6-start+1:.6f}", "-i", src, "-map", "0:v:0",
        "-map_metadata", "-1", "-map_chapters", "-1", "-an", "-sn", "-dn",
        "-vf", _filters(ranges, width, height), "-fps_mode", "vfr",
        "-enc_time_base", "1:60000", "-c:v", "libx264", "-preset", "veryfast",
        "-crf", "19", "-maxrate", "8M", "-bufsize", "12M", "-pix_fmt", "yuv420p",
        "-movflags", "+faststart", out,
    ]
    try:
        subprocess.run(cmd, check=True, timeout=2400, stderr=subprocess.DEVNULL)
        # Empty or broken streams may produce just an MP4 header with exit status zero.
        media.metadata(out, flight=True)
        return out
    except (OSError, subprocess.SubprocessError, ValueError) as exc:
        out.unlink(missing_ok=True)
        raise ValueError("未能导出剪辑，请检查片段长度、视频编码和可用磁盘空间。") from exc
