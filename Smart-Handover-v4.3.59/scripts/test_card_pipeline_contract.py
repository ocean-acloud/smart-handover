#!/usr/bin/env python3
"""Independent Teams wire-contract mirror plus production wiring gates."""
from collections import OrderedDict
from pathlib import Path
import json
import re

ROOT = Path(__file__).resolve().parents[1]
pipeline = (ROOT / "server" / "TeamsCardPipeline.ps1").read_text(encoding="utf-8")
server = (ROOT / "server" / "SmartHandover.ps1").read_text(encoding="utf-8")
verifier = (ROOT / "verify-teams-card.ps1").read_text(encoding="utf-8")
fixtures_ps = (ROOT / "tests" / "CardFixtures.ps1").read_text(encoding="utf-8")
ARRAY_KEYS = {"attachments", "body", "items", "columns", "rows", "cells", "actions"}


def normalize(value, key=None):
    if key in ARRAY_KEYS:
        sequence = value if isinstance(value, (list, tuple)) else ([] if value is None else [value])
        return [normalize(item) for item in sequence]
    if isinstance(value, dict):
        return {str(k): normalize(v, str(k)) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [normalize(item) for item in value]
    return value


def envelope(card):
    card_json = json.dumps(normalize(card), ensure_ascii=True, separators=(",", ":"))
    return '{"type":"message","attachments":[{"contentType":"application/vnd.microsoft.card.adaptive","contentUrl":null,"content":' + card_json + "}]}"


fixtures = [
    {"type": "AdaptiveCard", "version": "1.5", "body": {"type": "TextBlock", "text": "one"}},
    OrderedDict(type="AdaptiveCard", version="1.5", body=[OrderedDict(type="ColumnSet", columns=OrderedDict(type="Column", items=OrderedDict(type="TextBlock", text="one")))]),
    {
        "type": "AdaptiveCard",
        "version": "1.5",
        "body": [{
            "type": "Table",
            "columns": {"width": 1},
            "rows": {
                "type": "TableRow",
                "cells": {
                    "type": "TableCell",
                    "items": {
                        "type": "ActionSet",
                        "actions": {"type": "Action.OpenUrl", "url": "https://example.invalid/"},
                    },
                },
            },
        }],
    },
]
for fixture in fixtures:
    wire = envelope(fixture)
    assert wire.startswith('{"type":"message","attachments":[{"contentType":')
    assert not any(f'"{name}":' in wire for name in ("Capacity", "Count", "IsFixedSize"))
    parsed = json.loads(wire)
    assert isinstance(parsed["attachments"], list) and len(parsed["attachments"]) == 1
    def walk(node):
        if isinstance(node, dict):
            for key, value in node.items():
                if key in ARRAY_KEYS:
                    assert isinstance(value, list), (key, type(value))
                walk(value)
        elif isinstance(node, list):
            for item in node:
                walk(item)
    walk(parsed)

assert "System.Text.StringBuilder" in pipeline
assert "Add-JsonMappingLiteral" in pipeline and "Add-JsonArrayLiteral" in pipeline
assert pipeline.index("if (Test-JsonMapping $Value)") < pipeline.index("if (Test-JsonSequence $Value)")
assert '[void]$builder.Append(\'{"type":"message","attachments":[{"contentType"' in pipeline
assert "ConvertTo-TeamsEnvelopeJson" in pipeline
assert "[AllowEmptyCollection()][System.Collections.Generic.List[string]]$Target" in pipeline
assert "Capacity" in pipeline and "IsFixedSize" in pipeline
assert "ConvertTo-TeamsEnvelopeJson -Envelope $normalized" in server
assert "Test-TeamsMessageJson -Json $json" in server
assert "Invoke-TeamsCardSet" in server and "/api/teams/test" in server and "/api/teams/post" in server
assert "Invoke-PostingSelfCheck" in server and "New-TestWebhookEnvelope" in server
assert verifier.count("Exact user output /") == 5
for label in ("Self-check card", "Stacked / one ticket", "Stacked / three tickets", "Table / one ticket", "Table / three tickets", "Hashtable objects", "ordered dictionary objects", "PSCustomObject objects", "Missing attachments diagnostic", "Empty attachments diagnostic", "Empty verifier detail collection"):
    assert label in verifier, label
for factory in ("New-SelfCheckCard", "New-StackedFixture", "New-TableFixture", "New-HashtableFixture", "New-OrderedFixture", "New-PSCustomObjectFixture"):
    assert factory in fixtures_ps, factory
print("Teams card pipeline contract: PASS (3 mapping styles; all list properties; production wiring)")
