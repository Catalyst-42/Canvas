import argparse
import bisect
import datetime
import json
import os
import shutil
import signal
import subprocess
import sys
from collections import deque
from pathlib import Path

import cv2
import numpy as np
from PIL import GifImagePlugin, Image, ImageDraw, ImageFont

try:
    import orjson

    json_loads = orjson.loads
except ImportError:
    json_loads = json.loads

WIDTH, HEIGHT = 256, 192
HEADER_HEIGHT = 16
SCALE_FACTOR = 2
OUT_W = WIDTH * SCALE_FACTOR
HEADER_H_OUT = HEADER_HEIGHT * SCALE_FACTOR
OUT_H = HEIGHT * SCALE_FACTOR + HEADER_H_OUT

OUTPUT_FPS = 30
VIDEO_SECONDS_PER_HISTORY_HOUR = 3
MAX_IDLE_REAL_SECONDS = 30 * 60
MIN_FRAMES = 30
BURST_FACTOR = 5.0
TIMESTAMP_SCALE = 1e-3

CRF = 30
PRESET = "veryfast"
# Global variables that can be modified by command line arguments
GIF_FRAME_DURATION_MS = 100  # Increased from 50ms to 100ms (10 FPS instead of 20 FPS)
GIF_QUALITY = 100  # Maximum quality for GIF
GIF_OPTIMIZE = True  # Enable optimization
GIF_COLORS = 128  # Reduced from 256 to 128 colors
GIF_MIN_CHANGED_PIXELS = 512  # Increased threshold to reduce frames
GIF_MAX_FRAME_SIZE = (OUT_W, OUT_H)  # Frame dimensions

ANALYTICS_DIR = Path(__file__).resolve().parent
PROJECT_DIR = ANALYTICS_DIR.parent
HISTORY_DIR = PROJECT_DIR / "dumps"


def iter_events(path):
    with path.open("r", encoding="utf-8") as f:
        for line in f:
            if not line.strip():
                continue
            try:
                event = json_loads(line)
                x = int(event["x"])
                y = int(event["y"])
                color = event["color"].lstrip("#")
                if len(color) != 6 or not (0 <= x < WIDTH and 0 <= y < HEIGHT):
                    continue
                pixel = (int(color[4:6], 16), int(color[2:4], 16), int(color[0:2], 16))
                ts = float(event["timestamp"]) * TIMESTAMP_SCALE
                yield x, y, pixel, ts
            except (json.JSONDecodeError, KeyError, TypeError, ValueError):
                continue


def format_ts(ts):
    try:
        return datetime.datetime.fromtimestamp(ts).strftime("%Y-%m-%d %H:%M:%S")
    except (OSError, ValueError, OverflowError):
        return f"{ts:.1f}"


def scan(path):
    hist = {}
    t0 = t1 = None
    n = 0
    for _, _, _, ts in iter_events(path):
        if t0 is None:
            t0 = ts
        t1 = ts
        s = int(ts)
        hist[s] = hist.get(s, 0) + 1
        n += 1
    return hist, t0, t1, n


def build_frame_times(active_secs, cum_out, n_frames, natural_frames):
    times = []
    last = float(active_secs[-1])
    for i in range(n_frames):
        if i >= natural_frames:
            times.append(last)
            continue
        target = i / OUTPUT_FPS
        if target <= cum_out[0]:
            times.append(float(active_secs[0]))
            continue
        if target >= cum_out[-1]:
            times.append(last)
            continue
        j = bisect.bisect_right(cum_out, target) - 1
        if j >= len(active_secs) - 1:
            times.append(last)
            continue
        span = cum_out[j + 1] - cum_out[j]
        if span <= 0:
            times.append(float(active_secs[j + 1]))
        else:
            frac = (target - cum_out[j]) / span
            times.append(active_secs[j] + frac * (active_secs[j + 1] - active_secs[j]))
    return times


