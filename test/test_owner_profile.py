"""Run in disposable homes with no machine settings or provider process."""

import importlib.util
import io
import json
import tempfile
import unittest
from argparse import Namespace
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

source = Path(__file__).resolve().parents[1] / "bin/siso-owner-profile.py"
spec = importlib.util.spec_from_file_location("installation", source)
installer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(installer)


class Profile(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.home = Path(self.tmp.name).resolve()
        self.profile = self.home / ".codex/AGENTS.md"
        self.profile.parent.mkdir()
        self.original = b"# User rules\r\nKeep my work intact."
        self.profile.write_bytes(self.original)
        self.profile.chmod(0o640)
        self.other = self.home / ".claude/CLAUDE.md"
        self.link = self.home / ".claude/skills/owner-continuation"
        self.link.parent.mkdir(parents=True)
        self.other.write_bytes(b"")
        self.guide = self.home / installer.BUNDLE
        self.receipt = self.home / installer.RECEIPT

    def operate(self, mode="apply", *, select=False, adopt=False):
        args = Namespace(
            home=self.home,
            adopt_matching=adopt,
            profile=[".codex/AGENTS.md", ".claude/CLAUDE.md"] if select else [],
            catalog=[".claude/skills"] if select else [],
            apply=mode == "apply",
            remove=mode == "remove",
        )
        with redirect_stdout(io.StringIO()):
            return installer.run(args)

    def test_check_apply_repeat_and_remove_preserve_edits(self):
        self.assertEqual(self.operate("check", select=True), 1)
        self.assertFalse(self.guide.exists())
        self.assertEqual(self.operate(select=True), 0)
        self.assertTrue(self.link.is_symlink())
        self.assertEqual(self.link.resolve(), self.guide)
        self.assertEqual(self.profile.stat().st_mode & 0o777, 0o640)
        self.assertEqual(self.profile.read_bytes().count(installer.BEGIN), 1)
        self.assertNotIn("Keep my work intact", self.receipt.read_text())
        after = self.profile.stat().st_mtime_ns
        self.assertEqual(self.operate("check"), 0)
        self.operate(select=True)
        self.assertEqual(self.profile.stat().st_mtime_ns, after)
        with self.profile.open("ab") as f:
            f.write(b"\nAn unrelated edit")
        self.operate("remove")
        self.assertEqual(
            self.profile.read_bytes(), self.original + b"\nAn unrelated edit"
        )
        self.assertFalse(self.link.is_symlink())
        self.assertFalse(self.receipt.exists())
        self.assertFalse((self.guide / "SKILL.md").exists())
        self.assertEqual(self.operate("remove"), 0)

    def test_conflict_before_writing(self):
        self.other.write_bytes(installer.BEGIN)
        with self.assertRaises(installer.Conflict):
            self.operate(select=True)
        self.assertEqual(self.profile.read_bytes(), self.original)
        self.assertFalse(self.guide.exists())

    def test_unowned_guide_stays_unowned(self):
        self.guide.mkdir(parents=True)
        path = self.guide / "SKILL.md"
        path.write_bytes((installer.SOURCE / "SKILL.md").read_bytes())
        self.operate(select=True)
        self.assertNotIn("SKILL.md", json.loads(self.receipt.read_bytes())["files"])
        self.operate("remove")
        self.assertTrue(path.exists())

    def test_adoption_accepts_only_exact_matches(self):
        self.guide.mkdir(parents=True)
        path = self.guide / "SKILL.md"
        path.write_text("unrelated")
        with self.assertRaises(installer.Conflict):
            self.operate(select=True, adopt=True)
        self.assertEqual(path.read_text(), "unrelated")
        path.write_bytes((installer.SOURCE / "SKILL.md").read_bytes())
        self.operate(select=True, adopt=True)
        self.assertIn("SKILL.md", json.loads(self.receipt.read_bytes())["files"])

    def test_update_rechecks_only_owned_bytes(self):
        self.operate(select=True)
        import shutil

        copy = self.home / "next"
        shutil.copytree(installer.SOURCE, copy)
        (copy / "EVIDENCE.md").write_bytes(b"new release")
        with patch.object(installer, "SOURCE", copy):
            self.assertEqual(self.operate("check"), 1)
            self.operate()
            self.assertEqual(self.operate("check"), 0)
        self.assertEqual((self.guide / "EVIDENCE.md").read_bytes(), b"new release")

    def test_stale_link_is_never_replaced(self):
        self.link.symlink_to(self.home / "absent")
        with self.assertRaises(installer.Conflict):
            self.operate(select=True)
        self.assertTrue(self.link.is_symlink())
        self.assertFalse(self.receipt.exists())

    def test_linked_parent_is_rejected(self):
        (self.home / ".agents").symlink_to(self.home / ".claude")
        with self.assertRaises(installer.Conflict):
            self.operate(select=True)
        self.assertFalse(self.link.exists())

    def test_modified_owned_files_are_preserved(self):
        self.operate(select=True)
        p = self.guide / "SKILL.md"
        p.write_text("my changes")
        for mode in ("check", "apply", "remove"):
            with self.assertRaises(installer.Conflict):
                self.operate(mode)
        self.assertEqual(p.read_text(), "my changes")
        self.assertTrue(self.receipt.is_file())

    def test_edited_block_refuses_upgrade(self):
        self.operate(select=True)
        self.profile.write_bytes(
            self.profile.read_bytes().replace(b"authorized", b"edited")
        )
        with self.assertRaises(installer.Conflict):
            self.operate()
        self.assertIn(b"edited", self.profile.read_bytes())

    def test_restore_on_failed_write(self):
        write = installer.write

        def fail(path, *args):
            if path == self.receipt:
                raise OSError("simulated disk error")
            write(path, *args)

        with patch.object(installer, "write", fail), self.assertRaises(OSError):
            self.operate(select=True)
        self.assertFalse(self.link.is_symlink())
        self.assertEqual(self.profile.read_bytes(), self.original)
        self.assertEqual(self.other.read_bytes(), b"")
        self.assertFalse((self.guide / "SKILL.md").exists())

    def test_catalog_detects_drift(self):
        self.operate(select=True)
        self.link.unlink()
        self.assertEqual(self.operate("check"), 1)
        self.operate()
        self.assertEqual(self.operate("check"), 0)

    def test_missing_profile_does_not_strand_other_profiles(self):
        self.operate(select=True)
        self.other.unlink()
        self.assertEqual(self.operate("check"), 1)
        self.assertEqual(self.operate(), 0)
        self.assertEqual(self.operate("check"), 0)
        self.assertFalse(self.other.exists())
        self.assertEqual(
            json.loads(self.receipt.read_text())["profiles"], [".codex/AGENTS.md"]
        )
        self.operate("remove")
        self.assertEqual(self.profile.read_bytes(), self.original)

    def test_explicit_missing_still_fails(self):
        self.operate(select=True)
        self.other.unlink()
        with self.assertRaises(installer.Conflict):
            self.operate(select=True)

    def test_dropped_release_file_retires_only_matching_bytes(self):
        self.operate(select=True)
        dropped = self.guide / "agents/openai.yaml"
        current = tuple(
            name for name in installer.FILES if name != "agents/openai.yaml"
        )
        with patch.object(installer, "FILES", current):
            self.operate()
            self.assertFalse(dropped.exists())
            self.assertEqual(self.operate("check"), 0)
        self.operate()
        self.assertTrue(dropped.is_file())
        dropped.write_text("preserved")
        with (
            patch.object(installer, "FILES", current),
            self.assertRaises(installer.Conflict),
        ):
            self.operate()
        self.assertEqual(dropped.read_text(), "preserved")

    def test_outer_spacing_is_not_managed_content(self):
        self.operate(select=True)
        self.profile.write_bytes(
            self.profile.read_bytes().replace(
                b"\n\n" + installer.BEGIN, b"\n" + installer.BEGIN
            )
        )
        self.operate()
        self.assertEqual(self.operate("check"), 0)
        self.operate("remove")
        self.assertEqual(self.profile.read_bytes().rstrip(), self.original)

    def test_empty_catalog_from_retired_provider(self):
        self.operate(select=True)
        self.link.unlink()
        self.link.parent.rmdir()
        self.other.unlink()
        self.operate()
        self.assertFalse(self.link.parent.exists())
        self.assertEqual(self.operate("check"), 0)
        self.operate("remove")

    def test_migrate_original_receipt_after_whitespace_cleanup(self):
        self.operate(select=True)
        previous = installer.BEGIN + b"\nPrevious release\n" + installer.END
        for p in (self.profile, self.other):
            p.write_bytes(
                p.read_bytes()
                .replace(installer.BLOCK, previous)
                .replace(b"\n\n" + installer.BEGIN, b"\n" + installer.BEGIN)
            )
        record = json.loads(self.receipt.read_text())
        record["block"] = installer.sha(b"\n\n" + previous + b"\n")
        self.receipt.write_text(json.dumps(record))
        self.operate()
        self.assertEqual(self.profile.read_bytes().count(installer.BLOCK), 1)
        self.assertEqual(self.operate("check"), 0)

    def test_retirement_never_treats_unknown_file_as_owned(self):
        self.operate(select=True)
        rogue = self.guide / "other.md"
        rogue.write_text("unrelated")
        record = json.loads(self.receipt.read_text())
        record["files"]["other.md"] = installer.sha(rogue.read_bytes())
        self.receipt.write_text(json.dumps(record))
        with self.assertRaises(installer.Conflict):
            self.operate("remove")
        self.assertTrue(rogue.is_file())


if __name__ == "__main__":
    unittest.main()
