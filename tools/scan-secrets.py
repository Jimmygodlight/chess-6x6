"""Offline release audit. Print counts and rule IDs only. Exit 0 clean, 1 review, 2 incomplete."""

import argparse
import base64
from collections import Counter
import gzip
import hashlib
import io
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tarfile
import tempfile
import zipfile


# Official linux_x64 release. The archive digest matches both the release
# manifest and checksums file. Recheck the executable on every invocation.
VERSION = "8.28.0"
ARCHIVE_SHA = "a65b5253807a68ac0cafa4414031fd740aeb55f54fb7e55f386acb52e6a840eb"
EXECUTABLE_SHA = "5fd1b3b0073269484d40078662e921d07427340ab9e6ed526ccd215a565b3298"
URL = f"https://github.com/gitleaks/gitleaks/releases/download/v{VERSION}/gitleaks_{VERSION}_linux_x64.tar.gz"
MAX_ITEM = 32 << 20
MAX_TOTAL = 192 << 20
MAX_DEPTH = 5


class Incomplete(Exception):
    """Only fixed, non-sensitive reason codes may be passed here."""


def check(condition, reason):
    if not condition:
        raise Incomplete(reason)


def install(path):
    """Separate, explicit network step. No source or scan results are sent."""
    if not path.exists():
        download = subprocess.run(
            ["curl", "-q", "--silent", "--fail", "--location", "--proto", "=https",
             "--proto-redir", "=https", "--max-time", "120", "--max-filesize", "10000000", URL],
            stdin=subprocess.DEVNULL, capture_output=True, timeout=130,
        )
        check(download.returncode == 0, "download-failed")
        check(hashlib.sha256(download.stdout).hexdigest() == ARCHIVE_SHA, "archive-integrity")
        with tarfile.open(fileobj=io.BytesIO(download.stdout), mode="r:gz") as archive:
            member = archive.getmember("gitleaks")
            check(member.isfile() and member.size <= MAX_ITEM, "archive-layout")
            binary = archive.extractfile(member).read()
        check(hashlib.sha256(binary).hexdigest() == EXECUTABLE_SHA, "binary-integrity")
        with path.open("xb") as out:
            out.write(binary)
        path.chmod(0o700)
    verify(path)
    print(json.dumps({"gitleaks": VERSION, "status": "verified"}))


def verify(path):
    check(path and not path.is_symlink() and path.is_file() and path.stat().st_size <= MAX_ITEM,
          "pinned-scanner-required")
    check(hashlib.sha256(path.read_bytes()).hexdigest() == EXECUTABLE_SHA, "binary-integrity")


# Complement Gitleaks' bundled provider rules with project-specific file and
# literal checks. Never rely on a repository-controlled allowlist.
RISKY_NAME = re.compile(
    rb"(?i)(?:^|[/\\])(?:\.env(?:rc|\.[^/\\]+)?|\.dev\.vars(?:\.[^/\\]+)?|"
    rb"\.git-credentials|\.netrc|\.pypirc|id_(?:rsa|ed25519|ecdsa|dsa)|"
    rb"credentials(?:\.json)?|service[-_]account\.json|[^/\\]*firebase-adminsdk[^/\\]*\.json|"
    rb"[^/\\]+\.(?:key|pem|p12|pfx|jks|kdbx|ppk|sqlite3?(?:-\w+)?|db(?:-\w+)?|sql\.gz|tfstate(?:\.backup)?))$"
)
LABEL = (
    rb"\b(?:[a-z0-9_]*?(?:password|passwd|secret|api[_-]?key|access[_-]?key(?:[_-]?id)?|"
    rb"[_-]token|authToken|private[_-]?key|refreshToken|accessToken|apiToken|secret[_-]?key|"
    rb"connection[_-]?string|signing[_-]?key)|pwd|token)\b"
)
RULES = {
    "key-material": rb"-----BEGIN (?:[A-Z0-9 -]{1,45} )?PRIVATE KEY(?: BLOCK)?-----|PuTTY-User-Key-File-\d:",
    "auth-header": rb"\b(?:authorization|proxy-authorization)['\"]?\s*[:=]\s*['\"]?(?:basic|bearer)\s+[\w+./=-]{8,}",
    "credential-url": rb"\b[a-z][a-z0-9+.-]{1,25}://[^/\s:@'\"<>]{1,128}:[^/\s@'\"<>]{3,256}@",
    "credential-literal": LABEL + rb"""['"]?\s*[:=]\s*['"][^\s'"$<>\\]{8,512}['"]""",
    "credential-setting": rb"^[ \t]*(?:export[ \t]+)?" + LABEL +
                          rb"[ \t]*[:=][ \t]*[a-z0-9+/=_@.%:-]{8,512}[ \t]*\r?$",
    "package-auth": rb"(?:(?:_authToken|_auth)|npmAuthToken)\s*[:=]\s*['\"]?[a-z0-9._+=/-]{8,}",
    "provider-token": rb"\b(?:gh[oprsu]_[a-z0-9]{36}|github_pat_[a-z0-9_]{70,}|"
                      rb"glpat-[a-z0-9_-]{20,}|(?:AKIA|ASIA)[A-Z0-9]{16}|"
                      rb"sk-(?:proj-|svcacct-)?[a-z0-9_-]{32,}|npm_[a-z0-9]{36})\b",
    "signed-url": rb"[?&](?:x-amz-signature|x-goog-signature|sig)=[a-z0-9%+/=_-]{24,}",
}
RULES = {name: re.compile(rx, re.I | re.M) for name, rx in RULES.items()}

