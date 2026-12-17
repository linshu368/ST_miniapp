#!/usr/bin/env python3
"""Require an explicit confirmation on whether to update AI玩法助手 docs before task execution."""

from __future__ import annotations

import argparse
import json
from pathlib import Path, PurePosixPath
import re
import subprocess
import sys

PLAN_FILES = {"task.json", "prd.md", "design.md", "implement.md", "task.md"}
PLACEHOLDER = re.compile(r"^(?:tbd|todo|pending|待定|待补充)(?:$|\s|[:：])", re.I)


class PlayerAssistantDocsGateError(ValueError):
    """The player_assistant_docs declaration is missing, unfinished, or malformed."""


def _text(value: object, field: str) -> str:
    if not isinstance(value, str) or not value.strip() or PLACEHOLDER.match(value.strip()):
        raise PlayerAssistantDocsGateError(
            f"player_assistant_docs.{field} 必须填写具体内容，不能留占位"
        )
    return value.strip()


def _required_items(data: dict, field: str) -> list[str]:
    value = data.get(field)
    if not isinstance(value, list) or not value:
        raise PlayerAssistantDocsGateError(
            f"player_assistant_docs.{field} 必须为非空数组"
        )
    normalized: list[str] = []
    for item in value:
        normalized.append(_text(item, field))
    if len(normalized) != len(set(normalized)):
        raise PlayerAssistantDocsGateError(
            f"player_assistant_docs.{field} 不能包含重复项"
        )
    return normalized


def validate_player_assistant_docs(
    task_data: dict, *, require_present: bool = False
) -> dict | None:
    """Validate task.json.meta.player_assistant_docs.

    Tasks created before this gate do not contain ``meta.player_assistant_docs`` and remain
    startable unless ``require_present=True``. Newly created tasks always seed
    ``mode: "pending"`` so they cannot start until the user confirms whether
    AI玩法助手 (packages/backend/src/features/player-assistant/manual/) needs updates.
    """
    meta = task_data.get("meta")
    if not require_present and (not isinstance(meta, dict) or "player_assistant_docs" not in meta):
        return None
    gate = meta.get("player_assistant_docs") if isinstance(meta, dict) else None
    if (
        not isinstance(gate, dict)
        or type(gate.get("schema_version")) is not int
        or gate["schema_version"] != 1
    ):
        raise PlayerAssistantDocsGateError(
            "缺少有效 meta.player_assistant_docs(schema_version=1)"
        )

    mode = gate.get("mode")
    if mode not in ("required", "not_applicable"):
        raise PlayerAssistantDocsGateError(
            "player_assistant_docs 仍为 pending 或 mode 非法；开工前必须先与用户确认是否需要补充相关功能说明到 AI玩法助手"
        )

    if gate.get("confirmed_with_user") is not True:
        raise PlayerAssistantDocsGateError(
            "player_assistant_docs.confirmed_with_user 必须为 true（必须先向用户确认是否需要补充功能说明到 AI玩法助手）"
        )

    if mode == "not_applicable":
        _text(gate.get("reason"), "reason")
        return gate

    _required_items(gate, "target_docs")
    _text(gate.get("update_summary"), "update_summary")
    if "notes" in gate and gate["notes"] is not None:
        _text(gate["notes"], "notes")
    return gate


def changed_plans(paths: list[str]) -> list[str]:
    """Only touched active planning artifacts; historical archives are not retroactively gated."""
    result = set()
    for raw in paths:
        path = PurePosixPath(raw)
        if (
            len(path.parts) == 4
            and path.parts[:2] == (".trellis", "tasks")
            and path.parts[2] != "archive"
            and path.name in PLAN_FILES
        ):
            result.add(str(path.parent / "task.json"))
    return sorted(result)


def check_file(path: Path) -> None:
    data = json.loads(path.read_text(encoding="utf-8-sig"))
    if not isinstance(data, dict):
        raise PlayerAssistantDocsGateError("task.json 必须为对象")
    validate_player_assistant_docs(data, require_present=True)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    choice = parser.add_mutually_exclusive_group(required=True)
    choice.add_argument("--task", help="Task directory or task.json path")
    choice.add_argument("--base", help="Compare active planning changes against a Git commit")
    args = parser.parse_args(argv)
    root = Path(__file__).resolve().parents[2]
    try:
        if args.task:
            target = Path(args.task)
            target = target if target.is_absolute() else root / target
            files = [target / "task.json" if target.is_dir() else target]
        else:
            base = subprocess.check_output(
                ["git", "rev-parse", "--verify", "--end-of-options", args.base + "^{commit}"],
                cwd=root,
                text=True,
            ).strip()
            raw = subprocess.check_output(
                [
                    "git",
                    "diff",
                    "--no-renames",
                    "--name-only",
                    "--diff-filter=AM",
                    "-z",
                    base,
                    "HEAD",
                    "--",
                    ".trellis/tasks",
                ],
                cwd=root,
            ).decode("utf-8")
            files = [root / name for name in changed_plans(raw.split("\0"))]
        errors = []
        for path in files:
            try:
                check_file(path)
            except (OSError, ValueError) as exc:
                errors.append(f"{path}: {exc}")
        if errors:
            raise PlayerAssistantDocsGateError("\n".join(errors))
        print(f"OK: player assistant docs planning gate ({len(files)} task(s))")
        return 0
    except (OSError, ValueError, subprocess.CalledProcessError) as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
