#!/usr/bin/env python3
"""Build, test, and package Smart Handover for Windows."""
from __future__ import annotations

import base64
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import textwrap
import zipfile

ROOT = Path(__file__).resolve().parents[1]
VERSION = "4.3.59"
RELEASE = ROOT.parent / "Smart-Handover-v4.3.59-release"
RUNTIME_PATHS = ["INTEGRATION-SETUP.txt", "README.md", "verify-teams-card.ps1", "tests/CardFixtures.ps1", "dist", "server", "browser-extension"]


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def run(*args: str) -> None:
    subprocess.run(args, cwd=ROOT, check=True)


def zip_tree(source: Path, destination: Path, prefix: str = "") -> None:
    with zipfile.ZipFile(destination, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for path in sorted(source.rglob("*")):
            if path.is_file():
                archive.write(path, (Path(prefix) / path.relative_to(source)).as_posix())


def build_runtime_zip(destination: Path) -> None:
    with tempfile.TemporaryDirectory(prefix="smart-handover-") as temp:
        stage = Path(temp)
        for name in RUNTIME_PATHS:
            source = ROOT / name
            target = stage / name
            if source.is_dir():
                shutil.copytree(source, target)
            else:
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(source, target)
        files = sorted(p for p in stage.rglob("*") if p.is_file())
        manifest = "".join(f"{sha256(path)}  {path.relative_to(stage).as_posix()}\n" for path in files)
        (stage / "MANIFEST-SHA256.txt").write_text(manifest, encoding="utf-8", newline="\n")
        zip_tree(stage, destination)


def build_run_once(payload: Path, destination: Path) -> None:
    expected = sha256(payload)
    launcher = (ROOT / "packaging" / "launcher.ps1").read_text(encoding="utf-8")
    launcher = launcher.replace("__PAYLOAD_SHA256__", expected)
    if "__PAYLOAD_SHA256__" in launcher:
        raise RuntimeError("Payload checksum placeholder was not replaced")
    encoded_launcher = base64.b64encode(launcher.encode("utf-16le")).decode("ascii")
    payload_b64 = base64.b64encode(payload.read_bytes()).decode("ascii")
    wrapped_payload = "\r\n".join(textwrap.wrap(payload_b64, 120))
    cmd = (
        "@echo off\r\n"
        "rem Smart Handover by Ocean Nguyen ^<ocean.nguyen@acloud.asia^>\r\n"
        "setlocal\r\n"
        "set \"SMART_HANDOVER_SELF=%~f0\"\r\n"
        "echo Starting Smart Handover...\r\n"
        f"powershell.exe -NoProfile -ExecutionPolicy Bypass -EncodedCommand {encoded_launcher}\r\n"
        "set \"SH_EXIT=%ERRORLEVEL%\"\r\n"
        "if not \"%SH_EXIT%\"==\"0\" (echo. & echo Smart Handover could not start. & echo Review %%LOCALAPPDATA%%\\SmartHandover\\server-error.log and server-stderr.log. & pause & exit /b %SH_EXIT%)\r\n"
        "echo Smart Handover is ready.\r\n"
        "exit /b 0\r\n"
        "__SMART_HANDOVER_PAYLOAD__\r\n"
        f"{wrapped_payload}\r\n"
    )
    destination.write_bytes(cmd.encode("ascii"))


def build_source_zip(destination: Path) -> None:
    excluded_dirs = {"node_modules", ".git", ".pytest_cache", "__pycache__"}
    excluded_suffixes = {".pyc"}
    with zipfile.ZipFile(destination, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for path in sorted(ROOT.rglob("*")):
            relative = path.relative_to(ROOT)
            if any(part in excluded_dirs for part in relative.parts):
                continue
            if path.is_file() and path.suffix not in excluded_suffixes:
                archive.write(path, (Path(ROOT.name) / relative).as_posix())


def main() -> None:
    run("python3", "scripts/check_powershell_variables.py", str(ROOT))
    run("python3", "scripts/test_powershell_runtime.py")
    run("python3", "scripts/test_startup_contract.py")
    run("python3", "scripts/test_card_pipeline_contract.py")
    if os.environ.get("SMART_HANDOVER_SKIP_UI_BUILD") == "1":
        for required in (ROOT / "dist" / "index.html", ROOT / "dist" / "assets" / "app.js", ROOT / "dist" / "assets" / "app.css"):
            if not required.is_file():
                raise RuntimeError(f"Prebuilt UI asset is missing: {required}")
    else:
        run("node", "scripts/build.mjs")
    run("node", "--test", "tests/contracts.test.mjs", "tests/followup-rendering.test.mjs", "tests/rovo-response-parser.test.mjs", "tests/rovo-content-runtime.test.mjs", "tests/cleanup-runtime.test.mjs", "tests/followup-ui.test.mjs", "tests/handover-links.test.mjs", "tests/result-delivery-runtime.test.mjs", "tests/packaged-return-e2e.test.mjs", "tests/injection-runtime.test.mjs", "tests/persistence-row.test.mjs", "tests/rovo-dom-fixtures.test.mjs", "tests/rovo-dom-pipeline-e2e.test.mjs", "tests/accepted-payload-emission.test.mjs", "tests/six-case-format.test.mjs", "tests/prompt-sanitization.test.mjs", "tests/persist-retry-idempotency.test.mjs", "tests/server-normalizer-e2e.test.mjs", "tests/per-colleague-followup.test.mjs", "tests/prompt-submission.test.mjs", "tests/rovo-chat-opening.test.mjs", "tests/rovo-chat-opening-real-markup.test.mjs", "tests/v437-regressions.test.mjs", "tests/v438-regressions.test.mjs", "tests/v440-clear-regressions.test.mjs", "tests/v440-copy-regressions.test.mjs", "tests/v441-regressions.test.mjs", "tests/v442-calendar-regressions.test.mjs", "tests/v442-calendar-browser.test.mjs", "tests/v443-button-browser.test.mjs", "tests/v444-window-regressions.test.mjs", "tests/v444-ui-compact.test.mjs", "tests/v444-packaged-app-extension-e2e.test.mjs", "tests/v445-busy-button-browser.test.mjs", "tests/v445-performance-regression.test.mjs", "tests/v447-teams-webhook.test.mjs", "tests/v448-greeting-layout.test.mjs", "tests/v449-regressions.test.mjs", "tests/v450-posting-utf8-links.test.mjs", "tests/v451-teams-transport.test.mjs", "tests/v452-path-posting-powershell.test.mjs", "tests/v453-array-shape.test.mjs", "tests/v454-final-wire-validator.test.mjs", "tests/v459-jira-teams-powershell.test.mjs")
    if RELEASE.exists():
        shutil.rmtree(RELEASE)
    RELEASE.mkdir(parents=True)
    with tempfile.TemporaryDirectory(prefix="smart-handover-payload-") as temp:
        payload = Path(temp) / "payload.zip"
        build_runtime_zip(payload)
        run_once = RELEASE / f"Smart-Handover-Windows-Run-Once-v{VERSION}.cmd"
        build_run_once(payload, run_once)
        run("python3", "scripts/check_powershell_variables.py", str(ROOT), str(run_once))
    source_zip = RELEASE / f"Smart-Handover-v{VERSION}-source.zip"
    build_source_zip(source_zip)
    verifier_launcher = RELEASE / f"Smart-Handover-v{VERSION}-VERIFY.ps1"
    verifier_launcher.write_text(
        "[CmdletBinding()]\nparam()\n"
        f"$scriptPath = Join-Path $env:LOCALAPPDATA 'SmartHandover\\app-{VERSION}\\verify-teams-card.ps1'\n"
        f"if (-not (Test-Path -LiteralPath $scriptPath -PathType Leaf)) {{ throw ('Smart Handover {VERSION} verifier was not found at ' + $scriptPath) }}\n"
        "& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $scriptPath\nexit $LASTEXITCODE\n",
        encoding="utf-8", newline="\n"
    )
    upgrade_steps = RELEASE / f"Smart-Handover-v{VERSION}-UPGRADE-STEPS.txt"
    upgrade_steps.write_text(
        f"SMART HANDOVER {VERSION} - UPGRADE, STARTUP CHECK, AND ROLLBACK\n\n"
        "1. Close Smart Handover.\n"
        f"2. Run Smart-Handover-Windows-Run-Once-v{VERSION}.cmd. The CMD returns a nonzero exit code if parsing, server startup, health, or app-page readiness fails.\n"
        "3. Do not delete %LOCALAPPDATA%\\SmartHandover\\settings.bin or any existing app-* folder.\n"
        "4. The launcher parses the server, Teams card pipeline, verifier, and fixtures before launch; then it waits for /api/health and the app page.\n"
        "5. On failure, read %LOCALAPPDATA%\\SmartHandover\\server-error.log, server-stderr.log, and server-output.log. Parser diagnostics include script, line, column, and source text.\n"
        f"6. Run: powershell.exe -NoProfile -ExecutionPolicy Bypass -File \"$env:LOCALAPPDATA\\SmartHandover\\app-{VERSION}\\verify-teams-card.ps1\"\n"
        "7. Continue only when every card case is PASS, the final line is PASS - every case passed., and each positive JSON preview begins {\"type\":\"message\",\"attachments\":[{.\n"
        f"8. Remove the old unpacked extension entry, load %LOCALAPPDATA%\\SmartHandover\\app-{VERSION}\\browser-extension, and confirm app and extension version {VERSION}.\n"
        "9. In the same browser profile, sign in to Teams web, open Jira > Chat once, and confirm it identifies itself as the Jira Cloud for Microsoft Teams app connected to acloud-asia.atlassian.net.\n"
        "10. Confirm Posting self-check: OK and URL integrity: OK, then test Stacked, Table, fallback, and one-ticket real posts.\n"
        "11. Rollback: close the app, run the prior app-* CMD/folder and reload its extension. settings.bin and older app-* folders are preserved.\n\n"
        "No Microsoft 365 role is required. Impact is a local app restart and unpacked-extension reload; propagation is immediate.\n"
        "Rotate the previously exposed signed webhook URL after verification and never include the replacement in diagnostics.\n",
        encoding="utf-8", newline="\n"
    )
    runtime_report = json.loads((ROOT / "build" / "powershell-runtime-check.json").read_text(encoding="utf-8"))
    verification = RELEASE / f"Smart-Handover-v{VERSION}-VERIFICATION.txt"
    runtime_line = (
        f"PowerShell parser and loopback send integration: PASSED with {runtime_report.get('executable')} "
        f"({runtime_report.get('powerShellVersion', 'unknown')})."
        if runtime_report.get("status") == "passed"
        else "PowerShell parser and loopback send integration: NOT RUN — neither pwsh nor Windows PowerShell was installed in the Linux build environment. The affected user separately confirmed on Windows PowerShell 5.1.26100.7920 that @(@{a=1}) | ConvertTo-Json -Compress collapses the one-item array to an object."
    )
    verification.write_text(
        "Smart Handover v" + VERSION + " verification\n"
        "PowerShell automatic/read-only variable static scan: PASSED for source scripts, encoded launcher PowerShell, and payload PowerShell.\n"
        + runtime_line + "\n"
        "Full Node/TypeScript regression suite, Jira Teams AI routing, singleton-list reproduction, final-wire parser/validator checks, dictionary-property checks, strict mock trigger tests, and startup package contracts: PASSED during packaging.\n"
        "Full runtime payload contains the production UI, full server, extension, card pipeline, verifier and fixtures; clean-install and upgrade archive paths were validated.\n"
        "Launcher contract checks cover pre-launch parser diagnostics, server /api/health, app-page readiness, nonzero CMD failure exit, logs, and settings preservation.\n"
        "Native Windows PowerShell offline verifier, Windows application launch, and live Teams posting: NOT RUN in this Linux build environment.\n",
        encoding="utf-8",
        newline="\n",
    )
    checksums = RELEASE / f"Smart-Handover-v{VERSION}-CHECKSUMS.txt"
    checksums.write_text(
        "".join(f"{sha256(item)}  {item.name}\n" for item in (run_once, source_zip, verifier_launcher, upgrade_steps, verification)),
        encoding="ascii",
        newline="\n",
    )
    print(f"Release created at {RELEASE}")
    for path in sorted(RELEASE.iterdir()):
        print(f"{sha256(path)}  {path.name} ({path.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
