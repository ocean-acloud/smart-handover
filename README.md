# Smart Handover (`v4.3.59`)

Smart Handover is a local Windows application for generating and posting Jira shift handovers and colleague follow-ups directly into Microsoft Teams.

It syncs Jira tickets through your already signed-in browser session, sends structured generation prompts to the **Jira Cloud for Microsoft Teams** 1:1 chat headlessly through your local **Microsoft Teams Desktop** app (powered by [`rvben/teams-cli`](https://github.com/rvben/teams-cli)), validates every returned Case ID and column, renders an editable preview with both **Table** and **List** views, and publishes Adaptive Cards + responsive HTML reports to Microsoft Teams.

---

## Why This Architecture?

- **No slow Teams web popups:** Generation runs headlessly against your existing Teams Desktop session instead of opening `teams.microsoft.com/v2/` tabs.
- **Zero OAuth / Zero Entra ID alerts:** Locked strictly to local Teams Desktop mode (`--backend desktop --desktop-client native --desktop-account work-school --allow-send --no-login`). No Microsoft Graph API, no Azure/Entra app registration, no device-code login, and no browser cookie extraction.
- **One-click fail-fast launcher (`Smart-Handover.cmd`):** Automatically downloads `rvben/teams-cli` (`v0.2.11`) if missing, connects Teams Desktop, syncs the runtime into `%LOCALAPPDATA%\SmartHandover\app-4.3.59`, runs PowerShell syntax & offline Adaptive Card verification, starts the localhost server, and guides first-time users through Jira chat initialization.
- **Dual Table & List views + In-App Full Viewer:** Every handover card provides both **Table view** and **List view** (no layout selector needed in Configure), plus clickable Jira Case IDs (`[CASE-123](https://.../browse/CASE-123)`) and a scrollable in-app full viewer popup inside Smart Handover.
- **OneDrive HTML + Teams (Recommended, Standard M365 license):** Saves a lightweight, responsive pure-CSS Table & List HTML page (`@media(max-width:780px)`, zero `<script>`) to `%OneDriveCommercial%\SmartHandover` with SGT (`Asia/Singapore`, UTC+08:00) timestamps. A 4-step Standard Power Automate flow shares the file with your organization and posts a compact Teams summary card with clickable Case IDs and a **View all tickets** button.
- **Reliable Jira Cloud reply capture:** Captures baseline message IDs and a timestamp floor before sending, polls for updates, ignores user/echo/thinking/deleted/SWIFT.1 notification messages, preserves Jira Cloud's raw HTML `<table>` replies, waits for 2 consecutive stable polls, compacts/batches prompts safely under Teams' 28,000-character limit, and verifies all expected Case IDs before updating the preview.
- **Local-only data & DPAPI encryption:** Runs strictly on `http://127.0.0.1:4317/`. Webhook URLs and local preferences are encrypted at rest for the current Windows user in `%LOCALAPPDATA%\SmartHandover\settings.bin`.

---

## Architecture

```text
+-------------------------------------------------------------------+
| Microsoft Edge / Chrome (Signed in to *.atlassian.net)            |
|  └─ Smart Handover Unpacked Extension                             |
|       └─ Syncs Jira tickets / activity via existing session       |
+---------------------------------+---------------------------------+
                                  | http://127.0.0.1:4317
                                  v
+-------------------------------------------------------------------+
| Smart Handover Local App (Windows PowerShell 5.1 + React UI)      |
|  ├─ Calls local teams.exe (rvben/teams-cli, desktop backend)      |
|  │    └─ Sends prompt & reads reply in Jira Cloud 1:1 Teams chat  |
|  ├─ Validates Case IDs, parses HTML/JSON rows, builds preview     |
|  └─ Builds compact Adaptive Cards + responsive pure-CSS HTML     |
+---------------------------------+---------------------------------+
                                  | OneDrive Sync (Standard PA) OR Webhook POST
                                  v
+-------------------------------------------------------------------+
| Power Automate Flow                                               |
|  ├─ Option A (Recommended, Standard): OneDrive HTML + Share Link  |
|  │    -> Extracts hidden card comment -> Posts card to Teams      |
|  └─ Option B: Instant HTTP Webhook -> Posts Adaptive Card         |
+-------------------------------------------------------------------+
```

---

## Prerequisites

- **Windows 10 / 11** with **Windows PowerShell 5.1** (and built-in `tar.exe` for automatic `teams-cli` extraction).
- **Microsoft Edge or Google Chrome** signed in to your Jira Cloud site (for example, `https://acloud-asia.atlassian.net`).
- **Microsoft Teams Desktop** (`ms-teams.exe`) installed and signed in to your **Work or School** account, with the **Jira Cloud** app available.

---

## Quick Start

### 1. Get the app
- **Recommended:** Download `Smart-Handover-v4.3.59-windows.zip` from the [GitHub Releases](https://github.com/ocean-acloud/smart-handover/releases) page and extract it to a folder (for example `C:\Tools\Smart-Handover`).
- **Or from source:** Clone this repository.

### 2. Launch with one click
Double-click [`Smart-Handover.cmd`](Smart-Handover.cmd) (runs [`start-smart-handover.ps1`](start-smart-handover.ps1)).

On first run, the launcher will automatically:
1. Download `rvben/teams-cli` `v0.2.11` (`teams.exe`) into `%LOCALAPPDATA%\SmartHandover\bin\`.
2. Configure a local writable Teams Desktop profile (`desktop`, `native`, `work-school`, `--no-login`).
3. Connect to your running Teams Desktop session (`teams desktop connect --desktop-client native` — Teams Desktop will prompt once to restart).
4. Sync app files to `%LOCALAPPDATA%\SmartHandover\app-4.3.59` (preserving any existing `settings.bin`).
5. Run PowerShell parser checks + `verify-teams-card.ps1` offline card checks.
6. Start the server on `http://127.0.0.1:4317/` and check for your Jira Cloud 1:1 chat.

> If any check fails, startup stops immediately and reports the exact error message.

### 3. One-time Jira Cloud 1:1 chat setup (first run per user)
If you have never chatted with the **Jira Cloud** bot in Teams before:
1. Open **Microsoft Teams Desktop** → **Apps** → **Jira Cloud** → **Chat**.
2. Click **Accept** / **Allow** if prompted (and connect your Jira Cloud site if asked).
3. Send `hi` once in that 1:1 chat so the conversation thread exists.
4. Return to the launcher console and press **Enter** (or click **Re-check Jira chat** in the web UI).

### 4. Load the unpacked browser extension
1. Open `edge://extensions` or `chrome://extensions`.
2. Turn on **Developer mode**.
3. If an older Smart Handover extension is installed, remove it first.
4. Click **Load unpacked** and select:
   ```text
   %LOCALAPPDATA%\SmartHandover\app-4.3.59\browser-extension
   ```
5. Reload Smart Handover (`http://127.0.0.1:4317/`) and verify the header shows **Extension ready**.

### 5. Configure Teams posting (OneDrive HTML or Webhook)

#### Option A: OneDrive HTML + Teams (Recommended, Standard M365 license)
1. Open **Configure** in Smart Handover, select **OneDrive HTML + Teams (browser full view)**, and confirm your OneDrive folder (defaults to `%OneDriveCommercial%\SmartHandover`).
2. Create a 4-step **Standard** Power Automate automated cloud flow:
   - **Step 1 — `OneDrive for Business` → When a file is created**
     - Folder: `/SmartHandover`
     - Infer Content Type: `No` (either setting works; the Compose expression below handles both raw text and base64 `$content`).
   - **Step 2 — `OneDrive for Business` → Create share link**
     - File: `x-ms-file-id` from trigger
     - Link type: `View`
     - Link scope: `Organization`
   - **Step 3 — `Data Operation` → Compose**
     - Paste this 1-line expression to extract the hidden single-comment Adaptive Card JSON (`<!--SMART_HANDOVER_CARD_START:...:SMART_HANDOVER_CARD_END-->`) and inject the org share URL:
       ```text
       replace(split(split(if(contains(string(triggerBody()),'"$content"'),base64ToString(triggerBody()?['$content']),string(triggerBody())),'<!--SMART_HANDOVER_CARD_START:')[1],':SMART_HANDOVER_CARD_END-->')[0],'__ONEDRIVE_VIEW_URL__',outputs('Create_share_link')?['body/WebUrl'])
       ```
   - **Step 4 — `Microsoft Teams` → Post card in a chat or channel**
     - Adaptive Card: Outputs of **Compose**.
3. Click **Send test message** in Smart Handover to verify the HTML lands in OneDrive and posts a compact Teams card with clickable Case IDs and a **View all tickets** button.

#### Option B: Power Automate HTTP Webhook (Teams-only card with inline Table/List toggle)
1. Import the HTTP webhook Power Automate flow `.zip` from the GitHub Release into Power Automate and copy its HTTP POST trigger URL.
2. Open **Configure** in Smart Handover, select the HTTP webhook mode, paste the URL, and click **Save**.
3. Confirm **Posting self-check: OK** and **URL integrity: OK**, then test with **Send test message**.

---

## Daily Workflow

1. **My handover**
   - Select your date/contribution window and click **Generate with Jira AI**.
   - Smart Handover syncs recent Jira tickets via the browser extension, prompts the Jira Cloud bot headlessly via Teams Desktop, verifies all expected Case IDs, and populates the editable handover table.
   - Review/edit **Current Action**, **Next Action**, and **Pending On**, preview the full scrollable **Table view** / **List view** popup, then click **Post to Teams**.
2. **User's tickets**
   - Browse and verify your synced Jira tickets and evidence before generation.
3. **Colleague follow-up**
   - Pull colleague tickets for a handoff window (displayed in SGT `Asia/Singapore`), generate a structured follow-up summary with Jira AI, and copy the clean summary.

---

## Offline Verification & Local Development

### Verify Adaptive Card serialization (no network required)
```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\SmartHandover\app-4.3.59\verify-teams-card.ps1"
```
Expected final line:
```text
PASS - every case passed.
```

### Rebuild the frontend bundle (contributors only)
The repository already commits built frontend assets in `Smart-Handover-v4.3.59/dist/`. To modify React/TypeScript sources and rebuild:
```powershell
cd Smart-Handover-v4.3.59
npm ci
npm run build
```

---

## Troubleshooting

- **`No Jira Cloud 1:1 chat found`:** Open Microsoft Teams Desktop → **Apps** → **Jira Cloud** → **Chat**, accept permissions, send `hi` once, then click **Re-check Jira chat** (or restart `Smart-Handover.cmd`).
- **`Teams CLI desktop endpoint is not ready`:** Make sure **Microsoft Teams Desktop** (`ms-teams.exe`) is running and signed in to your Work or School account, then run `Smart-Handover.cmd` again and confirm `y` when `teams desktop connect` asks to restart Teams.
- **`Update the browser extension` warning:** Ensure the loaded unpacked folder is `%LOCALAPPDATA%\SmartHandover\app-4.3.59\browser-extension` matching version `4.3.59`.
- **Webhook post failure:** Open **Configure** to inspect **Posting self-check** and **URL integrity**, click **Copy diagnostics**, and always redact personal/tenant/webhook secrets before sharing.

---

## Security & Privacy

- Never commit or share `%LOCALAPPDATA%\SmartHandover\settings.bin` or Power Automate webhook URLs (`sig=...`).
- No Graph tokens, cookies, or credentials are read or transmitted by this tool; Jira API sync runs inside your signed-in browser tab, and Teams messaging goes strictly through your local Teams Desktop client.

---

## Credits

- Created by **Ocean Nguyen** (`ocean.nguyen@acloud.asia`).
- Teams Desktop CLI integration powered by [`rvben/teams-cli`](https://github.com/rvben/teams-cli).
