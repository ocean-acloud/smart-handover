#!/usr/bin/env python3
"""Static startup and clean-install regression gates for Smart Handover."""
from pathlib import Path
import json

ROOT = Path(__file__).resolve().parents[1]
launcher = (ROOT / "packaging" / "launcher.ps1").read_text(encoding="utf-8")
server = (ROOT / "server" / "SmartHandover.ps1").read_text(encoding="utf-8")
pipeline = (ROOT / "server" / "TeamsCardPipeline.ps1").read_text(encoding="utf-8")
packager = (ROOT / "scripts" / "package.py").read_text(encoding="utf-8")

for required in (
    ROOT / "dist" / "index.html",
    ROOT / "dist" / "assets" / "app.js",
    ROOT / "dist" / "assets" / "app.css",
    ROOT / "browser-extension" / "manifest.json",
    ROOT / "verify-teams-card.ps1",
    ROOT / "tests" / "CardFixtures.ps1",
):
    assert required.is_file() and required.stat().st_size > 0, required

assert "Parser]::ParseFile" in launcher
assert "PowerShell parser check failed:" in launcher
assert "StartLineNumber" in launcher and "StartColumnNumber" in launcher
assert "Test-AppReady" in launcher
assert "$HealthUrl=$AppUrl+'api/health'" in launcher
assert "(Test-CurrentServer) -and (Test-AppReady)" in launcher
assert "server-error.log" in launcher and "server-stderr.log" in launcher and "server-output.log" in launcher
assert "Startup self-test failed" in launcher
assert "Start-Process -FilePath 'powershell.exe'" in launcher
assert "-File \"'+$Server+'\" -Port 4317" in launcher
assert "Move-Item -LiteralPath $Target -Destination $replaceBackup" in launcher
assert "settings.bin" not in launcher or "Remove-Item $script:SecureFile" not in launcher
assert "Remove-Item $Base" not in launcher

assert "if($path -eq '/api/health')" in server
assert "Send-File $res $file" in server
assert "TeamsCardPipeline.ps1" in server
assert "ConvertTo-TeamsEnvelopeJson -Envelope $normalized" in server
assert "Test-TeamsMessageJson -Json $json" in server
assert "Microsoft.PowerShell.Utility\\ConvertTo-Json -InputObject $envelope" in server
assert "New-TeamsMessageJson" in pipeline
assert "{\"type\":\"message\",\"attachments\":[{\"contentType\"" in pipeline
assert "[AllowEmptyCollection()][System.Collections.Generic.List[string]]$Target" in pipeline
assert "JSON contains leaked collection implementation properties" in pipeline

assert '"tests/CardFixtures.ps1"' in packager
assert 'set \\\"SH_EXIT=%ERRORLEVEL%\\\"' in packager
assert 'exit /b %SH_EXIT%' in packager
assert 'exit /b 0' in packager
manifest = json.loads((ROOT / "browser-extension" / "manifest.json").read_text(encoding="utf-8"))
assert manifest["version"] == "4.3.59"
print("startup and clean-install contract: PASS")
