#!/usr/bin/env python3
"""Install the optional owner guide for explicitly selected local agent profiles."""

import argparse
import hashlib
import json
import os
import stat
import sys
import tempfile
from pathlib import Path

NAME = "owner-continuation"
ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "profiles" / NAME
BUNDLE = ".agents/skills/" + NAME
FIRST_RELEASE = (
    "SKILL.md",
    "EVIDENCE.md",
    "agents/openai.yaml",
    "scripts/check_handoff.py",
)
FILES = FIRST_RELEASE
RECEIPT = ".local/share/siso-owner-profile/managed.json"
BEGIN = b"<!-- BEGIN SISO OWNER CONTINUATION -->"
END = b"<!-- END SISO OWNER CONTINUATION -->"
# Keep the trigger stable. Decisions belong to the versioned guide.
BLOCK = (
    BEGIN
    + b"\nOn a worker return, interruption or partial blocker, follow ~/.agents/skills/owner-continuation/SKILL.md within the authorized scope.\n"
    + END
)
# Only known paths may be retired. The inventory alone cannot authorize deleting an arbitrary file.
KNOWN = frozenset(FIRST_RELEASE) | frozenset(FILES)


class Conflict(Exception):
    pass


def require(ok, reason):
    if not ok:
        raise Conflict(reason)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def target(home, rel):
    parts = Path(rel).parts
    require(
        parts
        and not Path(rel).is_absolute()
        and ".." not in parts
        and str(Path(rel)) == rel,
        "invalid relative target",
    )
    path = home / rel
    for folder in path.parents:
        if folder == home:
            break
        require(
            not folder.is_symlink() and (not folder.exists() or folder.is_dir()),
            "conflicting parent directory",
        )
    return path


def read(path):
    if path.is_symlink():
        return ("link", os.readlink(path))
    if not path.exists():
        return None
    require(path.is_file() and path.stat().st_nlink == 1, "conflicting local file")
    return path.read_bytes()