def create_video_for_history(history_path):
    output_video = ANALYTICS_DIR / "out" / f"{history_path.stem}.mp4"
    output_video.parent.mkdir(parents=True, exist_ok=True)

    hist, t0, t1, n_events = scan(history_path)
    if n_events == 0:
        print(f"{history_path.name}: empty, skipping.")
        return True

    active_secs = sorted(hist.keys())
    scale = VIDEO_SECONDS_PER_HISTORY_HOUR / 3600.0
    cum_out = [0.0]
    for i in range(1, len(active_secs)):
        gap = active_secs[i] - active_secs[i - 1]
        cum_out.append(
            cum_out[-1] + (gap * scale if gap <= MAX_IDLE_REAL_SECONDS else 0.0)
        )

    total_out = cum_out[-1] + scale
    natural_frames = max(1, int(round(total_out * OUTPUT_FPS)))
    n_frames = max(natural_frames, MIN_FRAMES)

    events_per_frame = max(1.0, n_events / n_frames)
    drain_cap = max(1, int(events_per_frame * BURST_FACTOR))

    span = max(0.0, t1 - t0)
    frame_times = build_frame_times(active_secs, cum_out, n_frames, natural_frames)

    canvas = np.zeros((HEIGHT, WIDTH, 3), dtype=np.uint8)
    frame_buffer = np.zeros((OUT_H, OUT_W, 3), dtype=np.uint8)

    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        print("ffmpeg not found in PATH")
        return False

    cmd = [
        ffmpeg,
        "-y",
        "-loglevel",
        "error",
        "-f",
        "rawvideo",
        "-vcodec",
        "rawvideo",
        "-s",
        f"{OUT_W}x{OUT_H}",
        "-pix_fmt",
        "bgr24",
        "-r",
        str(OUTPUT_FPS),
        "-i",
        "-",
        "-an",
        "-c:v",
        "libx264",
        "-preset",
        PRESET,
        "-crf",
        str(CRF),
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        str(output_video),
    ]
    writer = subprocess.Popen(cmd, stdin=subprocess.PIPE)

    def emit(ts):
        upscaled = cv2.resize(
            canvas, (OUT_W, OUT_H - HEADER_H_OUT), interpolation=cv2.INTER_NEAREST
        )
        frame_buffer[HEADER_H_OUT:] = upscaled
        frame_buffer[:HEADER_H_OUT] = 0
        cv2.putText(
            frame_buffer,
            format_ts(ts),
            (6, HEADER_H_OUT - 10),
            cv2.FONT_HERSHEY_PLAIN,
            1.0,
            (255, 255, 255),
            1,
            cv2.LINE_8,
        )
        writer.stdin.write(frame_buffer.tobytes())

    print(
        f"{history_path.name}: {span / 3600.0:.2f}h, {n_events:,} events, "
        f"{total_out:.1f}s video, {n_frames} frames"
    )

    step = max(1, n_frames // 100)
    try:
        it = iter_events(history_path)
        next_event = next(it, None)
        backlog = deque()

        for i, ft in enumerate(frame_times):
            while next_event is not None and next_event[3] <= ft:
                backlog.append(next_event)
                next_event = next(it, None)

            drained = 0
            while backlog and drained < drain_cap:
                x, y, pixel, _ = backlog.popleft()
                canvas[y, x] = pixel
                drained += 1

            emit(ft)

            if i % step == 0 or i == n_frames - 1:
                pct = (i + 1) * 100.0 / n_frames
                sys.stdout.write(f"\r  {pct:5.1f}%  backlog {len(backlog):>7}")
                sys.stdout.flush()

        if backlog:
            for x, y, pixel, _ in backlog:
                canvas[y, x] = pixel
            emit(frame_times[-1])

        sys.stdout.write("\r" + " " * 40 + "\r")
        sys.stdout.flush()

    except KeyboardInterrupt:
        print("interrupted, finalizing...")
    finally:
        try:
            writer.stdin.close()
        except Exception:
            pass
        writer.wait()

    print(f"done: {output_video.name} | {n_frames} frames")
    return True


def create_optimized_gif_for_histories(history_paths, output_path, min_changed_pixels, frame_duration_ms, colors):
    output_path.parent.mkdir(parents=True, exist_ok=True)
    temporary_path = output_path.with_name(f".{output_path.name}.tmp")
    canvas = np.zeros((HEIGHT, WIDTH, 3), dtype=np.uint8)
    displayed = np.zeros_like(canvas)
    changed = set()
    frame_count = 0
    event_count = 0

    def valid_events():
        for history_path in history_paths:
            for x, y, pixel, ts in iter_events(history_path):
                timestamp_ms = ts / TIMESTAMP_SCALE
                if 1e12 <= timestamp_ms < 1e13:
                    yield x, y, pixel, ts

    events = iter(valid_events())
    first_event = next(events, None)
    if first_event is None:
        print("No usable history events found.")
        return True

    try:
        with temporary_path.open("wb") as output:
            def emit(ts):
                nonlocal frame_count
                # Optimized frame generation
                rgb = np.repeat(np.repeat(canvas[:, :, ::-1], SCALE_FACTOR, axis=0), SCALE_FACTOR, axis=1)
                frame = Image.new("RGB", GIF_MAX_FRAME_SIZE, (0, 0, 0))
                frame.paste(Image.fromarray(rgb), (0, HEADER_H_OUT))
                
                # Use optimized text rendering
                draw = ImageDraw.Draw(frame)
                draw.text(
                    (6, 4), format_ts(ts), fill=(255, 255, 255), 
                    font=ImageFont.load_default()
                )
                
                # Optimized color conversion with fewer colors
                indexed = frame.convert("P", 
                    palette=Image.Palette.ADAPTIVE, 
                    colors=colors,
                    dither=Image.Dither.NONE
                )
                
                # Optimized GIF parameters
                params = {
                    "duration": frame_duration_ms,
                    "disposal": 2,
                    "include_color_table": True,
                    "optimize": GIF_OPTIMIZE,
                    "quality": GIF_QUALITY,
                }
                
                if frame_count == 0:
                    # Write optimized global header
                    for block in GifImagePlugin._get_global_header(
                        indexed, {"loop": 0, **params}
                    ):
                        output.write(block)
                
                # Write frame data with optimization
                GifImagePlugin._write_frame_data(output, indexed, (0, 0), params)
                frame_count += 1

            first_x, first_y, first_pixel, first_ts = first_event
            emit(first_ts)

            def apply_event(x, y, pixel, ts):
                nonlocal event_count
                if not np.array_equal(canvas[y, x], pixel):
                    canvas[y, x] = pixel
                    if np.array_equal(canvas[y, x], displayed[y, x]):
                        changed.discard((x, y))
                    else:
                        changed.add((x, y))
                event_count += 1
                # Higher threshold for fewer frames
                if len(changed) > min_changed_pixels:
                    emit(ts)
                    displayed[:] = canvas
                    changed.clear()

            apply_event(first_x, first_y, first_pixel, first_ts)
            for event in events:
                apply_event(*event)
            output.write(b";")
        os.replace(temporary_path, output_path)
    finally:
        temporary_path.unlink(missing_ok=True)

    print(
        f"done: {output_path.name} | {frame_count:,} frames, "
        f"{event_count:,} events, threshold > {min_changed_pixels:,} changed pixels"
    )
    return True


def resolve_history_files(targets):
    files = []
    if targets:
        for t in targets:
            p = Path(t)
            if not p.exists():
                candidate = HISTORY_DIR / t
                if candidate.exists():
                    p = candidate
                else:
                    if p.suffix != ".jsonl":
                        candidate = HISTORY_DIR / f"{t}.jsonl"
                        if candidate.exists():
                            p = candidate
            if p.exists():
                files.append(p)
            else:
                print(f"skip: not found {t}")
    if not files:
        files = sorted(HISTORY_DIR.glob("*.jsonl"))
    if not files:
        print(f"no jsonl in {HISTORY_DIR}")
    return files


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("targets", nargs="*", help="JSONL files (default: dumps/*.jsonl)")
    parser.add_argument("--gif", action="store_true", help="generate one animated GIF")
    parser.add_argument(
        "--min-changed-pixels",
        type=int,
        default=GIF_MIN_CHANGED_PIXELS,
        help=f"emit a GIF frame after more than this many changed pixels (default: {GIF_MIN_CHANGED_PIXELS})",
    )
    parser.add_argument(
        "--output",
        type=Path,
        help="GIF output path (default: analytics/out/full-history-optimized.gif)",
    )
    parser.add_argument(
        "--frame-duration",
        type=int,
        default=GIF_FRAME_DURATION_MS,
        help=f"GIF frame duration in milliseconds (default: {GIF_FRAME_DURATION_MS})",
    )
    parser.add_argument(
        "--colors",
        type=int,
        default=GIF_COLORS,
        help=f"Number of colors in GIF palette (default: {GIF_COLORS})",
    )
    args = parser.parse_args()
    if args.min_changed_pixels < 0:
        parser.error("--min-changed-pixels must be zero or greater")
    if args.frame_duration < 10:
        parser.error("--frame-duration must be at least 10ms")
    if args.colors < 2 or args.colors > 256:
        parser.error("--colors must be between 2 and 256")

    # Update settings from command line
    frame_duration_ms = args.frame_duration
    colors = args.colors
    min_changed_pixels = args.min_changed_pixels

    files = resolve_history_files(args.targets)
    if args.gif:
        output_path = args.output or ANALYTICS_DIR / "out" / "full-history-optimized.gif"
        create_optimized_gif_for_histories(files, output_path, min_changed_pixels, frame_duration_ms, colors)
    else:
        for path in files:
            create_video_for_history(path)


signal.signal(signal.SIGTERM, lambda *_: (_ for _ in ()).throw(KeyboardInterrupt))
if __name__ == "__main__":
    main()