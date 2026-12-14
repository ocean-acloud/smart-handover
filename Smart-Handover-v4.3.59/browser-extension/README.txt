SMART HANDOVER BRIDGE 4.3.59

INSTALL / UPGRADE
1. Run Smart-Handover-Windows-Run-Once-v4.3.59.cmd.
2. Open edge://extensions or chrome://extensions and enable Developer mode.
3. Remove the old unpacked Smart Handover extension entry.
4. Select Load unpacked and choose:
   %LOCALAPPDATA%\SmartHandover\app-4.3.59\browser-extension
5. Reload Smart Handover and confirm app and extension version 4.3.59.

JIRA AI IN TEAMS PREREQUISITE
- Sign in to Teams web in the same Edge/Chrome profile.
- Open the Jira app 1:1 Chat once.
- Confirm the chat identifies itself as the Jira Cloud for Microsoft Teams app and is connected to acloud-asia.atlassian.net.
- Smart Handover automates Teams web, not the Teams desktop client.

CURRENT GENERATION PATH
- Jira evidence is retrieved directly from acloud-asia.atlassian.net with the browser's existing Jira session.
- Generation opens https://teams.microsoft.com/v2/ in a minimized request-owned popup.
- jira-ai-response-parser.js and jira-teams-content.js locate the Jira app chat, submit one correlated prompt, and accept only a stable response with the exact expected Case IDs.
- The persistent Jira app chat is never deleted or cleared. Only the minimized popup is closed.
- rovo-content.js and rovo-response-parser.js are legacy source files and are not declared in the manifest or injected by 4.3.59.

PERMISSIONS AND DATA
- Required hosts: localhost, *.atlassian.net, teams.microsoft.com, and teams.cloud.microsoft.
- Required extension permissions: tabs, windows, storage, alarms, and scripting.
- There is no cookies permission. The extension does not extract or persist cookies, passwords, access tokens, prompts after submission, or accepted response content after acknowledgment.

TROUBLESHOOTING
- jira-chat-not-found: open Teams web, select Jira > Chat, verify the connection, then retry.
- sign-in-required: complete Teams web or Jira sign-in in the same browser profile.
- composer-not-found: confirm you are in the Jira app Chat, not an Activity notification or app configuration page.
- prompt-not-inserted / send-not-confirmed: keep the minimized workspace open and copy diagnostics from Smart Handover.
- Never paste passwords, tokens, the signed webhook URL, or unredacted tenant/user/ticket data into diagnostics.

Author: Ocean Nguyen <ocean.nguyen@acloud.asia>
