# Smart Handover 4.3.59

Smart Handover is a Windows localhost app for Jira handovers and colleague follow-ups. The browser extension retrieves Jira evidence from the signed-in `*.atlassian.net` session, sends the bounded generation prompt to the **Jira Cloud for Microsoft Teams app** AI agent in its Teams 1:1 chat, validates the returned Case ID set, and imports the result into an editable preview.

## What changed in 4.3.59

- AI generation no longer opens or uses Atlassian Rovo Chat.
- The extension opens a minimized Teams web workspace, locates the **Jira** app 1:1 chat, verifies the Jira app identity, submits the correlated prompt, and captures only a schema-valid response after that prompt.
- The persistent Jira app chat is never deleted or cleared. Smart Handover closes only the minimized browser workspace it created.
- The Jira REST synchronization path is unchanged and continues to use the existing signed-in Atlassian browser session.
- The Windows PowerShell 5.1 card pipeline no longer calls incompatible `.Contains()` overloads. `Get-SafeProperty` returns one-item arrays without pipeline unrolling.
- The Teams webhook envelope is constructed with a literal `{"type":"message","attachments":[{` prefix. `attachments`, `body`, `items`, `columns`, `rows`, `cells`, and `actions` are always written with JSON array brackets.
- Collection implementation properties such as `Capacity`, `Count`, and `IsFixedSize` are rejected and cannot be emitted by the production serializer.

## Requirements

- Windows PowerShell 5.1 or later.
- Edge or Chrome with the unpacked Smart Handover extension.
- Signed in to Jira Cloud at `acloud-asia.atlassian.net` in the same browser profile.
- Signed in to Teams web in the same browser profile.
- The **Jira** app must be installed in Teams, connected to `acloud-asia.atlassian.net`, and its 1:1 **Chat** opened once. The chat should identify itself as the **Jira Cloud for Microsoft Teams app**.

The extension has no cookies permission and does not read or store passwords, cookies, access tokens, or Teams/Jira secrets. It relies on the browser's existing signed-in sessions.

## Install or upgrade

1. Close Smart Handover.
2. Run `Smart-Handover-Windows-Run-Once-v4.3.59.cmd`.
3. Do **not** delete `%LOCALAPPDATA%\SmartHandover\settings.bin` or older `app-*` folders.
4. In `edge://extensions` or `chrome://extensions`, enable Developer mode.
5. Remove the old unpacked Smart Handover extension entry, then choose **Load unpacked** and select:

   `%LOCALAPPDATA%\SmartHandover\app-4.3.59\browser-extension`

6. Reload Smart Handover and confirm the app and extension both show **4.3.59**.
7. In Teams web, open **Jira > Chat** once and confirm it is connected to `acloud-asia.atlassian.net`.

No Microsoft 365 administrator role is required. The impact is a local app restart, browser-extension reload, and one minimized Teams web popup during generation. Changes are immediate after reload.

## Mandatory offline verification

Run before testing any webhook post:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\SmartHandover\app-4.3.59\verify-teams-card.ps1"
```

Continue only when every case is `PASS`, each positive JSON preview begins with `{"type":"message","attachments":[{`, and the final line is:

`PASS - every case passed.`

This verifier uses no network and reads no webhook URL.

## Normal workflow

1. Open Smart Handover and choose **My handover** or **Colleague follow-up**.
2. Select **Generate with Jira AI** or **Generate follow-up**.
3. Smart Handover synchronizes Jira first, then opens the minimized Teams web workspace and uses the Jira app 1:1 chat.
4. A result is accepted only when it contains exactly the expected Case IDs and required columns. Prompt echoes, stale messages, missing IDs, duplicate IDs, and unknown IDs are rejected.
5. Review and edit the imported preview. Main handovers can be posted through the saved HTTP flow or Teams webhook; colleague follow-up remains copy-only.

If the Jira chat cannot be located, open `https://teams.microsoft.com/v2/` in the same browser profile, open **Jira > Chat**, verify the connection, and retry. Smart Handover does not automate Teams desktop; the extension works with Teams web.

## Teams webhook verification

After the offline verifier passes:

1. Open **Configure** and confirm **Posting self-check: OK** and **URL integrity: OK**.
2. Run **Send test message** for Stacked, then Table.
3. Post a one-ticket real handover in each layout.
4. If any post fails, immediately use **Copy diagnostics** and redact tenant, user, ticket, and webhook data before sharing.

The signed webhook URL used in earlier troubleshooting was exposed. Rotate or recreate it before real posting and never include the replacement in diagnostics.

## Rollback

Close 4.3.59, start the prior `app-*` folder or installer, and reload that version's extension folder. `settings.bin`, tickets, accepted drafts, Jira configuration, and older app folders are preserved.

## Author

Smart Handover v4.3.59 by Ocean Nguyen (ocean.nguyen@acloud.asia).