# The site worker embeds static files as [MIME type, base64 data] tuples.
# A malformed tuple or oversized member makes the audit incomplete.
ASSET = re.compile(
    rb'"\s*:\s*\[\s*"(?:application|text|audio|image|font|video)/[^"\r\n]{1,150}"\s*,\s*"([^"]*)"\s*\]'
)
DATA = re.compile(rb"data:[^,\s\"']{0,160};base64,([a-z0-9+/]+={0,2})", re.I)
QUOTED = re.compile(rb"""["'\x60]([a-zA-Z0-9+/_-]{32,}={0,2})["'\x60]""")


class Audit:
    def __init__(self):
        self.coverage = Counter()
        self.findings = Counter()
        self.seen = set()
        self.buffers = []

    def name(self, raw):
        if RISKY_NAME.search(raw) and not raw.lower().endswith((b".example", b".sample", b".template")):
            self.findings["sensitive-file"] += 1
        self.scan(raw)

    def scan(self, data, depth=0):
        check(len(data) <= MAX_ITEM, "item-size-limit")
        self.coverage["bytes_processed"] += len(data)
        check(self.coverage["bytes_processed"] <= MAX_TOTAL, "volume-limit")
        digest = hashlib.sha256(data).digest()
        if digest in self.seen:
            return
        self.seen.add(digest)
        check(depth <= MAX_DEPTH, "nesting-limit")
        self.coverage["unique_inputs"] += 1

        if data.startswith((b"PK\x03\x04", b"PK\x05\x06")):
            with zipfile.ZipFile(io.BytesIO(data)) as archive:
                for member in archive.infolist():
                    self.name(os.fsencode(member.filename))
                    if member.is_dir():
                        continue
                    check(member.file_size <= MAX_ITEM, "archive-size-limit")
                    self.coverage["zip_members"] += 1
                    self.scan(archive.read(member), depth + 1)
            return
        if data.startswith(b"\x1f\x8b"):
            with gzip.GzipFile(fileobj=io.BytesIO(data)) as archive:
                self.coverage["gzip_members"] += 1
                self.scan(archive.read(MAX_ITEM + 1), depth + 1)
            return
        if data.startswith((b"\xff\xfe", b"\xfe\xff")):
            data = data.decode("utf-16").encode()
        binary = b"\x00" in data
        if binary:
            self.coverage["binary_inputs"] += 1
            # Binary media sometimes contains readable metadata. Preserve those
            # strings without letting NULs disable scanning of following files.
            data = b"\n".join(re.findall(rb"[\x20-\x7e]{8,}", data))
        self.buffers.append(data)
        for name, pattern in RULES.items():
            if pattern.search(data):
                self.findings[name] += 1
        if binary:
            return
        decoded = set()
        for pattern, counter in [(ASSET, "worker_assets"), (DATA, "data_uris"), (QUOTED, "quoted_base64")]:
            for hit in pattern.finditer(data):
                raw = hit[1]
                if raw in decoded:
                    continue
                if pattern is QUOTED:
                    # Also handle standalone HTML and unlabelled JS payloads.
                    plain = raw.rstrip(b"=")
                    if len(plain) % 4 == 1:
                        continue
                    value = base64.b64decode(plain + b"=" * (-len(plain) % 4), altchars=b"-_", validate=True)
                    if not value or not all(32 <= c < 127 or c in (9, 10, 13) for c in value[:16]):
                        continue
                else:
                    value = base64.b64decode(raw, validate=True)
                decoded.add(raw)
                self.coverage[counter] += 1
                self.scan(value, depth + 1)

    def worktree(self, root):
        def fail(_):
            raise Incomplete("worktree-unreadable")

        for base, dirs, files in os.walk(root, onerror=fail, followlinks=False):
            for name in dirs[:]:
                child = Path(base) / name
                if name in {".git", "node_modules", "__pycache__"} or child.is_symlink():
                    dirs.remove(name)
                    self.coverage["excluded_dirs"] += 1
            for name in files:
                path = Path(base) / name
                if name == ".git" or path.is_symlink():
                    self.coverage["excluded_files"] += 1
                    continue
                check(path.is_file() and path.stat().st_size <= MAX_ITEM, "unreadable-or-large-file")
                self.name(os.fsencode(path.relative_to(root)))
                self.coverage["worktree_files"] += 1
                self.scan(path.read_bytes())
        check(self.coverage["worktree_files"], "empty-worktree")

    def history(self, root):
        def git(*args, data=b""):
            result = subprocess.run(
                ["git", "-c", "core.fsmonitor=false", *args], input=data, cwd=root,
                capture_output=True, timeout=90, env={
                    "PATH": os.defpath, "GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": os.devnull,
                    "GIT_OPTIONAL_LOCKS": "0", "GIT_ALLOW_PROTOCOL": "", "GIT_TERMINAL_PROMPT": "0",
                    "GIT_NO_LAZY_FETCH": "1", "GIT_NO_REPLACE_OBJECTS": "1",
                },
            )
            check(result.returncode == 0, "git-read-failed")
            return result.stdout

        check((root / ".git").exists(), "expected-git-root")
        check(git("rev-parse", "--is-shallow-repository").strip() == b"false", "shallow-history")
        refs = git("for-each-ref", "--format=%(refname)")
        self.coverage["refs"] = len(refs.splitlines())
        self.scan(refs)
        for filename in git("ls-files", "-z").split(b"\0"):
            if filename:
                self.name(filename)
        # Read complete objects rather than patch hunks. This also includes
        # deleted blobs, staged files, commit messages and annotated tags.
        ids = git("rev-list", "--objects", "--all", "--indexed-objects", "--no-object-names")
        sizes = git("cat-file", "--batch-check=%(objectsize)", data=ids).splitlines()
        check(sizes and len(sizes) == len(ids.splitlines()), "missing-objects")
        lengths = [int(s) for s in sizes]
        check(max(lengths) <= MAX_ITEM and sum(lengths) <= MAX_TOTAL, "history-size-limit")
        stream = io.BytesIO(git("cat-file", "--batch", data=ids))
        for oid in ids.splitlines():
            actual, kind, length = stream.readline().split()
            check(oid == actual and kind in (b"blob", b"tree", b"commit", b"tag"), "invalid-object")
            content = stream.read(int(length))
            check(len(content) == int(length) and stream.read(1) == b"\n", "truncated-object")
            self.coverage["git_" + kind.decode() + "s"] += 1
            if kind != b"tree":
                self.scan(content)
                continue
            # Every name in every tree matters, even when the blob was reused.
            offset = 0
            while offset < len(content):
                end = content.index(b"\0", offset)
                self.name(content[offset:end].split(b" ", 1)[1])
                offset = end + 1 + len(oid) // 2
        check(self.coverage["git_commits"] and not stream.read(1), "incomplete-history")

    def gitleaks(self, binary):
        # Feed content only. The isolated directory prevents local config or
        # ignore files from disabling rules. Never persist or echo raw reports.
        with tempfile.TemporaryDirectory() as cwd:
            result = subprocess.run(
                [str(binary.absolute()), "stdin", "--ignore-gitleaks-allow", "--no-banner",
                 "--no-color", "--redact=100", "--report-format=json", "--report-path=-",
                 "--exit-code=18", "--log-level=error"], input=b"\n".join(self.buffers),
                cwd=cwd, env={"PATH": os.defpath}, capture_output=True, timeout=180,
            )
        check(result.returncode in (0, 18) and not result.stderr, "scanner-error")
        report = json.loads(result.stdout)
        check(isinstance(report, list) and bool(report) == (result.returncode == 18), "scanner-report")
        for entry in report:
            rule = entry.get("RuleID", "")
            check(re.fullmatch(r"[a-zA-Z0-9._-]{1,90}", rule), "invalid-rule")
            self.findings["gitleaks:" + rule] += 1


