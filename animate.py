import json
from datetime import datetime

import cv2
import numpy as np

# Constants
INPUT_FILE = "./data/history.jsonl"
OUTPUT_FILE = "./data/animation.mp4"
UPSCALE_FACTOR = 1
BASE_WIDTH = 256
BASE_HEIGHT = 192
FRAME_INTERVAL = 50
PROGRESS_INTERVAL = 10000

# Load data
with open(INPUT_FILE, "r") as f:
    lines = f.readlines()

print(f"Loaded {len(lines)} records")

# Calculate sizes
output_width = BASE_WIDTH * UPSCALE_FACTOR
output_height = BASE_HEIGHT * UPSCALE_FACTOR

# Create video
fourcc = cv2.VideoWriter_fourcc(*"mp4v")
out = cv2.VideoWriter(OUTPUT_FILE, fourcc, 30, (output_width, output_height))
print(f"Video will be created in resolution {output_width}x{output_height}")

# Canvas
canvas = np.zeros((output_height, output_width, 3), dtype=np.uint8)

# Variables for statistics
frame_count = 0
valid_lines = 0
start_timestamp = None
end_timestamp = None

# Process data
for line in lines:
    try:
        data = json.loads(line.strip())
        valid_lines += 1

        # Timestamps
        timestamp = data.get("timestamp", 0)
        if start_timestamp is None or timestamp < start_timestamp:
            start_timestamp = timestamp
        if end_timestamp is None or timestamp > end_timestamp:
            end_timestamp = timestamp

        # Coordinates
        x = int(data.get("x", 0) * output_width / BASE_WIDTH)
        y = int(data.get("y", 0) * output_height / BASE_HEIGHT)
        color = data.get("color", "#000000")
        size = max(1, int(data.get("size", 1) * output_height / BASE_HEIGHT))

        # Color
        hex_color = color.lstrip("#")
        rgb = tuple(int(hex_color[i : i + 2], 16) for i in (0, 2, 4))
        bgr = (rgb[2], rgb[1], rgb[0])

        # Drawing
        cv2.circle(canvas, (x, y), size, bgr, -1)

        # Frames
        if frame_count % FRAME_INTERVAL == 0:
            out.write(canvas)

        frame_count += 1

        if frame_count % PROGRESS_INTERVAL == 0:
            print(f"Processed {frame_count} points")

    except Exception as e:
        continue

# Finish
out.release()
print(f"Animation ready: {OUTPUT_FILE}")

# Save final canvas
final_canvas_path = "./data/final_canvas.png"
cv2.imwrite(final_canvas_path, canvas)
print(f"Final canvas saved: {final_canvas_path}")

# Statistics
print("\nAnimation statistics:")
print(f"Valid pixels (lines): {valid_lines}")
print(f"Total processed: {frame_count}")

if start_timestamp and end_timestamp:
    start_date = datetime.fromtimestamp(start_timestamp / 1000).strftime(
        "%Y-%m-%d %H:%M:%S"
    )
    end_date = datetime.fromtimestamp(end_timestamp / 1000).strftime(
        "%Y-%m-%d %H:%M:%S"
    )
    duration = (end_timestamp - start_timestamp) / 1000 / 3600
    print(f"Start: {start_date}")
    print(f"End: {end_date}")
    print(f"Duration: {duration:.1f} hours")

print(f"Frames in animation: {frame_count // FRAME_INTERVAL}")
