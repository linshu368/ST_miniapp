"""AI玩法助手 docs planning gate regressions use temporary tasks; never mutate the active project task."""
import argparse
from contextlib import redirect_stderr, redirect_stdout
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / ".trellis/scripts"))
import player_assistant_docs_gate as gate
import task
from common import task_store


def valid_required_plan(**overrides):
    plan = {
        "schema_version": 1,
        "mode": "required",
        "confirmed_with_user": True,
        "target_docs": [
            "packages/backend/src/features/player-assistant/manual/03-stardust-vip-and-free/vip-benefits.md",
            "packages/backend/src/features/player-assistant/manual/05-faq-and-support/index.md",
        ],
        "update_summary": "补充 VIP 月卡在 Telegram 端支付前的 VPN 网络提示说明与排障路径",
        "notes": "已与用户确认本次随功能同步更新玩家游玩手册与 manifest.json 的 updated_at",
    }
    plan.update(overrides)
    return plan


def valid_not_applicable_plan(**overrides):
    plan = {
        "schema_version": 1,
        "mode": "not_applicable",
        "confirmed_with_user": True,
        "reason": "已与用户确认仅涉及后端日志脚本调整，不影响玩家可见玩法与操作路径",
    }
    plan.update(overrides)
    return plan


def task_data(player_assistant_docs):
    meta = {
        "module_impact": {"schema_version": 1, "mode": "no_module_change", "reason": "Tool fixture"},
        "mobile_performance": {"schema_version": 1, "mode": "not_applicable", "reason": "Tool fixture"},
        "logging_integration": {"schema_version": 1, "mode": "not_applicable", "reason": "Tool fixture"},
        "surface_policy": {"schema_version": 1, "mode": "not_applicable", "reason": "Tool fixture"},
    }
    if player_assistant_docs is not None:
        meta["player_assistant_docs"] = player_assistant_docs
    return {"status": "planning", "meta": meta}


