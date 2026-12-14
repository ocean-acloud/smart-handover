#!/usr/bin/env python3
"""Reject writes/declarations that collide with PowerShell automatic variables."""
from __future__ import annotations

import base64
import io
import re
import sys
import zipfile
from dataclasses import dataclass
from pathlib import Path

RESERVED = {
    *(name.casefold() for name in "Host PID PSVersionTable PSScriptRoot PSCommandPath PWD Home Args Input Error Matches Event Sender ShellId StackTrace ExecutionContext MyInvocation PSItem true false null".split()),
    *(name.casefold() for name in "ErrorActionPreference WarningPreference VerbosePreference DebugPreference InformationPreference ProgressPreference ConfirmPreference WhatIfPreference PSDefaultParameterValues OutputEncoding MaximumHistoryCount OFS ErrorView FormatEnumerationLimit PSEmailServer PSModuleAutoLoadingPreference PSSessionApplicationName PSSessionConfigurationName PSSessionOption".split()),
}

@dataclass(frozen=True)
class Finding:
    source: str
    line: int
    kind: str
    name: str


def mask_strings_and_comments(text: str) -> str:
    chars = list(text)
    index = 0
    quote = ""
    here_end = ""
    while index < len(chars):
        if here_end:
            line_start = index == 0 or text[index - 1] == "\n"
            if line_start and text.startswith(here_end, index):
                index += len(here_end)
                here_end = ""
                continue
            if chars[index] != "\n": chars[index] = " "
            index += 1
            continue
        if quote:
            if quote == "'" and chars[index] == "'":
                if index + 1 < len(chars) and chars[index + 1] == "'":
                    chars[index] = chars[index + 1] = " "; index += 2; continue
                chars[index] = " "; quote = ""; index += 1; continue
            if quote == '"' and chars[index] == '`' and index + 1 < len(chars):
                chars[index] = chars[index + 1] = " "; index += 2; continue
            if chars[index] == quote:
                chars[index] = " "; quote = ""; index += 1; continue
            if chars[index] != "\n": chars[index] = " "
            index += 1
            continue
        line_start = index == 0 or text[index - 1] == "\n"
        if line_start:
            match = re.match(r"[ \t]*@(['\"])", text[index:])
            if match:
                length = match.end(); marker = "'@" if match.group(1) == "'" else '"@'
                for offset in range(length): chars[index + offset] = " "
                index += length; here_end = marker; continue
        if chars[index] == '#':
            while index < len(chars) and chars[index] != "\n": chars[index] = " "; index += 1
            continue
        if chars[index] in "'\"": quote = chars[index]; chars[index] = " "; index += 1; continue
        index += 1
    return "".join(chars)


def line_number(text: str, position: int) -> int:
    return text.count("\n", 0, position) + 1


def scan_text(source: str, text: str) -> list[Finding]:
    masked = mask_strings_and_comments(text)
    findings: set[Finding] = set()
    patterns = [
        ("assignment", re.compile(r"(?<![\w$])\$(?:global:|script:|local:|private:)?([A-Za-z_][A-Za-z0-9_]*)\s*(?:\+\+|--|[+\-*/%]?=(?!=))", re.I)),
        ("prefix mutation", re.compile(r"(?:\+\+|--)\s*\$(?:global:|script:|local:|private:)?([A-Za-z_][A-Za-z0-9_]*)", re.I)),
        ("foreach variable", re.compile(r"\bforeach\s*\(\s*\$(?:global:|script:|local:|private:)?([A-Za-z_][A-Za-z0-9_]*)", re.I)),
        ("reference target", re.compile(r"\[\s*ref\s*\]\s*\$(?:global:|script:|local:|private:)?([A-Za-z_][A-Za-z0-9_]*)", re.I)),
        ("out/error variable", re.compile(r"-(?:Out|Error|Warning|Information|Pipeline)Variable\s+(?:\$)?([A-Za-z_][A-Za-z0-9_]*)", re.I)),
        ("Set-Variable target", re.compile(r"\bSet-Variable\b[^\n;|]*?-(?:Name|n)\s+['\"]?([A-Za-z_][A-Za-z0-9_]*)", re.I)),
    ]
    for kind, pattern in patterns:
        for match in pattern.finditer(masked):
            name = match.group(1)
            if name.casefold() in RESERVED:
                findings.add(Finding(source, line_number(text, match.start()), kind, name))
    # Parse function headers and param(...) blocks separately so default-value references are not mistaken for declarations.
    header_patterns = [
        re.compile(r"\bfunction\s+[A-Za-z_][A-Za-z0-9_-]*\s*\((.*?)\)", re.I | re.S),
        re.compile(r"(?m)^\s*param\s*\((.*?)\)", re.I | re.S),
    ]
    for pattern in header_patterns:
        for block in pattern.finditer(masked):
            body = block.group(1); base = block.start(1)
            for parameter in re.finditer(r"(?:^|,)\s*(?:\[[^\]]+\]\s*)*\$([A-Za-z_][A-Za-z0-9_]*)", body, re.I):
                name = parameter.group(1)
                if name.casefold() in RESERVED:
                    findings.add(Finding(source, line_number(text, base + parameter.start()), "parameter", name))
    return sorted(findings, key=lambda item: (item.source.casefold(), item.line, item.kind, item.name.casefold()))


def decode_cmd(path: Path) -> list[tuple[str, str]]:
    raw = path.read_text(encoding="ascii", errors="replace")
    scripts: list[tuple[str, str]] = []
    encoded = re.search(r"powershell(?:\.exe)?\b[^\r\n]*?-EncodedCommand\s+([A-Za-z0-9+/=]+)", raw, re.I)
    if encoded:
        try: scripts.append((f"{path}::EncodedCommand", base64.b64decode(encoded.group(1)).decode("utf-16le")))
        except Exception as exc: raise RuntimeError(f"Could not decode the launcher PowerShell in {path}: {exc}") from exc
    marker = "__SMART_HANDOVER_PAYLOAD__"
    if marker in raw:
        payload = re.sub(r"\s+", "", raw.split(marker, 1)[1])
        try:
            with zipfile.ZipFile(io.BytesIO(base64.b64decode(payload))) as archive:
                for name in sorted(archive.namelist()):
                    if name.lower().endswith(".ps1"):
                        scripts.append((f"{path}::payload/{name}", archive.read(name).decode("utf-8-sig")))
        except Exception as exc: raise RuntimeError(f"Could not decode the embedded payload in {path}: {exc}") from exc
    return scripts


def collect(targets: list[Path]) -> list[tuple[str, str]]:
    collected: list[tuple[str, str]] = []
    seen: set[Path] = set()
    for target in targets:
        paths = [target] if target.is_file() else sorted(target.rglob("*"))
        for path in paths:
            if not path.is_file() or path in seen: continue
            seen.add(path)
            if path.suffix.lower() == ".ps1": collected.append((str(path), path.read_text(encoding="utf-8-sig")))
            elif path.suffix.lower() == ".cmd": collected.extend(decode_cmd(path))
    return collected


def main() -> int:
    targets = [Path(value).resolve() for value in sys.argv[1:]] or [Path(__file__).resolve().parents[1]]
    findings: list[Finding] = []
    scripts = collect(targets)
    for source, text in scripts: findings.extend(scan_text(source, text))
    if findings:
        print("Unsafe PowerShell variable writes/declarations found:", file=sys.stderr)
        for finding in findings: print(f"{finding.source}:{finding.line}: {finding.kind} uses reserved variable ${finding.name}", file=sys.stderr)
        return 1
    print(f"PowerShell reserved-variable static check passed: {len(scripts)} script instance(s) scanned.")
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