def write(path, before, after, mode):
    require(read(path) == before, "file changed during install")
    if after is None:
        path.unlink()
        return
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    if isinstance(after, tuple):
        require(before is None, "catalog link already exists")
        path.symlink_to(after[1], target_is_directory=True)
        return
    fd, temp = tempfile.mkstemp(dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as handle:
            os.fchmod(handle.fileno(), mode)
            handle.write(after)
        require(read(path) == before, "file changed during install")
        if before is None:
            os.link(temp, path)
        else:
            os.replace(temp, path)
    finally:
        Path(temp).unlink(missing_ok=True)


def edit_profile(original, old_digest, remove):
    require(type(original) is bytes, "missing or linked instruction file")
    if BEGIN not in original and END not in original:
        return original if remove else original + b"\n\n" + BLOCK + b"\n"
    require(
        original.count(BEGIN) == original.count(END) == 1,
        "duplicate or incomplete marker",
    )
    start = original.index(BEGIN)
    stop = original.index(END) + len(END)
    core = original[start:stop].replace(b"\r\n", b"\n")
    # The first release included outer padding in the digest.
    require(
        start < stop and old_digest in (sha(core), sha(b"\n\n" + core + b"\n")),
        "managed instructions changed or unowned",
    )
    before, after = original[:start], original[stop:]
    if remove:
        return before.removesuffix(b"\n\n") + after.removeprefix(b"\n")
    return before + BLOCK + after


def run(args):
    home = Path(args.home).expanduser().resolve(strict=True)
    require(home.is_dir(), "home is missing")
    receipt = target(home, RECEIPT)
    raw = read(receipt)
    require(raw is None or isinstance(raw, bytes), "linked inventory")
    old = json.loads(raw) if raw is not None else {}
    require(
        isinstance(old, dict) and (raw is None or old.get("schema") == 1),
        "invalid inventory",
    )
    require(
        not args.remove or not (args.profile or args.catalog),
        "remove uses the inventory",
    )
    require(not args.adopt_matching or args.apply, "adoption requires --apply")
    if not old and args.remove:
        print("Already absent")
        return 0
    profiles = set(old.get("profiles", [])) | set(args.profile)
    retired = 0
    catalogs = set(old.get("catalogs", [])) | set(args.catalog)
    require(profiles, "specify at least one existing instruction file with --profile")
    changes = []

    def change(path, prior, result):
        if prior != result:
            mode = (
                stat.S_IMODE(path.stat().st_mode) if isinstance(prior, bytes) else 0o600
            )
            changes.append((path, prior, result, mode))

    # Never store existing instruction text. Only the block and managed guide bytes are ours.
    owned = old.get("files", {})
    added = {}
    require(
        isinstance(owned, dict) and set(owned) <= KNOWN, "unexpected file in inventory"
    )
    for name in sorted(set(FILES) | set(owned)):
        path = target(home, BUNDLE + "/" + name)
        prior = read(path)
        require(prior is None or isinstance(prior, bytes), "linked guide file")
        if name in owned and prior is not None:
            require(sha(prior) == owned[name], "managed guide edited locally")
        if args.remove or name not in FILES:
            if name in owned:
                change(path, prior, None)
            continue
        data = read(SOURCE / name)
        require(isinstance(data, bytes) and data, "missing guide source")
        require(
            name in owned or prior is None or prior == data, "unmanaged guide conflicts"
        )
        if name in owned or prior is None or args.adopt_matching:
            added[name] = sha(data)
        change(path, prior, data)

    for rel in sorted(profiles):
        path = target(home, rel)
        require(
            path.name in ("AGENTS.md", "CLAUDE.md", "GEMINI.md"),
            "unknown instruction filename",
        )
        prior = read(path)
        if prior is None and rel not in args.profile:
            profiles.remove(rel)
            retired += 1
            continue
        digest = old.get("block") if rel in old.get("profiles", []) else None
        change(path, prior, edit_profile(prior, digest, args.remove))

    link = ("link", str(home / BUNDLE))
    for rel in sorted(catalogs):
        path = target(home, rel + "/" + NAME)
        require(
            path.parent.name == "skills" and path != home / BUNDLE, "unexpected catalog"
        )
        if not path.parent.is_dir() and rel not in args.catalog:
            catalogs.remove(rel)
            retired += 1
            continue
        require(path.parent.is_dir(), "catalog directory missing")
        prior = read(path)
        require(
            prior is None or (rel in old.get("catalogs", []) and prior == link),
            "catalog entry conflicts",
        )
        change(path, prior, None if args.remove else link)

    require(
        profiles or args.remove, "no profiles remain, remove or select a replacement"
    )
    record = {
        "schema": 1,
        "files": added,
        "profiles": sorted(profiles),
        "catalogs": sorted(catalogs),
        "block": sha(BLOCK),
    }
    change(
        receipt,
        raw,
        None if args.remove else (json.dumps(record, sort_keys=True) + "\n").encode(),
    )
    if args.remove:
        changes.sort(
            key=lambda item: item[0] == receipt or item[0].is_relative_to(home / BUNDLE)
        )
    if args.apply or args.remove:
        done = []
        try:
            for path, before, after, mode in changes:
                write(path, before, after, mode)
                done.append((path, before, after, mode))
            require(
                all(read(path) == after for path, _, after, _ in done),
                "readback failed",
            )
        except BaseException:
            for path, before, after, mode in reversed(done):
                write(path, after, before, mode)
            raise
    print(
        json.dumps(
            {
                "profiles": len(profiles),
                "absent_targets": retired,
                "catalog_links": len(catalogs),
                "guide_files": len(FILES),
                "changes": len(changes),
                "mode": "remove" if args.remove else "apply" if args.apply else "check",
            }
        )
    )
    return 1 if changes and not (args.apply or args.remove) else 0


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--home", default=str(Path.home()))
    parser.add_argument(
        "--profile",
        action="append",
        default=[],
        help="existing instruction file relative to home",
    )
    parser.add_argument(
        "--catalog",
        action="append",
        default=[],
        help="existing extra skills directory relative to home",
    )
    parser.add_argument(
        "--adopt-matching",
        action="store_true",
        help="take ownership of identical pre-existing guide files, including removal",
    )
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument(
        "--check", action="store_true", help="read-only, also the default"
    )
    mode.add_argument("--apply", action="store_true")
    mode.add_argument("--remove", action="store_true")
    try:
        sys.exit(run(parser.parse_args()))
    except Conflict as error:
        print(f"Refused: {error}", file=sys.stderr)
        sys.exit(2)
    except (OSError, TypeError, AttributeError, ValueError):
        print(
            "Could not verify local profile files or inventory. Check paths and permissions.",
            file=sys.stderr,
        )
        sys.exit(2)