class PlayerAssistantDocsGateTests(unittest.TestCase):
    def test_required_and_not_applicable_pass(self):
        gate.validate_player_assistant_docs(task_data(valid_required_plan()), require_present=True)
        required_without_notes = valid_required_plan()
        del required_without_notes["notes"]
        gate.validate_player_assistant_docs(task_data(required_without_notes), require_present=True)
        gate.validate_player_assistant_docs(
            task_data(valid_not_applicable_plan()), require_present=True
        )

    def test_missing_pending_unconfirmed_and_malformed_fail(self):
        cases = [
            None,
            {},
            {"schema_version": 1, "mode": "pending"},
            {"schema_version": 1, "mode": "unknown", "confirmed_with_user": True},
            valid_required_plan(schema_version=True),
            valid_required_plan(confirmed_with_user=False),
            valid_required_plan(target_docs=[]),
            valid_required_plan(target_docs=["TBD"]),
            valid_required_plan(target_docs=["05-faq-and-support/index.md", "05-faq-and-support/index.md"]),
            valid_required_plan(update_summary="待定"),
            valid_required_plan(notes="TODO: later"),
            valid_not_applicable_plan(confirmed_with_user=False),
            valid_not_applicable_plan(reason="TBD"),
        ]
        for value in cases:
            with self.subTest(value=value), self.assertRaises(gate.PlayerAssistantDocsGateError):
                gate.validate_player_assistant_docs(task_data(value), require_present=True)

    def test_legacy_task_without_field_is_tolerated_when_not_strict(self):
        self.assertIsNone(
            gate.validate_player_assistant_docs(task_data(None), require_present=False)
        )

    def test_start_rejects_pending_or_unconfirmed_before_writing_state(self):
        bad_values = (
            {"schema_version": 1, "mode": "pending"},
            valid_not_applicable_plan(confirmed_with_user=False),
            valid_required_plan(confirmed_with_user=False),
        )
        for context in (None, "test-session"):
            for bad in bad_values:
                with self.subTest(context=context, bad=bad), tempfile.TemporaryDirectory() as tmp:
                    root = Path(tmp)
                    directory = root / ".trellis/tasks/fixture"
                    directory.mkdir(parents=True)
                    path = directory / "task.json"
                    original = json.dumps(task_data(bad))
                    path.write_text(original, encoding="utf-8")
                    with (
                        patch.object(task, "get_repo_root", return_value=root),
                        patch.object(task, "resolve_context_key", return_value=context),
                        patch.object(task, "set_active_task") as active,
                        patch.object(task, "run_task_hooks") as hooks,
                        redirect_stdout(io.StringIO()),
                    ):
                        self.assertEqual(task.cmd_start(argparse.Namespace(dir=str(directory))), 1)
                    active.assert_not_called()
                    hooks.assert_not_called()
                    self.assertEqual(path.read_text(encoding="utf-8"), original)

    def test_valid_plan_starts_in_degraded_mode(self):
        for plan in (valid_required_plan(), valid_not_applicable_plan()):
            with self.subTest(mode=plan["mode"]), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                directory = root / ".trellis/tasks/fixture"
                directory.mkdir(parents=True)
                path = directory / "task.json"
                path.write_text(json.dumps(task_data(plan)), encoding="utf-8")
                with (
                    patch.object(task, "get_repo_root", return_value=root),
                    patch.object(task, "resolve_context_key", return_value=None),
                    patch.object(task, "run_task_hooks"),
                    redirect_stdout(io.StringIO()),
                ):
                    self.assertEqual(task.cmd_start(argparse.Namespace(dir=str(directory))), 0)
                self.assertEqual(
                    json.loads(path.read_text(encoding="utf-8"))["status"], "in_progress"
                )

    def test_create_seeds_pending_declaration_and_prd_note(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            args = argparse.Namespace(
                title="Player assistant docs fixture",
                slug="player-assistant-docs-fixture",
                assignee="tester",
                priority="P2",
                meta=None,
                package=None,
                no_start=True,
                description="AI玩法助手 gate test",
                parent=None,
            )
            with (
                patch.object(task_store, "get_repo_root", return_value=root),
                patch.object(task_store, "get_developer", return_value="tester"),
                patch.object(task_store, "run_task_hooks"),
                redirect_stdout(io.StringIO()),
                redirect_stderr(io.StringIO()),
            ):
                self.assertEqual(task_store.cmd_create(args), 0)
            path = next((root / ".trellis/tasks").glob("*/task.json"))
            value = json.loads(path.read_text(encoding="utf-8"))
            self.assertEqual(
                value["meta"]["player_assistant_docs"],
                {"schema_version": 1, "mode": "pending"},
            )
            self.assertIn(
                "player_assistant_docs", (path.parent / "prd.md").read_text(encoding="utf-8")
            )
            with self.assertRaises(gate.PlayerAssistantDocsGateError):
                gate.validate_player_assistant_docs(value)

    def test_ci_selects_only_changed_active_planning_artifacts(self):
        self.assertEqual(
            gate.changed_plans(
                [
                    ".trellis/tasks/new/prd.md",
                    ".trellis/tasks/new/design.md",
                    ".trellis/tasks/old/implement.md",
                    ".trellis/tasks/old/task.json",
                    ".trellis/tasks/old/verification.md",
                    ".trellis/tasks/archive/2026-12/old/task.json",
                    "packages/backend/src/app.ts",
                    "",
                ]
            ),
            [".trellis/tasks/new/task.json", ".trellis/tasks/old/task.json"],
        )

    def test_cli_fails_closed_for_missing_json_and_invalid_base(self):
        with tempfile.TemporaryDirectory() as tmp, redirect_stderr(io.StringIO()):
            self.assertEqual(gate.main(["--task", str(Path(tmp) / "missing.json")]), 1)
            with patch.object(gate.subprocess, "check_output", side_effect=OSError("missing base")):
                self.assertEqual(gate.main(["--base", "missing"]), 1)

    def test_ci_checks_selected_files_without_requiring_untouched_legacy_plans(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            selected = root / ".trellis/tasks/current/task.json"
            legacy = root / ".trellis/tasks/untouched/task.json"
            for path, value in (
                (selected, task_data(valid_required_plan())),
                (legacy, task_data(None)),
            ):
                path.parent.mkdir(parents=True)
                path.write_text(json.dumps(value), encoding="utf-8")
            for value, expected in (
                (task_data(valid_required_plan()), 0),
                (task_data(None), 1),
            ):
                selected.write_text(json.dumps(value), encoding="utf-8")
                with (
                    patch.object(
                        gate,
                        "__file__",
                        str(root / ".trellis/scripts/player_assistant_docs_gate.py"),
                    ),
                    patch.object(
                        gate.subprocess,
                        "check_output",
                        side_effect=["1234567", b".trellis/tasks/current/prd.md\0"],
                    ),
                    redirect_stdout(io.StringIO()),
                    redirect_stderr(io.StringIO()),
                ):
                    self.assertEqual(gate.main(["--base", "base"]), expected)


if __name__ == "__main__":
    unittest.main()
