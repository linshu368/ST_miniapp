#!/usr/bin/env python3
"""归档长期无改动的 Trellis 任务（默认 14 天）。

任务完成后往往没人及时归档，活跃目录越堆越多，AI 搜索时会大量命中过时的设计稿。
这里把它们标记 completed 并移入 archive/YYYY-MM/，改动只落在 .trellis/tasks/ 下。

- 只看 Git 中该任务目录最后一次提交的日期；从未提交过的任务目录不处理。
- 状态为 paused 的任务、还有活跃子任务的父任务不处理。
- 每天的自动归档（.github/workflows/trellis-archive.yml）也用这个脚本。

用法：
  python3 .trellis/scripts/archive_stale.py            # 只列出将被归档的任务
  python3 .trellis/scripts/archive_stale.py --apply    # 执行归档（不会自动提交）
  python3 .trellis/scripts/archive_stale.py --days 30 --apply
"""

from __future__ import annotations

import argparse
import json
import shutil
import subprocess
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
TASKS = ROOT / ".trellis" / "tasks"


def last_commit_date(task_dir: Path) -> date | None:
    out = subprocess.run(
        ["git", "log", "-1", "--format=%cs", "--", str(task_dir.relative_to(ROOT))],
        cwd=ROOT, capture_output=True, text=True, check=True,
    ).stdout.strip()
    return date.fromisoformat(out) if out else None


def read_task(task_dir: Path) -> dict:
    path = task_dir / "task.json"
    return json.loads(path.read_text(encoding="utf-8")) if path.is_file() else {}


def move_to_archive(task_dir: Path, note: str) -> None:
    data = read_task(task_dir)
    if data:
        today = date.today().isoformat()
        note = f"{today} {note}"
        data["status"] = "completed"
        data["completedAt"] = today
        data["notes"] = f"{data['notes']}\n{note}".strip() if data.get("notes") else note
        (task_dir / "task.json").write_text(
            json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
    month_dir = TASKS / "archive" / date.today().strftime("%Y-%m")
    month_dir.mkdir(parents=True, exist_ok=True)
    shutil.move(str(task_dir), str(month_dir / task_dir.name))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--days", type=int, default=14, help="最后一次提交距今超过多少天才归档（默认 14）")
    parser.add_argument("--apply", action="store_true", help="执行归档；不带时只列出")
    args = parser.parse_args()
    cutoff = date.today() - timedelta(days=args.days)

    active = sorted(p for p in TASKS.iterdir() if p.is_dir() and p.name != "archive")
    active_names = {p.name for p in active}
    candidates = []
    for task_dir in active:
        if read_task(task_dir).get("status") == "paused":
            continue
        last = last_commit_date(task_dir)
        if last is None or last >= cutoff:
            continue
        open_children = [c for c in read_task(task_dir).get("children", []) if c in active_names]
        if open_children:
            print(f"skip {task_dir.name}: 仍有活跃子任务 {', '.join(open_children)}")
            continue
        candidates.append((task_dir, last))

    if not candidates:
        print(f"没有超过 {args.days} 天未改动的任务")
        return 0
    for task_dir, last in candidates:
        if not args.apply:
            print(f"would archive {task_dir.name}（最后改动 {last}）")
            continue
        move_to_archive(task_dir, f"archive_stale：最后一次提交 {last}，超过 {args.days} 天自动归档")
        print(f"archived {task_dir.name}（最后改动 {last}）")
    if args.apply:
        print("已在工作区完成归档，请检查 git diff 后再提交。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
