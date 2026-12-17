"""Surface policy planning gate regressions use temporary tasks; never mutate the active project task."""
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
import surface_policy_gate as gate
import task
from common import task_store


def valid_logging_plan():
    return {
        "schema_version": 1,
        "mode": "not_applicable",
        "reason": "Surface policy gate test fixture",
    }


def valid_surface_plan(**overrides):
    plan = {
        "schema_version": 1,
        "mode": "required",
        "scope": "per_surface_diff",
        "surfaces": {"telegram": "enabled", "web": "hidden", "android": "hidden"},
        "confirmed_with_user": True,
        "affected_tabs": [],
        "affected_routes": ["profile_invite"],
        "affected_features": ["profile.invite"],
        "identity_constraints": "仅 Telegram 身份可用，Web 与 Android 邮箱用户隐藏入口",
        "notes": "已与用户确认端归属策略",
    }
    plan.update(overrides)
    return plan


def task_data(surface_policy):
    meta = {
        "module_impact": {"schema_version": 1, "mode": "no_module_change", "reason": "Tool fixture"},
        "mobile_performance": {"schema_version": 1, "mode": "not_applicable", "reason": "Tool fixture"},
        "logging_integration": valid_logging_plan(),
    }
    if surface_policy is not None:
        meta["surface_policy"] = surface_policy
    return {"status": "planning", "meta": meta}


class SurfacePolicyGateTests(unittest.TestCase):
    def test_required_shared_and_not_applicable_pass(self):
        gate.validate_surface_policy(task_data(valid_surface_plan()), require_present=True)
        gate.validate_surface_policy(
            task_data(
                valid_surface_plan(
                    scope="shared_all",
                    surfaces={"telegram": "enabled", "web": "enabled", "android": "enabled"},
                    affected_tabs=[],
                    affected_routes=[],
                    affected_features=[],
                )
            ),
            require_present=True,
        )
        gate.validate_surface_policy(
            task_data(
                {
                    "schema_version": 1,
                    "mode": "not_applicable",
                    "reason": "仅修改后端批处理脚本，不涉及任何客户端页面或入口",
                }
            ),
            require_present=True,
        )

    def test_missing_pending_unconfirmed_and_malformed_fail(self):
        cases = [
            None,
            {},
            {"schema_version": 1, "mode": "pending"},
            {"schema_version": 1, "mode": "not_applicable", "reason": "TBD"},
            valid_surface_plan(schema_version=True),
            valid_surface_plan(scope="unknown_scope"),
            valid_surface_plan(surfaces={"telegram": "enabled", "web": "enabled"}),
            valid_surface_plan(surfaces={"telegram": "enabled", "web": "invalid", "android": "hidden"}),
            valid_surface_plan(
                scope="single_surface",
                surfaces={"telegram": "enabled", "web": "enabled", "android": "enabled"},
            ),
            valid_surface_plan(confirmed_with_user=False),
            valid_surface_plan(identity_constraints="待定"),
            valid_surface_plan(notes="TODO: later"),
            valid_surface_plan(
                scope="per_surface_diff",
                affected_tabs=[],
                affected_routes=[],
                affected_features=[],
            ),
            valid_surface_plan(affected_features=["profile.invite", "profile.invite"]),
        ]
        for value in cases:
            with self.subTest(value=value), self.assertRaises(gate.SurfacePolicyGateError):
                gate.validate_surface_policy(task_data(value), require_present=True)

    def test_legacy_task_without_surface_policy_is_tolerated_when_not_strict(self):
        self.assertIsNone(gate.validate_surface_policy(task_data(None), require_present=False))

    def test_start_rejects_pending_surface_policy_before_writing_state(self):
        for context in (None, "test-session"):
            with self.subTest(context=context), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                directory = root / ".trellis/tasks/fixture"
                directory.mkdir(parents=True)
                path = directory / "task.json"
                original = json.dumps(task_data({"schema_version": 1, "mode": "pending"}))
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

    def test_valid_surface_policy_starts_in_degraded_mode(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            directory = root / ".trellis/tasks/fixture"
            directory.mkdir(parents=True)
            path = directory / "task.json"
            path.write_text(json.dumps(task_data(valid_surface_plan())), encoding="utf-8")
            with (
                patch.object(task, "get_repo_root", return_value=root),
                patch.object(task, "resolve_context_key", return_value=None),
                patch.object(task, "run_task_hooks"),
                redirect_stdout(io.StringIO()),
            ):
                self.assertEqual(task.cmd_start(argparse.Namespace(dir=str(directory))), 0)
            self.assertEqual(json.loads(path.read_text(encoding="utf-8"))["status"], "in_progress")

    def test_create_seeds_pending_surface_policy_and_prd_note(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            args = argparse.Namespace(
                title="Surface fixture",
                slug="surface-fixture",
                assignee="tester",
                priority="P2",
                meta=None,
                package=None,
                no_start=True,
                description="Surface policy gate test",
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
                value["meta"]["surface_policy"],
                {"schema_version": 1, "mode": "pending"},
            )
            self.assertIn("surface_policy", (path.parent / "prd.md").read_text(encoding="utf-8"))
            with self.assertRaises(gate.SurfacePolicyGateError):
                gate.validate_surface_policy(value)

    def test_cli_fails_closed_for_missing_json_and_invalid_base(self):
        with tempfile.TemporaryDirectory() as tmp, redirect_stderr(io.StringIO()):
            self.assertEqual(gate.main(["--task", str(Path(tmp) / "missing.json")]), 1)
            with patch.object(gate.subprocess, "check_output", side_effect=OSError("missing base")):
                self.assertEqual(gate.main(["--base", "missing"]), 1)


if __name__ == "__main__":
    unittest.main()
