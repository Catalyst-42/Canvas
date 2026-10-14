import argparse
import json
import os
import stat
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def action_key(line):
    try:
        event = json.loads(line)
        x = int(event["x"])
        y = int(event["y"])
        color = str(event["color"]).strip().lower().removeprefix("#")
        size = event.get("size", 1)
        if len(color) != 6:
            return None
        int(color, 16)
        return x, y, color, size
    except (json.JSONDecodeError, KeyError, TypeError, ValueError):
        return None


def clean_file(path, apply_changes):
    duplicate_count = 0
    line_count = 0
    previous_action = None
    temp_path = None

    try:
        with path.open("r", encoding="utf-8", newline="") as source:
            if apply_changes:
                with tempfile.NamedTemporaryFile(
                    mode="w",
                    encoding="utf-8",
                    newline="",
                    dir=path.parent,
                    prefix=f".{path.name}.",
                    suffix=".tmp",
                    delete=False,
                ) as target:
                    temp_path = Path(target.name)
                    for line in source:
                        line_count += 1
                        key = action_key(line)
                        if key is not None and key == previous_action:
                            duplicate_count += 1
                            continue
                        target.write(line)
                        previous_action = key
            else:
                for line in source:
                    line_count += 1
                    key = action_key(line)
                    if key is not None and key == previous_action:
                        duplicate_count += 1
                    previous_action = key

        if temp_path is not None:
            os.chmod(temp_path, stat.S_IMODE(path.stat().st_mode))
            os.replace(temp_path, path)
    finally:
        if temp_path is not None and temp_path.exists():
            temp_path.unlink()

    return line_count, duplicate_count


def collect_files(paths):
    files = []
    for path in paths:
        if path.is_dir():
            files.extend(sorted(path.glob("*.jsonl")))
        elif path.is_file() and path.suffix.lower() == ".jsonl":
            files.append(path)
        else:
            print(f"Skipping: {path}")
    return list(dict.fromkeys(files))


def main():
    parser = argparse.ArgumentParser(
        description="Remove consecutive repeated actions from JSONL history files."
    )
    parser.add_argument(
        "paths",
        nargs="*",
        type=Path,
        help="JSONL files or directories (default: dumps/*.jsonl)",
    )
    parser.add_argument(
        "--apply",
        action="store_true",
        help="rewrite files; without this option, only report duplicate counts",
    )
    args = parser.parse_args()
    paths = args.paths or [ROOT / "dumps"]
    files = collect_files(paths)

    if not files:
        print("No JSONL files found.")
        return 1

    total_duplicates = 0
    for path in files:
        lines, duplicates = clean_file(path, args.apply)
        total_duplicates += duplicates
        action = "cleaned" if args.apply else "would remove"
        print(f"{path}: {duplicates} duplicates {action} ({lines} lines)")

    if not args.apply:
        print("Preview only. Run again with --apply to rewrite files.")
    print(f"Total duplicate actions: {total_duplicates}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
