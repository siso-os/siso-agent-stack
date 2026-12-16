"""Offline two-home rehearsal. The peer runs via a local fake SSH transport."""

import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class Sync(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name)
        self.local = self.path / "home"
        self.remote = self.path / "peer"
        self.tools = self.path / "tools"
        self.tools.mkdir()
        fake = self.tools / "ssh"
        fake.write_text(
            '#!/bin/sh\nset -eu\nshift 4\ntest "$1" = peer || exit 3\nshift\nexport HOME="$PEER"\nexec "$@"\n'
        )
        fake.chmod(0o700)
        self.env = dict(
            os.environ,
            HOME=str(self.local),
            PEER=str(self.remote),
            PATH=str(self.tools) + os.pathsep + os.environ["PATH"],
            GIT_CONFIG_NOSYSTEM="1",
            GIT_AUTHOR_NAME="test",
            GIT_COMMITTER_NAME="test",
            GIT_AUTHOR_EMAIL="test@example.invalid",
            GIT_COMMITTER_EMAIL="test@example.invalid",
        )
        for home in (self.local, self.remote):
            profile = home / ".codex/AGENTS.md"
            profile.parent.mkdir(parents=True)
            profile.write_text("local choices")
        self.repo = self.local / "Projects/siso-agent-stack"
        self.repo.mkdir(parents=True)
        for f in ("bin/siso-owner-profile.py", "bin/siso-owner-sync"):
            (self.repo / "bin").mkdir(exist_ok=True)
            shutil.copy2(ROOT / f, self.repo / f)
        shutil.copytree(ROOT / "profiles", self.repo / "profiles")
        self.git("init", "-q", "-b", "main")
        self.release()
        self.peer = self.remote / "Projects/siso-agent-stack"
        self.peer.parent.mkdir(parents=True)
        self.git("clone", "-q", "--no-local", str(self.repo), str(self.peer))
        for home, repo in [(self.local, self.repo), (self.remote, self.peer)]:
            subprocess.run(
                [
                    "python3",
                    "-B",
                    "bin/siso-owner-profile.py",
                    "--profile",
                    ".codex/AGENTS.md",
                    "--apply",
                ],
                cwd=repo,
                env=dict(self.env, HOME=str(home)),
                check=True,
                capture_output=True,
            )

    def git(self, *args):
        subprocess.run(
            ["git", *args], check=True, cwd=self.repo, env=self.env, capture_output=True
        )

    def release(self):
        self.git("add", "bin", "profiles")
        self.git("commit", "-q", "-m", "release")
        self.git("update-ref", "refs/remotes/origin/main", "HEAD")

    def sync(self, *args):
        return subprocess.run(
            ["bin/siso-owner-sync", *args],
            cwd=self.repo,
            env=self.env,
            capture_output=True,
            timeout=12,
            check=False,
        ).returncode

    def test_repeated_release_and_peer_drift(self):
        self.assertEqual(self.sync("--check", "peer"), 0)
        src = self.repo / "profiles/owner-continuation/SKILL.md"
        src.write_text("revised")
        self.assertNotEqual(self.sync("--apply", "peer"), 0)
        self.release()
        self.assertNotEqual(self.sync("--check", "peer"), 0)
        self.assertEqual(self.sync("--apply", "peer"), 0)
        self.assertEqual(self.sync("--apply", "peer"), 0)
        self.assertEqual(self.sync("--check", "peer"), 0)
        for home in [self.local, self.remote]:
            self.assertEqual(
                (home / ".agents/skills/owner-continuation/SKILL.md").read_text(),
                "revised",
            )

    def test_peer_conflict_stops_local_profile_write(self):
        rel = ".agents/skills/owner-continuation/SKILL.md"
        before = (self.local / rel).read_bytes()
        (self.remote / rel).write_text("preserve")
        (self.repo / "profiles/owner-continuation/SKILL.md").write_text("changed")
        self.release()
        self.assertNotEqual(self.sync("--apply", "peer"), 0)
        self.assertEqual((self.local / rel).read_bytes(), before)
        self.assertEqual((self.remote / rel).read_text(), "preserve")


if __name__ == "__main__":
    unittest.main()
