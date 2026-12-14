# Smart Handover v4.3.59 — Release Notes

## Highlights

- **Headless Jira Cloud AI via Local Teams Desktop (`rvben/teams-cli` `v0.2.11`)**
  - Replaced slow Teams web popups (`teams.microsoft.com/v2/`) and Atlassian Rovo Chat with headless messaging through your already signed-in **Microsoft Teams Desktop** session.
  - Strictly locked to local desktop mode (`--backend desktop --desktop-client native --desktop-account work-school --allow-send --no-login`) — **zero Microsoft Graph API, zero OAuth login, zero device-code prompts, and zero Entra ID sign-in alerts**.
- **One-Click Fail-Fast Launcher (`Smart-Handover.cmd`)**
  - Automatically downloads `rvben/teams-cli` `v0.2.11` (`teams.exe`) into `%LOCALAPPDATA%\SmartHandover\bin\` on first run if not installed.
  - Verifies writable Teams Desktop setup, runs PowerShell syntax checks + `verify-teams-card.ps1`, starts the local server, and checks `/api/health`, `postingSelfCheck`, and Jira Cloud chat readiness before opening the browser.
  - Stops immediately on any error and displays what failed.
- **First-Time Jira Cloud Chat Onboarding**
  - Guides teammates who have never chatted with the Jira Cloud app in Teams to open **Apps → Jira Cloud → Chat**, click **Accept / Allow**, and send `hi` once, with an interactive **Re-check Jira chat** button and launcher prompt.
- **Reliable Jira Reply Capture**
  - Records baseline message IDs (`--limit 20`) and a timestamp floor before sending, skips deleted/echo/thinking/user/SWIFT.1 notification messages, preserves Jira Cloud's raw HTML `<table>` replies, waits for two consecutive identical polls, and validates all expected Case IDs before updating the preview.
  - Automatically compacts Jira evidence across budget tiers and splits oversized 10+ ticket batches so every `teams-cli` message stays safely under Microsoft Teams' 28,000-character limit (while also capturing generation errors cleanly in **Copy diagnostics**).
- **Table Layout Default + Embedded Case ID Links**
  - **Table** is now the default Adaptive Card layout (`version 1.5`).
  - Every Case ID is rendered with a clickable link (`[CASE-123](https://.../browse/CASE-123)` plus `Action.OpenUrl` with `row.ticketUrl` fallback), without breaking hyphens (`-`) in ticket keys.
- **Windows PowerShell 5.1 Serialization & Posting Fixes**
  - Fixed `Test-JsonMapping` so `ArrayList` collections are never misidentified as `PSCustomObject` (`Capacity`/`Count`/`IsFixedSize` leak).
  - Fixed `Add-JsonStringLiteral` `switch` fallthrough corrupting escaped quotes, backslashes, and newlines.
  - Fixed `Normalize-PostingValue` and `Get-Property` array-unrolling bugs that wrapped single-attachment envelopes incorrectly.

---

## Release Assets

When publishing this release on GitHub, attach:

1. **`Smart-Handover-v4.3.59-windows.zip`** — Ready-to-run Windows package (`Smart-Handover.cmd`, `start-smart-handover.ps1`, `README.md`, `RELEASE-NOTES.md`, and `Smart-Handover-v4.3.59/` runtime + browser extension + offline card verifier).
2. **Power Automate Flow `.zip`** (exported separately from Power Automate) — HTTP-triggered workflow that posts the Adaptive Card payload to your Teams channel.
3. **`SHA256SUMS.txt`** *(optional)* — SHA-256 checksum for `Smart-Handover-v4.3.59-windows.zip`.

---

## Upgrade & Rollback Notes

- Existing `%LOCALAPPDATA%\SmartHandover\settings.bin` (your DPAPI-encrypted webhook URL, preferences, and state) is preserved automatically during launch/sync.
- After upgrading, reload the unpacked browser extension from `%LOCALAPPDATA%\SmartHandover\app-4.3.59\browser-extension` in `edge://extensions` or `chrome://extensions` and verify the UI shows version `4.3.59`.
- **Rollback:** Stop Smart Handover, launch a previous `%LOCALAPPDATA%\SmartHandover\app-*` version, and reload its matching `browser-extension` folder.
