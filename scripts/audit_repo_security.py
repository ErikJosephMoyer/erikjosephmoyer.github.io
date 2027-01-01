#!/usr/bin/env python3
"""
Security auditor for erikjosephmoyer.github.io.
Checks tracked/staged files (or directory fallback) for leaked secrets, API keys,
Sheet IDs, private keys, clasp configs, and hardcoded personal IPs.
"""
import os
import re
import sys
import subprocess

FORBIDDEN_FILES = {
    ".env", ".env.local", ".env.production",
    ".clasp.json", ".clasprc.json",
    "credentials.json", "service-account.json", "client_secret.json"
}

SECRET_PATTERNS = [
    ("GitHub PAT", re.compile(r"\b(ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|gho_[A-Za-z0-9]{20,})\b")),
    ("Google API Key", re.compile(r"\bAIza[0-9A-Za-z\-_]{35}\b")),
    ("OpenAI / Anthropic Key", re.compile(r"\b(sk-[A-Za-z0-9\-_]{20,}|sk-ant-[A-Za-z0-9\-_]{20,})\b")),
    ("Hugging Face Token", re.compile(r"\bhf_[A-Za-z0-9]{20,}\b")),
    ("AWS Access Key", re.compile(r"\bAKIA[0-9A-Z]{16}\b")),
    ("Private Key Block", re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----")),
    ("Google Sheet URL/ID", re.compile(r"docs\.google\.com/spreadsheets/d/[A-Za-z0-9\-_]{20,}")),
    ("Hardcoded MY_IPS", re.compile(r"\bMY_IPS\s*=\s*\[\s*[\"']\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}")),
]

TEXT_EXTS = {
    ".html", ".htm", ".js", ".mjs", ".gs", ".css", ".json", ".py", ".sh",
    ".md", ".txt", ".yml", ".yaml", ".xml", ".svg", ".toml", ".ini", ".cfg"
}

def get_files(staged_only=False):
    try:
        cmd = ["git", "diff", "--cached", "--name-only", "--diff-filter=ACM"] if staged_only else ["git", "ls-files"]
        out = subprocess.check_output(cmd, text=True).splitlines()
        return [f.strip() for f in out if f.strip()]
    except Exception:
        found = []
        for dp, dns, fns in os.walk("."):
            dns[:] = [d for d in dns if d not in (".git", "node_modules")]
            for fn in fns:
                found.append(os.path.relpath(os.path.join(dp, fn), "."))
        return found

def main():
    staged_only = "--staged" in sys.argv
    files = get_files(staged_only=staged_only)
    issues = []

    for path in files:
        norm = path.replace("\\", "/")
        base = os.path.basename(norm)
        if base in FORBIDDEN_FILES or base.endswith((".pem", ".key", ".p12")):
            issues.append(f"[FORBIDDEN FILE] {norm}")
            continue
        if not os.path.isfile(path):
            continue
        _, ext = os.path.splitext(norm.lower())
        if ext and ext not in TEXT_EXTS:
            continue
        if norm == "scripts/audit_repo_security.py":
            continue
        try:
            content = open(path, encoding="utf-8", errors="ignore").read()
        except Exception:
            continue
        for label, rx in SECRET_PATTERNS:
            for m in rx.finditer(content):
                line_no = content.count("\n", 0, m.start()) + 1
                issues.append(f"[{label}] {norm}:{line_no}")

    if issues:
        print("SECURITY AUDIT FAILED — Potential secrets or sensitive files detected:")
        for item in issues:
            print("  " + item)
        return 1

    scope = "staged files" if staged_only else f"{len(files)} repo files"
    print(f"SECURITY AUDIT PASSED ({scope} clean, zero secrets/keys/sheet IDs/personal IPs found).")
    return 0

if __name__ == "__main__":
    sys.exit(main())
