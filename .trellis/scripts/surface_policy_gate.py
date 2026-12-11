#!/usr/bin/env python3
"""Require an explicit per-surface client policy declaration before task execution."""

from __future__ import annotations

import argparse
import json
from pathlib import Path, PurePosixPath
import re
import subprocess
import sys

# Keep aligned with CLIENT_SURFACES in packages/shared/src/api/client-policy.ts.
ACTIVE_SURFACES = ("telegram", "web", "android")
PLAN_FILES = {"task.json", "prd.md", "design.md", "implement.md", "task.md"}
ALLOWED_SCOPES = {"shared_all", "per_surface_diff", "single_surface"}
ALLOWED_SURFACE_DECISIONS = {"enabled", "hidden", "disabled", "redirect", "placeholder"}
PLACEHOLDER = re.compile(r"^(?:tbd|todo|pending|待定|待补充)(?:$|\s|[:：])", re.I)


class SurfacePolicyGateError(ValueError):
    """The surface policy declaration is missing, unfinished, or malformed."""


def _text(value: object, field: str) -> str:
    if not isinstance(value, str) or not value.strip() or PLACEHOLDER.match(value.strip()):
        raise SurfacePolicyGateError(f"surface_policy.{field} 必须填写具体内容，不能留占位")
    return value.strip()


def _optional_items(data: dict, field: str) -> list[str]:
    value = data.get(field)
    if value is None:
        return []
    if not isinstance(value, list):
        raise SurfacePolicyGateError(f"surface_policy.{field} 必须为数组")
    for item in value:
        _text(item, field)
    if len(value) != len(set(value)):
        raise SurfacePolicyGateError(f"surface_policy.{field} 不能包含重复项")
    return value


def validate_surface_policy(task_data: dict, *, require_present: bool = False) -> dict | None:
    """Validate task.json.meta.surface_policy.

    Tasks created before this gate do not contain ``meta.surface_policy`` and remain
    startable unless ``require_present=True``. Newly created tasks always seed
    ``mode: "pending"`` so they cannot start until the user confirms surface scope.
    """
    meta = task_data.get("meta")
    if not require_present and (not isinstance(meta, dict) or "surface_policy" not in meta):
        return None
    gate = meta.get("surface_policy") if isinstance(meta, dict) else None
    if not isinstance(gate, dict) or type(gate.get("schema_version")) is not int or gate["schema_version"] != 1:
        raise SurfacePolicyGateError("缺少有效 meta.surface_policy(schema_version=1)")

    mode = gate.get("mode")
    if mode == "not_applicable":
        _text(gate.get("reason"), "reason")
        return gate
    if mode != "required":
        raise SurfacePolicyGateError(
            "surface_policy 仍为 pending 或 mode 非法；必须先与用户确认功能是各端共有还是单端独立"
        )

    scope = gate.get("scope")
    if scope not in ALLOWED_SCOPES:
        raise SurfacePolicyGateError(
            f"surface_policy.scope 必须是 {sorted(ALLOWED_SCOPES)} 之一"
        )

    surfaces = gate.get("surfaces")
    if not isinstance(surfaces, dict):
        raise SurfacePolicyGateError("surface_policy.surfaces 必须为对象")
    missing = [s for s in ACTIVE_SURFACES if s not in surfaces]
    if missing:
        raise SurfacePolicyGateError(f"surface_policy.surfaces 缺少活跃端声明: {', '.join(missing)}")
    for surface_name, decision in surfaces.items():
        if not isinstance(surface_name, str) or not surface_name.strip():
            raise SurfacePolicyGateError("surface_policy.surfaces 包含非法端名")
        if decision not in ALLOWED_SURFACE_DECISIONS:
            raise SurfacePolicyGateError(
                f"surface_policy.surfaces.{surface_name} 必须是 {sorted(ALLOWED_SURFACE_DECISIONS)} 之一"
            )

    if scope == "single_surface":
        active_decisions = [surfaces[s] for s in ACTIVE_SURFACES]
        if "enabled" not in active_decisions or all(d == "enabled" for d in active_decisions):
            raise SurfacePolicyGateError(
                "surface_policy.scope 为 single_surface 时，活跃端中必须既有 enabled 也有非 enabled 端"
            )

    if gate.get("confirmed_with_user") is not True:
        raise SurfacePolicyGateError(
            "surface_policy.confirmed_with_user 必须为 true（必须先向用户确认各端归属策略）"
        )

    _text(gate.get("identity_constraints"), "identity_constraints")
    _text(gate.get("notes"), "notes")

    tabs = _optional_items(gate, "affected_tabs")
    routes = _optional_items(gate, "affected_routes")
    features = _optional_items(gate, "affected_features")
    if scope != "shared_all" and not (tabs or routes or features):
        raise SurfacePolicyGateError(
            "存在跨端差异（per_surface_diff / single_surface）时，affected_tabs / affected_routes / affected_features 至少填一项"
        )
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
        raise SurfacePolicyGateError("task.json 必须为对象")
    validate_surface_policy(data, require_present=True)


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
            raise SurfacePolicyGateError("\n".join(errors))
        print(f"OK: surface policy planning gate ({len(files)} task(s))")
        return 0
    except (OSError, ValueError, subprocess.CalledProcessError) as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
