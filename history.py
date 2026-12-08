import os
from datetime import datetime

import cv2
import numpy as np
import psycopg
from dotenv import load_dotenv

load_dotenv()

DATABASE_URL = os.getenv("DATABASE_URL")

DRAWING_HISTORY = "./data/animation.mp4"
RESULT_CANVAS = "./data/final_canvas.png"

CANVAS_WIDTH = int(os.getenv("CANVAS_WIDTH"))
CANVAS_HEIGHT = int(os.getenv("CANVAS_HEIGHT")) 

FRAME_INTERVAL = 50
PROGRESS_INTERVAL = 100_000

os.makedirs("./data", exist_ok=True)

output_width = CANVAS_WIDTH
output_height = CANVAS_HEIGHT

fourcc = cv2.VideoWriter_fourcc(*"mp4v")
out = cv2.VideoWriter(DRAWING_HISTORY, fourcc, 30, (output_width, output_height))
canvas = np.zeros((output_height, output_width, 3), dtype=np.uint8)

query = """
    SELECT painted_at, x, y, color, brush_size
    FROM history
    ORDER BY id
"""

frame_count = 0
valid_records = 0
start_timestamp = None
end_timestamp = None

try:
    with psycopg.connect(DATABASE_URL) as connection:
        with connection.cursor(name="history_cursor") as cursor:
            cursor.itersize = 50_000
            cursor.execute(query)

            for timestamp, x, y, color, size in cursor:
                valid_records += 1
                start_timestamp = (
                    timestamp
                    if start_timestamp is None
                    else min(start_timestamp, timestamp)
                )
                end_timestamp = (
                    timestamp
                    if end_timestamp is None
                    else max(end_timestamp, timestamp)
                )

                rgb = tuple(int(color.strip(" #")[i : i + 2], 16) for i in (0, 2, 4))
                bgr = (rgb[2], rgb[1], rgb[0])
                cv2.circle(canvas, (int(x), int(y)), max(0, int(size) // 2), bgr, -1)

                if frame_count % FRAME_INTERVAL == 0:
                    out.write(canvas)

                frame_count += 1

                if frame_count % PROGRESS_INTERVAL == 0:
                    print(f"Processed {frame_count} paint operations")
finally:
    out.release()

cv2.imwrite(RESULT_CANVAS, canvas)

print(f"Output: {DRAWING_HISTORY}")
print(f"Actions: {valid_records}")

if start_timestamp is not None and end_timestamp is not None:
    start_date = datetime.fromtimestamp(start_timestamp / 1000).strftime(
        "%Y-%m-%d %H:%M:%S"
    )
    end_date = datetime.fromtimestamp(end_timestamp / 1000).strftime(
        "%Y-%m-%d %H:%M:%S"
    )
    duration_hours = (end_timestamp - start_timestamp) / 3_600_000

    print(f"Start: {start_date}")
    print(f"End: {end_date}")
    print(f"Duration: {duration_hours:.1f} hours")

print(f"Frames: {frame_count // FRAME_INTERVAL}")
