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
- **OneDrive HTML + Teams (Browser Full View, Standard Power Automate)**
  - Saves a lightweight, fast, responsive pure-CSS **Table & List** HTML report (`@media(max-width:780px)`, zero `<script>`) into your local OneDrive folder (`%OneDriveCommercial%\SmartHandover`) with SGT (`Asia/Singapore`, UTC+08:00) timestamps.
  - Embeds the Teams Adaptive Card JSON cleanly inside a single hidden HTML comment (`<!--SMART_HANDOVER_CARD_START:...:SMART_HANDOVER_CARD_END-->` with `--` escaped) so nothing leaks visibly onto the HTML page.
  - Uses a 4-step Standard M365 Power Automate flow (`When a file is created` → `Create share link` [View / Organization] → `Compose` via `triggerBody()` → `Post card in a chat or channel`) to post a compact summary card with clickable Case IDs and a **View all tickets** button.
- **Dual Table & List Views + In-App Full Viewer**
  - Removed the legacy Card layout dropdown from Configure.
  - Added an interactive in-app scrollable full viewer modal (**Table view** & **List view**) plus inline `Action.ToggleVisibility` **Table view** / **List view** switching in webhook cards.
- **SGT Timestamps, Colleague Follow-Up & Launcher Stability**
  - Standardized timestamps and window formatting to SGT (`Asia/Singapore`, UTC+08:00) across HTML reports and Colleague follow-up.
  - Added native HTML/Markdown table parsing in Colleague follow-up and cross-batch carryover filtering for multi-batch Jira AI replies.
  - Added stale `teams-cli` `desktop-connection.json` cleanup in `start-smart-handover.ps1` so Teams Desktop reconnects cleanly after Teams/Windows restarts.
- **Windows PowerShell 5.1 Serialization & Posting Fixes**
  - Fixed `Test-JsonMapping` so `ArrayList` collections are never misidentified as `PSCustomObject` (`Capacity`/`Count`/`IsFixedSize` leak).
  - Fixed `Add-JsonStringLiteral` `switch` fallthrough corrupting escaped quotes, backslashes, and newlines.
  - Fixed `Normalize-PostingValue` and `Get-Property` array-unrolling bugs that wrapped single-attachment envelopes incorrectly.

---

## Release Assets

When publishing this release on GitHub, attach:

1. **`Smart-Handover-v4.3.59-windows.zip`** — Ready-to-run Windows package (`Smart-Handover.cmd`, `start-smart-handover.ps1`, `README.md`, `RELEASE-NOTES.md`, and `Smart-Handover-v4.3.59/` runtime + browser extension + offline card verifier).
2. **`SHA256SUMS.txt`** — SHA-256 checksum for `Smart-Handover-v4.3.59-windows.zip`.
3. **Power Automate Flow `.zip`** *(exported separately from Power Automate)* — OneDrive HTML + Teams Standard flow and/or HTTP Webhook flow.

---

## Upgrade & Rollback Notes

- Existing `%LOCALAPPDATA%\SmartHandover\settings.bin` (your DPAPI-encrypted webhook URL, preferences, and state) is preserved automatically during launch/sync.
- After upgrading, reload the unpacked browser extension from `%LOCALAPPDATA%\SmartHandover\app-4.3.59\browser-extension` in `edge://extensions` or `chrome://extensions` and verify the UI shows version `4.3.59`.
- **Rollback:** Stop Smart Handover, launch a previous `%LOCALAPPDATA%\SmartHandover\app-*` version, and reload its matching `browser-extension` folder.
