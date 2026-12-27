"""Black-box, offline tests with synthetic values. Never print subprocess output."""

import argparse
import base64
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import zipfile


SCANNER = Path(__file__).resolve().parents[1] / "tools" / "scan-secrets.py"


def require(condition, label):
    if not condition:
        sys.exit("FAIL " + label)


def audit(root, binary, code, history=False):
    args = [sys.executable, str(SCANNER), "--gitleaks", str(binary)]
    if not history:
        args.append("--worktree-only")
    result = subprocess.run(args + [str(root)], capture_output=True, timeout=60)
    require(result.returncode == code, "expected-exit-status")
    require(not result.stderr, "no-raw-errors")
    require(b"synthetic" not in result.stdout and str(root).encode() not in result.stdout, "path-redaction")
    require(b"A3s2D1f4" not in result.stdout, "secret-redaction")
    require(b"only-fake" not in result.stdout, "context-redaction")
    return json.loads(result.stdout)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--gitleaks", type=Path, required=True)
    binary = parser.parse_args().gitleaks
    with TemporaryDirectory() as temporary:
        root = Path(temporary) / "synthetic"
        root.mkdir()
        (root / ".env.example").write_text("SETTINGS=file\n")
        modules = root / "node_modules"
        modules.mkdir()
        (modules / ".env").write_text("skip")
        (root / "link").symlink_to(modules / ".env")
        clean = audit(root, binary, 0)
        require(clean["status"] == "clean" and not clean["findings"], "clean-with-exclusions")
        require(clean["coverage"]["worktree_files"] == 1, "no-symlink-follow")
        require(audit(root, binary, 2, history=True)["status"] == "incomplete", "missing-history")
        require(audit(root, root / ".env.example", 2)["reason"] == "binary-integrity", "pinned-tool")

        # Only the encoded asset contains the inert provider-shaped canary.
        canary = b"gh" + b"p_" + b"A3s2D1f4K8xZ" * 3
        blob = base64.b64encode(b"only-fake " + canary + b" # gitleaks:allow").decode()
        worker = json.dumps({"/synthetic": ["text/plain; charset=utf-8", blob]})
        with zipfile.ZipFile(root / "bundle.zip", "w", zipfile.ZIP_DEFLATED) as release:
            release.writestr("synthetic.js", worker)
        (root / ".gitleaks.toml").write_text("title = 'ignore local settings'\n")
        report = audit(root, binary, 1)
        require(report["coverage"]["worker_assets"] == 1, "worker-decode")
        require(report["coverage"]["zip_members"] == 1, "archive-decode")
        require("provider-token" in report["findings"], "custom-detection")
        require(any(key.startswith("gitleaks:") for key in report["findings"]), "provider-detection")

        (root / ".env.synthetic").write_text("CLOUD_API_" + "TOKEN=only-fake-value\n")
        content = b"-----BEGIN " + b"PRIVATE KEY-----\nonly-fake\n"
        uri = b"data:text/plain;base64," + base64.b64encode(content)
        (root / "synthetic.html").write_bytes(b'<a href="' + uri + b'">fixture</a>')
        report = audit(root, binary, 1)
        require({"sensitive-file", "credential-setting", "key-material"} <= report["findings"].keys(),
                "credential-file-and-uri")
        for keyfile in [".envrc", "private.pem", "backup.sqlite-wal", "game.db"]:
            (root / keyfile).write_text("synthetic")
        require(audit(root, binary, 1)["findings"]["sensitive-file"] >= 5, "additional-private-files")
        (root / "bad.zip").write_bytes(b"PK\x03\x04only-fake")
        require(audit(root, binary, 2)["status"] == "incomplete", "invalid-archive")
    print("PASS offline detection, nested worker assets, redaction and fail-closed checks")


if __name__ == "__main__":
    main()