def main():
    parser = argparse.ArgumentParser(prog="scan-secrets.py", description=__doc__)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--install-gitleaks", type=Path, help="Fetch and verify the Linux x64 binary, then exit")
    group.add_argument("--gitleaks", type=Path, help="Verified local Linux x64 executable for the offline scan")
    parser.add_argument("--worktree-only", action="store_true", help="Explicitly skip history for a non-Git build")
    parser.add_argument("root", nargs="?", default=Path("."), type=Path)
    args = parser.parse_args()
    if args.install_gitleaks:
        install(args.install_gitleaks)
        return 0
    verify(args.gitleaks)
    root = args.root.resolve(strict=True)
    check(root.is_dir(), "root-required")
    audit = Audit()
    if not args.worktree_only:
        audit.history(root)
    audit.worktree(root)
    audit.gitleaks(args.gitleaks)
    print(json.dumps({
        "status": "review" if audit.findings else "clean", "gitleaks": VERSION,
        "history": "explicitly-skipped" if args.worktree_only else "all-local-refs",
        "coverage": audit.coverage, "findings": audit.findings,
    }, sort_keys=True))
    return int(bool(audit.findings))


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as error:
        # Underlying IO and parser errors may include paths and source text.
        reason = str(error) if isinstance(error, Incomplete) else "input-or-tool-error"
        print(json.dumps({"status": "incomplete", "reason": reason}))
        sys.exit(2)
