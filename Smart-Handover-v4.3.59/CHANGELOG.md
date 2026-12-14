# Changelog

## 4.3.59

- Switches main-handover and colleague-follow-up generation from Atlassian Rovo Chat to the Jira Cloud for Microsoft Teams app AI agent in its Teams web 1:1 chat, connected to `acloud-asia.atlassian.net`.
- Adds a Teams-web content bridge and response parser, exact Jira-chat identity checks, correlated prompt submission, stable schema validation, and request-owned minimized workspace closure without deleting the persistent Jira app chat.
- Fixes Windows PowerShell 5.1 `Get-SafeProperty` array(1) unrolling for Hashtable, OrderedDictionary, and PSCustomObject by returning values as one pipeline object.
- Removes all dictionary and generic-collection `.Contains()` calls from the Teams-card pipeline, eliminating the observed overload crash.
- Keeps the Teams message envelope literal prefix `{"type":"message","attachments":[{`, preserves every card list as an array, and blocks `Capacity`, `Count`, and `IsFixedSize` leakage.
- Adds direct literal-wire, final parsed-shape, and negative-regression checks to the offline verifier.
- Preserves settings, tickets, accepted drafts, Jira synchronization, posting layouts, trusted Jira links, UTF-8 transport, and rollback.

## 4.3.54
- Fixes the v4.3.53 pre-send regression where a valid final card could be rejected locally with `The Teams webhook payload must contain one Adaptive Card attachment` before any request was sent.
- Removes shape decisions based on the pre-serialization object. The validator now serializes first, parses the exact final wire JSON with an array-preserving parser on Windows PowerShell 5.1, and validates that parsed result: `attachments` must be `array(1)`, `contentType` must be `application/vnd.microsoft.card.adaptive`, `content` must be an object, and `body` must be a non-empty array.
- Makes dictionary-safe, case-insensitive property access preserve one-item arrays for Hashtable, ordered dictionary / `OrderedDictionary`, and `PSCustomObject` inputs.
- Validation failures report the observed JSON shape, such as `attachments: missing`, `attachments: object`, or `attachments: array(0)`, plus a content-free `cardShape` outline containing paths and types/counts only.
- Adds `verify-teams-card.ps1`, an offline Windows verification tool that loads the packaged builder, serializer, and validator; checks the self-check card plus one-ticket and three-ticket Stacked/Table handovers; verifies every app list property is a JSON array; and covers the exact v4.3.53 failure and all three property-container types without reading a webhook URL or using the network.
- Adds final-wire, dictionary, singleton-list, and diagnostic regressions while preserving array-safe serialization, greeting placeholders, layouts, trusted clickable links, UTF-8 posting, URL integrity, the extension-path Copy button, centered controls/headers, Ocean Nguyen authorship, and Rovo capture/cleanup.

## 4.3.53
- Fixes the confirmed Windows PowerShell 5.1 singleton-array regression that caused Power Automate to return `TriggerInputSchemaMismatch` with `Expected Array but got Object`. The affected machine (Windows PowerShell 5.1.26100.7920) reproduced the cause directly: `@(@{a=1}) | ConvertTo-Json -Compress` emitted `{"a":1}` instead of an array.
- Replaces `ConvertTo-Json` for Adaptive Card and Teams message-envelope wire output with a small deterministic serializer. It normalizes strings, escapes JSON itself to ASCII-safe `\uXXXX` (including UTF-16 surrogate pairs), writes UTF-8 bytes without a BOM, and always emits `attachments`, `body`, `items`, `columns`, `rows`, `cells`, and `actions` as arrays—even when each contains exactly one item.
- Adds a strict final-JSON shape check before any network request. It validates the message envelope and recursively validates list-typed properties, returning a precise local path such as `attachments[0].content.body[3].items` rather than sending a malformed request.
- Adds `cardShape` to Copy diagnostics. The outline contains only property paths and JSON types; it never includes text, URLs, ticket keys, or handover content. Failure detail now allows up to 600 characters and adds an explicit truncation marker containing the original character count.
- Makes the startup/Configure self-check build and serialize a real nested Adaptive Card with one item in every list level: attachment, body, container items, ColumnSet columns, Table columns/rows, row cells, cell items, and ActionSet actions. Test message, real Stacked/Table posts, ColumnSet fallback, simple retry, isolation probes, and split messages continue through the same final validator, serializer, and send function.
- Adds strict-mock regressions that return the same `TriggerInputSchemaMismatch` 400 for the v4.3.52 collapsed object, then accept the corrected singleton-list wire JSON. Production-builder regressions cover one ticket, one item per container, and a one-row table. The optional PowerShell harness reproduces the exact pipeline-collapse command and checks every singleton list token when PowerShell is available.
- Preserves the greeting placeholders, Stacked/Table layouts, trusted clickable Jira links, URL integrity, ASCII-safe UTF-8 transport, full response capture, resolved extension-path Copy control, centered controls/headers, Ocean Nguyen authorship, and Rovo capture/cleanup.

## 4.3.52
- Fixes the v4.3.51 posting blocker `Cannot overwrite variable Host because it is read-only or constant`. PowerShell variable names are case-insensitive, so the transport diagnostic local `$host` collided with the read-only automatic `$Host`; it is now `$uriHost`. All packaged PowerShell is statically checked for assignments, parameters, foreach variables, reference targets, and out/error variables that collide with automatic, constant, read-only, or preference variables.
- Adds a build-time scanner for every `.ps1`, the launcher's encoded PowerShell, and PowerShell inside the CMD payload. Packaging fails on any case-insensitive reserved-variable write. When `pwsh` or Windows PowerShell exists, an additional parser and local-loopback send integration runs; otherwise the verification report explicitly records that the runtime check was not run.
- Adds a first-launch and Configure-save posting self-check. A strict local loopback listener exercises the same `Invoke-WebRequest`, original URL string handling, headers, ASCII-safe UTF-8 byte body, envelope, and diagnostics code without contacting Teams. Configure shows **Posting self-check: OK** or the exact redacted PowerShell exception, script, line number, and source line; Copy diagnostics includes the same block.
- Returns a complete non-null `postingFailure` object for client validation errors, PowerShell validation errors, transport errors, and unexpected server exceptions. The UI shows the HTTP status, bounded redacted response detail, and an expandable full block. Send exceptions include the exact redacted exception message, script name, line number, and script line.
- Makes Send test and real posts call one shared `Invoke-TeamsCardSet` loop, which calls the same URL, validator, final ASCII JSON bytes, `Invoke-WebRequest` function, content type, TLS, and Expect setting. Tests with a real draft use the real greeting, rows, layout, links, size splitting, and content.
- Adds the click-only **Post a minimal version of this handover** recovery after a first-message failure. It posts the same greeting and rows with Adaptive Card 1.3, no `msteams.width`, no `selectAction`, and trusted markdown Jira links retained, then records whether it succeeded.
- Replaces every in-app browser-extension path with the server-resolved absolute Windows folder such as `C:\Users\<user>\AppData\Local\SmartHandover\app-4.3.53\browser-extension`. Each setup/status location has a same-style **Copy** button with a brief **Copied** confirmation; no environment variables, JSON escapes, URL encoding, or malformed backslashes are shown.
- Adds strict real-handover regressions for Stacked and Table layouts with accents, Vietnamese, CJK, emoji, non-breaking spaces, curly quotes, long text, many tickets, splitting, and final-wire validation. Teams transport, URL integrity, centered controls, Ocean Nguyen authorship, trusted Jira links, and Rovo capture/cleanup remain unchanged.

## 4.3.51
- Replaces the Teams webhook `HttpWebRequest` transport with the exact Windows PowerShell call proven against the real Power Automate endpoint: `Invoke-WebRequest -Uri <original string> -Method Post -ContentType 'application/json; charset=utf-8' -Body <UTF-8 byte[]> -UseBasicParsing`. The app forces TLS 1.2, disables `Expect: 100-continue`, adds no custom headers, and restores the process-wide network settings afterward.
- Preserves the saved webhook URL byte-for-byte. Saving rejects whitespace, hidden controls, and unexpected truncation; DPAPI protect/unprotect is verified by comparing length and SHA-256 metadata without exposing the URL or hash. Configure shows **URL integrity: OK**, and Copy diagnostics includes only safe integrity booleans and lengths.
- Traverses wrapped exceptions to the underlying `WebException`, reads its response stream as UTF-8, records a nonzero HTTP status for HTTP failures, and returns the first 300 redacted response characters. HTTP 400 errors explicitly explain that the gateway rejected the request before a flow run was created.
- Adds safe transport diagnostics for scheme, host, path length, percent-escape round-trip, method, content type, TLS, Expect behavior, request implementation, and Windows PowerShell version.
- Makes **Send test message**, real posts, simple-card retries, and click-only rejection probes use the same validator, ASCII-safe UTF-8 bytes, saved URL, and send function.
- Adds **Find what Teams rejects** after a failure. It posts marked, content-free cards sequentially and stops at the first rejection; envelope variants, greeting blocks, markdown links, `Action.OpenUrl`, full width, full Stacked, and optional Table 1.5 are covered. It can save an explicit compatibility setting; no automatic downgrade occurs.
- Keeps the v4.3.50 UTF-8 normalization, ASCII `\uXXXX` wire format, Handover-only posted branding, trusted clickable Jira links in every layout, per-user ticket banner, simplified other-user view, centered controls, Ocean Nguyen authorship footer, and Rovo capture/cleanup behavior.

## 4.3.49
- Fixes the handover-count banner so it is derived from the active persisted scope instead of a global cache. My handover follows the displayed draft rows (including delete, undo, Clear, refresh, restart, and empty drafts); each assignee-email scope follows only that user's displayed synchronized tickets.
- Makes **User's tickets** a clean read-only ticket list with trusted Jira links, the active-scope count, **Refresh**, and **Clear**. Generate/Rovo, Preview, Copy, review, Configure, and Post to Teams are rendered only in **My handover** and restore with the saved own draft when switching back.
- Preserves a saved **Teams webhook** posting mode during upgrade and makes Stacked cards declare Adaptive Card 1.4 while Table cards declare the required 1.5. Invalid controls, empty attachment content, version/element mismatches, and the 24 KiB per-message limit are validated before sending.
- Makes **Send test message** use the same card builder, greeting, layout, version, rows, split behavior, and server send loop as a real post.
- Captures a redacted first-300-character response detail for non-2xx posting failures and exposes content-free posting diagnostics: mode, layout, card version, serialized bytes, element count, message count/index, already-posted count, HTTP status, full-width hint, and retry type. The webhook URL and handover text are never included.
- Adds an explicit **Retry with simple card** action only after an HTTP 400 rejects the first message. It never retries automatically; the compatibility card uses Adaptive Card 1.3, plain TextBlocks, Stacked content, no Table, and no `msteams.width` property.
- Adds v4.3.49 regressions for active-scope switching and persistence, delete/undo/Clear counts, list-only other-user controls, mode migration, both card layouts and versions, rejected Table versions, null content, size overflow/splitting, greeting control sanitization, redaction, exact test posting, and simple-card retry.

## 4.3.48
- Adds a configurable greeting inside the main Teams webhook Adaptive Card. The multi-line template supports `{time}`, `{date}`, `{name}`, `{count}`, `{tz}`, and `{generatedAt}`; Singapore (`Asia/Singapore`, SGT) is the default, with a bounded list of IANA zones.
- Formats `{time}` when **Post to Teams** is clicked and formats `{generatedAt}` from the persisted Rovo import timestamp. IANA formatting handles date boundaries and daylight saving. The template, time zone, and card layout persist in the DPAPI-protected settings and browser state, with **Reset card defaults** available in Configure.
- Adds **Stacked** (default) and **Table** card layouts. Stacked cards use one separated ticket container with a trusted bold Case ID link and wrapped Current / Next / Pending on lines. Table retains the Adaptive Card Table and ColumnSet fallback with narrower 1:3:3:1 columns, small wrapped text, and centered headers.
- Adds `msteams: {"width":"Full"}` to both layouts. Large handovers remain below the conservative 24 KiB limit, split into numbered messages, and repeat the greeting only on the first message.
- Adds live Configure and review previews, includes greeting and layout in the review gate and test message, and keeps Colleague follow-up and HTTP-flow behavior unchanged.
- Adds regressions for placeholders, SGT and UTC+7 midnight boundaries, line breaks, JSON/Markdown safety, length and card-size limits, both layout structures, trusted links, splitting, full-width hints, persistence, test messages, and generated timestamps.

## 4.3.47
- Adds **Teams webhook** posting for the standard-licence Teams Workflows trigger **When a Teams webhook request is received**, while preserving the existing **HTTP flow** posting contract.
- Adds a clear posting-mode selector and a saved-URL status. The URL remains DPAPI-protected, is never returned by `/api/state`, never displayed in full, and is excluded from copied and server diagnostics.
- Sends Teams webhook handovers as the required `message` envelope with one Adaptive Card attachment. The card uses an Adaptive Card 1.5 `Table` with a bold header and one row per ticket, plus a `ColumnSet` fallback. Case links are rebuilt only from synchronized trusted Jira URLs; action text is never sent as raw HTML.
- Keeps each webhook request below a conservative 24 KiB application limit (and enforces the Teams 28 KiB ceiling server-side). Large handovers are split into numbered messages; unusually long cells are truncated with a visible note.
- Adds **Send test message**, which posts a small content-free test card and reports the HTTP status or a short redacted failure.
- Adds executable regressions for the webhook envelope, table and fallback rendering, trusted links, size splitting/truncation, test message, review gate, HTTP-flow compatibility, DPAPI persistence, and URL redaction.

## 4.3.46
- Fixes the shared action-button layout that left a hidden 16 px spinner slot and 8 px gap beside every idle label, visibly shifting labels such as **Copy diagnostics** away from the button center.
- Gives every idle button a label-only centered layer with no spinner slot or gap. Busy buttons center the spinner and label together as one inline group and keep the same shared 38 px height, padding, font size, radius, and minimum width in every variant.
- Keeps idle and busy dimensions identical through an invisible busy-width measurement layer rather than an empty slot beside the visible idle label. The spinner remains inline and cannot overlap the label.
- Expands the executable browser geometry regression from representative actions to all 28 shared action usages across My handover, User's tickets, Colleague follow-up, and global/configuration actions. The test explicitly covers **Copy diagnostics**, requires idle left/right label gaps to differ by at most 1 px, rejects an idle spinner slot, rejects busy spinner/label intersection, and requires identical idle/busy dimensions.
- Preserves the v4.3.45 missing-ticket discovery and paging fix, performance guards, Ocean Nguyen authorship, Rovo capture/acknowledgment/cleanup, centered table headers, atomic Clear, trusted links, and rich clipboard output.

## 4.3.45
- Removes the Jira discovery `updated` upper bound from the colleague relation and all three contribution searches. Discovery now uses only the selected start minus 36 hours; exact UTC instants are filtered in code, so later updates by other people cannot hide in-range contributions.
- Exhausts enhanced-search, comment, worklog, and changelog pagination without silent ticket caps or oldest-first comment early-stop. Repeated Jira continuation tokens fail visibly instead of truncating results.
- Adds content-free diagnostics for discovered tickets updated after the exact range end and per-stage exclusions: discovery bound, comment scan stopped early, no authored contribution, and authored contribution outside the exact range.
- Adds the 28-discovered-ticket Dang DOAN fixture: all 7 eligible tickets, 9 comments, 2 transitions, and 2 changelog entries are identical for 27 November only, 26–28 November, and 25–29 November. Also covers a current-user comment on the final page after 50 older comments and UTC+7/+0800 midnight instants.
- Uses a five-minute, 32-entry in-memory LRU identity/account cache and exhausts Jira search pages without an arbitrary ten-page cap.
- Lazy-loads the custom calendar into a local code-split chunk while retaining the single local page and no external runtime dependency.
- Replaces absolute busy spinners with one shared inline-flex button layout. Every app button reserves a 16 px spinner slot with an 8 px gap, stable 38 px height, readable light/dark disabled contrast, no label overlap, no layout jump, live busy status, and reduced-motion support.
- Adds packaged browser regressions for busy-button geometry and performance budgets, while preserving the simplified UI, centered headers, shared action sizing, atomic Clear, rich Copy, trusted links, persisted state, Ocean Nguyen authorship, Rovo capture, acknowledgment, and cleanup.

## 4.3.44
- Fixes the v4.3.43 custom-range split-brain bug: the calendar returned `startLocal`/`endLocal`, while the parent spread those values into a state object that only read `customStartLocal`/`customEndLocal`. The visible calendar draft changed, but synchronization retained the rolling timestamps.
- Replaces that mismatch with one canonical contribution-window object (`mode`, UTC `start`, UTC `end`, and `timeZone`) used by UI summary, persistence, autosync, extension transport, Jira query construction, eligibility filtering, and diagnostics. Existing v4.3.43 local-time state is migrated once.
- Adds selected range, effective range, `rangesMatch`, and the safe query window to content-free diagnostics. A visible one-line warning with Copy diagnostics appears if selected and effective ranges ever differ.
- Uses the selected custom start minus 36 hours and selected custom end plus 36 hours (capped at now) for Jira discovery, while all eligibility and updated-inside-window counts use the exact selected boundaries.
- Makes the completed calendar state read **Range set**, automatically switches/applies custom mode, closes the calendar after a valid second click, and automatically reevaluates the active colleague without replacing the previous result until success.
- Radically reduces visible text in Colleague follow-up and User's tickets: compact labels, one range row, collapsed calendar and Details sections, shorter empty/status states, quiet secondary actions, and no repeated guidance paragraphs.
- Adds the exact copied-diagnostics reproduction, real calendar DOM clicks for 26–28 November and a range ending today, persisted refresh/restart coverage, visible-word ceilings, and a headless packaged app-plus-unpacked-extension integration test against the real production bundles.
- Preserves centered headers, shared button dimensions, atomic Clear, follow-up rich Copy, Ocean Nguyen authorship, accessible keyboard calendar behavior, themes, Rovo capture, and cleanup.

## 4.3.43
- Fixes custom-range follow-up discovery by passing the applied range through every Jira evaluation, converting JQL wall times to the signed-in Jira user's time zone, adding a 36-hour safe search margin, and filtering comment, worklog, and changelog timestamps precisely by instant in code.
- Removes the incorrect `updated <= range end` and post-search `ticket.updated inside range` gates. Tickets updated after the selected end remain candidates when they contain in-range attributable activity.
- Makes valid calendar and time changes apply automatically and trigger a fresh evaluation. A successful changed-range evaluation atomically replaces the eligible set and discards stale generated output; a failed evaluation leaves the previous result untouched. The applied range remains persisted across refresh.
- Removes Apply and Cancel from the calendar. Its only action is **Reset to last 24 hours**; validation stays inline and date/time controls remain keyboard accessible.
- Shows the effective range as exact UTC+07:00 start/end values. **Why nothing?** now includes the exact safe Jira query window, tickets found, and only the signed-in user's in-range comment, worklog, and change counts.
- Defines one shared action-button size contract for height, padding, font size, radius, and minimum width across tabs and variants. Button rows wrap without shrinking and spinners are absolutely positioned to prevent size jumps.
- Adds fixed-date, today-end, UTC+7/UTC+8 midnight, stale-result, and computed-button-size regressions while preserving centered headers, rich follow-up Copy, atomic Clear, Ocean Nguyen authorship, and request-owned Rovo capture and cleanup.

## 4.3.42
- Fixes the custom contribution calendar being coupled to the global processing lock. Date and time selection remains available during unrelated processing and is paused only while the active Jira fetch is running.
- Uses the calendar as the only date chooser, with two time-only inputs, two-click/reverse-order/single-day selection, hover preview, keyboard navigation, today support, and persisted UTC+7 conversion.

## 4.3.41
- Fixes the remaining per-colleague Clear restoration path. Clearing a colleague now deletes the saved colleague profile itself—including synchronized tickets, eligibility evidence, generated result, greeting/cell edits, legacy follow-up scope, selected email, pending autosave, retained extension payload, and matching server draft—instead of leaving an empty saved key that auto-synchronized again after refresh. **Clear all** removes every saved colleague profile while preserving Jira and Power Automate configuration.
- Rebases a Clear from the submitted UI snapshot when its state version is current, but uses the newer server snapshot when the client is stale. This preserves unrelated colleague edits that have not reached the delayed autosave without allowing an old client to overwrite a newer tombstone.
- Exposes the exact Clear stage in the UI and content-free Copy diagnostics. Stages cover client cancellation, server request/commit, browser storage cleanup, extension tombstone, completion, and any committed cleanup warning; no ticket content is included.
- Adds a persistent contribution-window mode. The default remains a rolling last 24 hours ending at synchronization time. **Custom range** uses a self-contained shadcn-like date-range calendar with start/end time fields, keyboard date navigation, light/dark styling, no CDN, and no new runtime dependency. Dates are interpreted as Ho Chi Minh local time (`Asia/Ho_Chi_Minh`, UTC+7), validated as start-before-end and not-future, shown as one exact resolved line, and can be reset with **Return to last 24 hours**.
- Applies the resolved start and end to colleague eligibility, comment/worklog/changelog filtering, and all follow-up Jira searches (`updated >=` and `updated <=`; status changes use `AFTER` and `BEFORE`). Generating does not change the chosen mode or custom range, and schema-4 state restores it after refresh/restart.
- Centers every table header in the handover and User's tickets previews, other-user views, colleague follow-up preview, rich copied HTML, and Power Automate Teams HTML while retaining existing body-cell alignment.
- Adds v4.3.41 regressions for custom-range conversion/validation/persistence, exact JQL bounds, generation stability, accessible calendar wiring, complete colleague removal, clear-all colleague removal, refresh/restart tombstones, stage diagnostics, and centered headers.

## 4.3.40
- Fixes the v4.3.39 Clear failure caused by a schema mismatch: the React state is schema 3 while `/api/clear` and `/api/ui/state` still required schema 2. The server accepts/migrates schema 2 and uses schema 3 for v4.3.40 state responses.
- Makes the state-version handshake authoritative. `/api/state`, state persistence, ticket persistence, draft import, and clear responses return the current version; the page restores and reuses the latest version it received instead of inventing a clear version.
- Makes user-initiated Clear win over stale or missing client state. The server reloads the latest persisted state, applies Clear handover, Clear user's tickets, one colleague, or Clear all to that state, assigns a new monotonic version, persists one atomic settings snapshot, and returns the committed state/version. A version mismatch is recorded as a rebase rather than rejected.
- Preserves tombstone protection and adds content-free clear diagnostics. Stale UI autosaves, Jira sync payloads, localhost Rovo results, draft imports, and extension jobs older than the committed clear version cannot restore cleared data.
- Unifies main-handover and colleague-follow-up Copy through one rich clipboard implementation with `text/html`, tag-free `text/plain`, and a rendered-selection fallback.

## 4.3.39
- Replaces every Colleague follow-up cutoff/test selector with one rolling 24-hour window ending at the current synchronization time. The exact local start and end are shown on one line and are independent of the last accepted draft.
- Removes Production, Test 24h, Test 7d, Try 7 days, session-only previews, the synthetic Test preview recipient, the production-cutoff action, and the visible comment-lookup checkbox from the UI and runtime.
- Makes the former checkbox behavior unconditional. The lookup always combines updated colleague-assignee/reporter tickets with updated tickets the current user commented on, worked on, or transitioned; both sides carry the updated-since bound, results are deduplicated by ticket key, and only tickets with the colleague relationship plus verified current-user activity are returned.
- Finds reassigned tickets when the colleague is the reporter, retains the assignee/reporter/both relationship as a small ticket tag, and excludes tickets with neither relationship.
- Reduces Jira work to the smallest follow-up search field set, descending comment pages that stop when a page crosses the window start, `startedAfter` worklogs, and recent changelog expansion. Per-ticket evidence retrieval is bounded at concurrency 4.
- Caches the current Jira identity and per-colleague account resolution in extension session storage. Live progress reports `Checking N of M tickets`, and Cancel aborts the same correlated Jira synchronization request.
- Extends content-free diagnostics with elapsed milliseconds, Jira requests, tickets scanned, and comments scanned while preserving the existing activity/identity counts and exposing no ticket or comment content.
- Migrates saved schema-2 state to schema 3 by removing `testFollowups`, `followupWindowStart`, `followupLookupComments`, `followupTestMode`, and `testLookbackHours` while preserving accepted results and colleague profiles. The PowerShell state sanitizer removes the same obsolete properties.
- Adds executable regressions for the exact rolling window, bounded updated-since JQL, comment-page cutoff, concurrency, progress/cancel wiring, identity caching, minimal fields, unconditional lookup, deduplication, reassigned reporter tickets, unrelated exclusion, and legacy-state migration. **305/305 tests pass.**
- Preserves stable accepted results, atomic Clear, greeting-first editable HTML table and rich Copy, Ocean Nguyen authorship, Rovo capture/delivery/validation, acknowledgment-gated cleanup, trusted links, and the main/User tickets workflows.

## 4.3.38
- Makes an empty Colleague follow-up diagnosable without listing untouched tickets. **Why nothing?** reports only the searched colleague email/account resolution, exact window, all-status ticket/update counts, exhaustive public/internal comment scan counts, current-user author matches by accountId/displayName/email, in-window authored count, worklog/transition/changelog totals, identity status, window selector, last-activity mismatch, explicit likely causes, and one-click **Try 7 days**.
- Resolves the colleague email to a Jira account, searches colleague-assignee/reporter tickets across all statuses, optionally unions current-user-commented tickets in the window, filters back to the colleague relationship, and labels whether the colleague is assignee, reporter, or both. Untouched tickets remain hidden.
- Keeps each colleague production cutoff stable across generation, refresh, and background evaluation. Generation no longer advances the cutoff; only **Set production cutoff to now** changes it. Start and end timestamps are visible, and an empty background evaluation cannot replace a non-empty eligible set or accepted result.
- Makes Clear atomic and area-scoped. **Clear handover**, **Clear user's tickets**, per-colleague **Clear colleague follow-up**, and **Clear all** remove generated output, synchronized/imported tickets, deleted-row/edit state, autosaves, server `settings.bin` copies, page storage copies, and matching extension request/result state. State versions prevent stale autosave or Rovo payload restoration while preserving unrelated areas, Power Automate configuration, and saved colleague emails.
- Separates the editable greeting above the colleague table, persists greeting edits, and keeps greeting-first rich/plain copy output. The table auto-sizes with wrapped cells, no fixed/clipped height or inner vertical scrolling, and horizontal scrolling only when the viewport is genuinely narrow.
- Adds low-key authorship for Ocean Nguyen (`ocean.nguyen@acloud.asia`) in the app/stop-screen footer, manifest/package metadata, launcher/server/extension source headers, documentation, and content-free diagnostics. Generated handovers, follow-ups, copied HTML, and Teams payloads remain author-free.
- Adds regression coverage for all empty causes, all persistence/clear races, stable post-generation eligibility/cutoff, background-empty preservation, greeting/table layout/copy order, and authorship isolation. **312/312 tests pass.**
- Preserves all v4.3.37 Ask Rovo launcher, trusted-link, capture, validation, idempotency, cleanup, Teams-posting, and security behavior.

## 4.3.37
- Fixes Ask Rovo opening against the production Jira launcher markup. The primary selector is now `button[data-spotlight-target="rovo-chat-ask-rovo-button"]`; existing data-testid and ARIA selectors remain as fallbacks.
- Adds language-independent structural fallbacks for any `data-spotlight-target` containing both `rovo` and `chat`, plus visible enabled buttons whose SVG contains paths filled with the four Rovo CSS variables: `--rovo-blue-color`, `--rovo-green-color`, `--rovo-purple-color`, and `--rovo-yellow-color`.
- Waits for late/re-rendered launchers with a bounded `MutationObserver`, re-queries after SPA route changes, clicks only after the page settles, and checks for an existing scoped composer before every click. A replacement launcher may be retried only while no composer is open.
- After opening Chat, requires a visible enabled editable composer inside a Rovo/chat container before the existing page-readiness and prompt-submission pipeline starts. Redirects and panel closure trigger structural re-detection.
- `rovo-chat-not-opened` remains recoverable and leaves the request-owned workspace open. Content-free diagnostics now include counts for exact spotlight, generic spotlight, data-testid, ARIA, and four-colour-logo strategies plus button-found, button-clicked, composer-appeared, and selected strategy.
- Adds clickable trusted Jira links to synchronized ticket blocks in **My handover**, **User's tickets**, saved other-user views, and the colleague list. Case IDs and displayed titles open in a new tab with `noopener noreferrer`; invalid keys or untrusted origins render as plain text.
- Rebuilds ticket URLs only from a synchronized Jira record's validated `*.atlassian.net` origin and Jira-key pattern. Preview/copy/Teams links remain tied to the persisted trusted row URL even if the displayed Case ID is edited; deleting another row or using Undo cannot alter it.
- Keeps trusted ticket navigation active while processing controls are blocked, without weakening button/input mutation guards.
- Adds executable real-markup regressions for the exact no-testid/no-ARIA spotlight button, late render, replacement after click, already-open chat, missing launcher, and four-colour SVG fallback. Adds block-link regressions for both main/user views, key/origin validation, new-tab attributes, plain fallback, persistence, edit, delete, and processing state.
- Preserves all v4.3.36 follow-up attribution, public/internal comment paging, placeholder rejection, generated timestamps, handover capture, delivery/idempotency, acknowledgment-gated cleanup, Teams posting, launcher, and stop screen.

## 4.3.36
- Fixes the follow-up attribution root cause. The signed-in Jira user is resolved once from the authenticated `/rest/api/3/myself` session as account ID, display name, and email; comment authors match by account ID first, then case-insensitive display name or email. An unresolved identity now fails at the visible `current-user-unresolved` stage before generation.
- Retrieves every Jira issue-comment page and also reads Jira Service Management request comments when available. Public customer replies and agent-visible internal notes are classified separately, retained as attributable activity, and combined with all paged worklogs, transitions, and changelog entries in the contribution window.
- Uses the same verified activity collection for eligibility, **Why these tickets?**, Rovo evidence, diagnostics, and **My help**. Transition-, worklog-, or changelog-only tickets receive a plain deterministic contribution such as “Moved the ticket from In Progress to On Hold” instead of a placeholder.
- Makes **Why these tickets?** content-free: each qualifying item shows only Case ID, evidence type (`Public reply`, `Internal note`, `Worklog`, `Transition`, or `Changelog`), and timestamp.
- Rejects `Not confirmed in Jira` and template text on every fresh follow-up path and while restoring browser/server state. Persisted pre-fix placeholder results are discarded rather than re-rendered; the follow-up draft restore now uses the selected colleague scope rather than the selected user's scope.
- Adds a required `generatedAt` timestamp to every accepted follow-up, displays **Generated at** in the saved preview, and includes it in rich HTML/plain-text copy output.
- Extends content-free diagnostics with both app and extension versions plus per-ticket counts for comments, public replies, internal notes, worklogs, transitions, and changelog entries.
- Adds executable regressions for all four reported causes: stale saved-result restoration, missing validation on generation/restore, unresolved current-user evidence, and mismatched eligibility/contribution evidence. Additional tests cover internal-note-only tickets, public-reply-only tickets, display-name author fallback, exhaustive comment pagination, generated timestamps, and transition/worklog-only contributions.
- Preserves all v4.3.35 all-status colleague synchronization, eligible-only UI, editable rich table, multi-colleague profiles, Rovo submission/capture, handover normalizer/idempotency, acknowledgment-gated cleanup, Teams posting, launcher, and stop screen.

## 4.3.34
- Replaces the old all-ticket grouped colleague follow-up with a single-colleague email workflow. Colleague follow-up now has the same email validation, Enter/blur activation, assignee-email Jira lookup, busy/error handling, and persistence path as **User's tickets**.
- Synchronizes the selected colleague's assigned Jira tickets across all statuses, including Resolved, Closed, and Done. The colleague query omits `statusCategory != Done`, applies an `updated >= contribution-window-start` bound, follows enhanced-search pagination, and reports a clear first-1000 cap notice instead of silently truncating.
- Eligibility remains attributable to the current signed-in Jira user: authored comments, worklogs, status transitions—including closing/resolving transitions—or other meaningful changelog entries inside the window. Assignment/visibility alone never qualifies.
- Shows a compact per-colleague ticket list with trusted Jira links, current status, eligible/skipped state, short reason, and expandable evidence. Closed/resolved tickets visibly retain their verified current status.
- Generates one editable copy-only message for the selected colleague, addressed using the Jira assignee name and containing eligible tickets only, each with trusted URL plus **My help**, **Current status**, and **Next action**, without a generic closing. If none qualify, Rovo is not opened and the exact empty-state message is shown.
- Persists multiple colleagues independently by normalized email, including email, synchronized tickets, eligibility, production/test results, and edits. Saved colleagues can be switched without re-entry and removed explicitly.
- Hardens Rovo prompt submission: waits for complete navigation plus a short major-DOM quiet period and a visible enabled structural composer; inserts with focus/execCommand/beforeinput/input; verifies marker text in the composer; submits structurally; and confirms both composer clear and a new user turn containing the per-request marker.
- Submission survives slow load, late/re-rendered composers, redirects, and first-send failures. It retries with bounded backoff, never sends twice after marker confirmation, and reports precise `page-not-ready`, `composer-not-found`, `prompt-not-inserted`, `send-not-confirmed`, or `sign-in-required` stages while keeping the workspace open.
- Adds executable regressions for email sync, open/resolved/closed eligibility, a resolved ticket closed by the current user, untouched skipped tickets, all-status JQL, persistence/switch/removal, empty result, end-to-end copy, slow/late/rerendered/event-only composers, redirect after load, and first-send retry.
- Preserves all v4.3.33 handover capture/server normalization, durable state, row deletion/undo, trusted links, cancellation, acknowledgment-gated cleanup, Teams/Power Automate posting, launcher, and stop screen.

## 4.3.33
- Fixes the server-side six-to-zero row regression. `Get-Property` previously read PowerShell object properties but not dictionary/hashtable keys; `Convert-ImportedDraft` returned a hashtable, so later `Get-Property $draft 'rows'` calls reported zero normalized/persisted rows even though six were present.
- Makes `Get-Property` case-insensitive and dictionary-safe, so canonical rows survive the entire validation/import/persistence/response path.
- Adds one `Normalize-HandoverRows` function used by both `/api/draft/validate` and `/api/draft/import` through `Convert-ImportedDraft`. It accepts a direct array, `{rows:[...]}`, a single row object, canonical or spaced/case-insensitive key names, and positional `cells` arrays.
- Normalizes every row to exactly `{caseId,currentAction,nextAction,pendingOn,ticketUrl}`, with trimmed uppercase Case ID and trusted ticket URL restored from the synchronized request ticket. Rows are validated against the exact expected ID set and reordered by expected Case ID rather than response order.
- Expands safe persistence diagnostics with first rejected row key names, value types, wrapper rule, and exact drop rule (`missing-caseId-field`, `unknown-caseId`, `duplicate-caseId`, `missing-required-field`, or `jira-markup`) without storing values or ticket/response content.
- On normalization failure, diagnostics are retained on the correlated result and returned to the app for **Copy diagnostics**. On success, rows received/normalized/persisted are all updated from the same normalizer result.
- Adds executable end-to-end normalization tests feeding actual extension outputs for HTML table, Markdown table, blocks, and JSON into the server-normalizer contract using the exact six cases, different row order, `Not stated in ticket`, and `Carlo Enrico Ramiro; Kim Hanley`. All formats normalize/persist six rows, populate Preview automatically, and permit cleanup only after acknowledgment.
- Preserves all v4.3.32 idempotency, format-agnostic capture, prompt-echo exclusion, durable state, row deletion/undo, trusted Jira links, other-user/follow-up flows, cancellation, Teams/Power Automate posting, launcher, and stop screen.

## 4.3.32
- Fixes result idempotency across capture, persistence, UI acknowledgment, and cleanup. Localhost receipt alone no longer marks a request as a successful duplicate.
- Tracks each request through `received` → `persisted` → `ui-acknowledged`. The same payload is `new` on first receipt, `reprocessed` after a validation/persistence/UI failure, and `duplicate-after-success` only after the persisted Preview has been acknowledged.
- A failed first validation or persistence attempt remains retryable. Bounded extension delivery retries automatically post and process the same idempotent payload until success; a later retry after success safely returns the accepted persisted rows.
- Adds `/api/rovo/ack`; the app calls it only after server persistence and Preview population, then acknowledges the extension. Cleanup and request-owned workspace closure still begin only after both acknowledgment layers succeed.
- Clears stale row-delete Undo state at the start of every new generation. The new expected set always comes from synchronized Jira tickets captured for that request, never the prior edited/deleted Preview.
- Validates persisted rows by trimmed, uppercase Case ID and reorders them to the synchronized request-ticket set, independent of Rovo/server row order. Duplicate, missing, or unknown persisted IDs fail precisely.
- Adds safe server persistence diagnostics: rows received/normalized/persisted, expected IDs not found plus reason, idempotency decision, and acknowledgment stage. Failure diagnostics are returned without response or ticket field content and appear in **Copy diagnostics**.
- Removes the leftover manual **Validate response** control and follow-up manual validation retry label. Validation, persistence, Preview update, acknowledgment, and cleanup remain automatic.
- Adds the exact six-row regression with a simulated first persistence failure, automatic same-payload retry success, duplicate only after UI acknowledgment, stale deleted-row state, and response order different from the expected ticket order.
- Preserves all v4.3.31 format-agnostic capture, prompt-echo exclusion, candidate diagnostics, durable state, row deletion/undo, trusted Jira links, other-user/follow-up flows, cancellation, Teams/Power Automate posting, launcher, and stop screen.

## 4.3.31
- Fixes the rendered-table root cause: Rovo may return the completed handover as a rendered table rather than JSON. The shared detector now normalizes JSON, HTML/ARIA/div-grid tables, Markdown pipe tables, and ordered key/value or bulleted per-case blocks into the same validated internal schema.
- Matches each table/block row by the Case ID in its first cell, not response row order, then maps remaining cells by the requested column order. Exact expected Case ID coverage, no duplicates/unknown IDs, and required fields remain enforced; explicit empty cells normalize to `Not stated in ticket`.
- Adds a unique per-request marker and prompt fingerprint. User-authored turns, marker-bearing containers, exact prompt hashes, and nested prompt/evidence JSON are excluded before result parsing, so prompt examples/evidence never set result validity.
- Changes handover output instructions to exactly one Markdown table with `Case ID | Current Action | Next Action | Pending On`, removing the alternative JSON output option/example. Follow-up requests one ordered Markdown table. The parser still accepts JSON and all supported table/block fallbacks.
- Trims email signatures, confidentiality disclaimers, original/forwarded reply chains, and quoted email headers from descriptions/comments before prompt evidence is sent, while retaining factual ticket content.
- Extends content-free diagnostics with detected format, prompt-echo exclusion count, rows parsed, and a capped 40-item per-candidate report containing only index, tag/role, user-turn/marker flags, format, row count, expected IDs found, and rejection reason. It also includes bridge heartbeat/version/tab/window/document identity/URL and last heartbeat time.
- Adds the exact six-case rendered-table regression for MSS-2003, MSS-2060, MSS-2034, MSS-2038, MSS-2065, and OIT-1565, including `Not stated in ticket`, multi-person Pending On, response order different from expected order, and a user prompt containing full evidence JSON plus a JSON example. HTML table, Markdown table, and JSON fallbacks all automatically reach valid detection and delivery.
- Preserves v4.3.30 accepted-payload hashing/quiet timer/emission retries, durable state, row deletion/undo, trusted Jira links, other-user/follow-up persistence, cancellation, acknowledgment-gated cleanup, Teams/Power Automate posting, launcher, and stop screen.

## 4.3.30
- Fixes the post-validation emission regression proven by live diagnostics: an operation-schema-valid payload with the exact expected Case ID set can no longer remain in **Waiting for response** until timeout.
- Promotes the first exact valid payload into an accepted-candidate state immediately. A short bounded quiet timer is tied only to the accepted canonical payload text/hash, not to page-level DOM mutations, timestamps, animations, cursor/spinner updates, or unrelated candidate changes.
- Resets the quiet timer only when a different exact valid payload text/hash replaces the accepted payload. Invalid or temporarily absent candidates do not discard an already accepted payload.
- At the overall capture deadline, an accepted exact valid payload is emitted instead of producing an automatic-capture timeout. A valid payload found during the final scan is likewise promoted and emitted.
- Sends **Valid result detected** to the service worker with required acknowledgment before delivery. **Delivering result** and the same idempotent result message are retried with bounded backoff when an acknowledgment/message is lost.
- Adds content-free diagnostics for accepted payload hash, accepted-at time, quiet-period reset count, acceptance reason, and emission attempt. Response content remains excluded.
- Adds executable regressions for continuous unrelated DOM mutations, multiple candidates with one exact valid payload, valid payload at overall timeout, lost first service-worker stage/result messages, and payload hash changes.
- Preserves all v4.3.29 automatic-only capture, realistic saved DOM fixtures, durable state, row deletion/undo, trusted Jira links, per-user/follow-up persistence, cancellation, idempotent localhost delivery, acknowledgment-gated cleanup, Teams/Power Automate posting, launcher, and stop screen.

## 4.3.29
- Removes the user-facing **Recover completed Rovo result** feature. Automatic result return is now mandatory; no manual capture/recovery workflow is presented or required.
- Adds an autonomous request-owned DOM capture probe that is initialized before prompt submission, observes the exact Rovo document, and continues polling bounded visible DOM subtrees throughout the request.
- The probe uses structural assistant candidates first, then a bounded visible-subtree scan whenever normal candidates are absent or invalid. It parses the operation-specific JSON schema and exact expected Case ID set, requires a stable quiet period, then emits **Valid result detected** and **Delivering result** directly to the service worker.
- Reinitialization after redirects, SPA navigation, document replacement, and service-worker restart automatically arms the probe in capture-only mode without resubmitting the prompt. Content emission, service-worker retention, idempotent localhost delivery, app validation, Preview update, acknowledgment, and cleanup remain automatic.
- Automatic capture/delivery failures keep the exact request-owned Rovo workspace open. The UI shows the precise failure stage and retains compact **Copy diagnostics** without exposing prompt/response content or secrets.
- Adds realistic saved Rovo DOM fixtures for main handover and colleague follow-up where a complete answer is visibly rendered but ordinary candidate selectors return zero. Actual packaged parser/content-script/service-worker/app-validation tests assert automatic progression through **Valid result detected**, **Delivering result**, and **Preview updated** with no click.
- Preserves all v4.3.28 durable state, per-email other-user results, colleague follow-ups, row deletion/undo, trusted Jira links, cancellation, idempotent delivery, acknowledgment-gated cleanup, Teams/Power Automate handover posting, launcher, and stop screen.

## 4.3.28
- Fixes the pre-capture regression proven by diagnostics with `candidateCount=0`: the service worker no longer assumes manifest auto-injection succeeded in the exact request-owned Rovo tab.
- Adds `scripting` permission and a verified injection handshake. After popup creation/navigation, the worker waits for the tracked tab, pings for the packaged content-script version and request context, injects `rovo-response-parser.js` plus `rovo-content.js` with `chrome.scripting.executeScript` when missing/stale, initializes request ID/operation/expected Case IDs/submit state, and verifies acknowledgment before prompt execution.
- Tracks the exact request-owned tab ID, window ID, URL/route, document identity, bridge version, heartbeat time, request context, and prompt/capture state. Same-tab redirects, document replacements, SPA route changes, and service-worker restarts reinitialize capture without submitting the prompt twice.
- Fails immediately with precise `wrong-tab`, `restricted-url`, `injection-failed`, `missing-receiver`, `stale-content-script`, or initialization stages rather than remaining at zero candidates until timeout.
- Recovery now verifies/reinjects/reinitializes the tracked workspace before resending a retained payload or rescanning when none exists. Cleanup remains blocked until Preview acceptance acknowledgment.
- Adds versioned schema-2 UI persistence in DPAPI-protected `settings.bin`, written atomically through a temporary file. Main handover, per-email other-user results, colleague eligibility/results/edits, synchronized ticket caches, selected email, accepted result values, test view, and relevant view state restore after refresh/restart without background checks clearing them.
- Adds explicit **Refresh Jira**, **Generate / replace result**, **Clear saved result**, and **Clear Jira cache** actions. Failed or cancelled operations preserve the previously accepted values.
- Adds per-row **Delete** and short **Undo delete** for main handover Preview. Removal persists, affects copy/review/Teams payloads, leaves synchronized Jira source tickets untouched, preserves remaining trusted links, and is reversed by Undo or a later successful regeneration.
- Adds executable packaged tests for no receiver, delayed navigation, redirects/document replacement, restart, stale bridge version, reinjection, visible result capture after reinjection, migration, separate scope persistence, deletion/undo, payload exclusion, untouched Jira cache, and regeneration restoration.

## 4.3.27
- Compares the working v4.3.15-v4.3.17 lineage with v4.3.26 and fixes the regression: main handover capture had moved from the proven bounded polling loop to a layered observer/candidate-selection path whose filtering/rebinding could leave a visibly complete result undispatched. Main handover now uses the simple proven loop again while applying the current strict JSON/schema validator.
- Polls visible structural result containers plus the bounded request-owned document fallback, parses the newest content with the shared parser, requires exact complete handover rows, waits for the unchanged quiet period, and then emits the result directly through the correlated delivery pipeline.
- Keeps colleague follow-up on the current shared observer detector and retains language-independent completion: no Rovo completion text, locale-specific label, generated CSS class, or generic spinner is required.
- Adds a bounded per-request stage indicator: **Rovo workspace opened**, **Prompt submitted**, **Waiting for response**, **Valid result detected**, **Delivering result**, **Preview updated**, or a precise failure stage.
- Adds **Copy diagnostics**, exporting only request ID, extension version, stage, candidate count, valid-JSON visibility, expected/missing IDs, service-worker receipt, localhost delivery attempts/status, UI acknowledgment, cleanup gating, and last failure. Prompt/result content and secrets are excluded.
- Keeps **Recover completed Rovo result** available after the bounded wait and on failure. It rescans the tracked workspace even when no retained payload exists and never resubmits the prompt.
- Preserves v4.3.26 idempotent localhost delivery, acknowledgment-gated cleanup, cancellation/late-result protection, trusted Jira links, colleague follow-up, Teams posting, Power Automate, launcher, and stop screen.
- Adds a packaged end-to-end stuck-after-visible-completion regression using the actual parser, Rovo content script, service worker, localhost callback mock, and app handover validation/Preview state together.

## 4.3.26
- Repairs the complete main-handover return path after schema-valid Rovo detection: content-script emission, service-worker receipt, localhost result callback, app correlation, validation, idempotent draft persistence, Preview population, UI acknowledgment, and cleanup start now share one request correlation ID.
- Retains the bounded completed result in extension session storage until Smart Handover acknowledges successful validation, mapping, persistence, and UI acceptance. Stale or cancelled IDs remain rejected.
- Adds bounded backoff for the same idempotent localhost result delivery. A service-worker restart or temporary localhost outage resumes the retained payload without generating a second Rovo request or resubmitting the prompt.
- Adds an idempotent `/api/rovo/result` endpoint keyed by request ID and content hash, plus request-ID idempotency on `/api/draft/import`, so duplicate delivery cannot duplicate or overwrite an accepted handover.
- Adds stage-specific diagnostics for candidate/schema/quiet-period completion, content emission, service-worker receipt, localhost posting, page forwarding, validation/persistence, UI acknowledgment, and cleanup eligibility.
- Adds the visible **Recover completed Rovo result** action after a bounded wait. Recovery rescans the existing request-owned workspace or resends its retained result; it never submits a second prompt.
- Blocks Rovo chat deletion and request-owned popup closure until the exact result receives durable app acknowledgment. Failure keeps the result/workspace recoverable, while cancellation still rejects late results.
- Adds executable delivery tests for successful correlated return, service-worker restart, temporary localhost outage and recovery, duplicate delivery, mismatched request IDs, UI acknowledgment, and cleanup only after acknowledgment.
- Preserves trusted synchronized Jira links, the v4.3.25 detector improvements, colleague follow-up flow, deletion-first cleanup, Jira synchronization, review gate, Power Automate configuration, Teams posting, launcher, and stop screen.

## 4.3.25
- Strengthens the shared language-independent Rovo detector for main handovers by continuously validating the newest visible assistant result against the exact expected Case ID set and complete `Current Action`, `Next Action`, and `Pending On` fields.
- Adds a bounded independent scan of the exact request-owned document when Rovo replaces, virtualizes, or omits the original assistant candidate node. The fallback reads visible nested descendant text and supports plain, fenced, double-encoded, and prose-wrapped JSON.
- Keeps the 1.75-second quiet period, automatic node rebinding, one completion event, cancellation, timeout diagnostics, and per-request state isolation shared with colleague follow-up.
- Prevents generic page-level or stale indicators from blocking a valid stable result; only a visible active streaming indicator scoped to the selected structural response turn may delay completion.
- Adds executable runtime regressions for replaced handover nodes, JSON split across nested descendants, results outside the initial selector set, stale indicators, exact row coverage, and malformed/missing/duplicate/unknown rows.
- Renders every main handover Case ID as a separate accessible Jira link when a trusted synchronized URL exists, opening in a new tab with `noopener noreferrer`; otherwise the Case ID remains plain text.
- Builds preview, copied handover HTML, review output, and Teams-posting HTML from synchronized Jira URLs only. Rovo-provided or row-carried URLs are ignored, and editing other handover fields cannot change the trusted link.
- Preserves the v4.3.24 colleague follow-up UI, deletion-first cleanup, synchronization, cancellation/input locking, main handover review gate, Power Automate configuration, Teams posting, launcher, and stop screen.

## 4.3.24
- Reworks Rovo cleanup as deletion-first: request-owned navigation/unload, URL changes, header/menu disappearance, hidden/disconnected/replaced modals, empty/not-found/new-chat states, and tracked tab/window closure are authoritative success signals before any stale-modal warning.
- Adds final service-worker reconciliation against the exact tracked tab/window and reserves `modal-did-not-close` for the same visible interactive modal, document, and conversation after timeout. The destructive Delete click remains single-shot and fail-closed before the click.
- Enriches sanitized Jira evidence with high-level contribution facts and latest ticket context, while continuing to exclude exact comments, internal notes, private troubleshooting text, and exact sent messages from Rovo.
- Requires every generated ticket to provide non-empty `contribution`, `currentStatus`, and `nextAction`; rejects vague status-only handbacks; and uses `Not confirmed in Jira` instead of invented details.
- Builds each editable colleague message locally with trusted Jira URL plus **My help/My test activity**, **Current status**, and **Next action** lines, ending after the final ticket.
- Replaces the Colleague follow-up cards/toggles with a compact single-column copy-only workflow: Production/Test 24h/Test 7d segmented control, contribution/colleague/ticket summary, collapsible colleague eligibility and **Why these tickets?**, one Generate button with adjacent Cancel, and large per-colleague editable fields with per-message Copy/Copied confirmation.
- Removes the colleague follow-up review gate, Post to Teams action, Power Automate controls/status, duplicate status cards, and visible self-ticket checkbox. Main handover review and Teams posting are unchanged.
- Test mode now automatically includes qualifying self-assigned tickets as **Test preview - me** and keeps them session-only; production automatically excludes self-assigned tickets.
- Adds executable cleanup regressions and UI state regressions for idle, syncing, eligible, generating, completed, copied, cancelled, validation-error, and cleanup-retry states.

## 4.3.23
- Fixes the browser runtime error `responseCandidates is not defined` by initializing candidate collections with `candidateContainers()` before each use and passing candidates/readers/stream-state functions explicitly through the detector.
- Encapsulates every request's candidate, observer, timer, stability, diagnostics, and cancellation state in a separate detector instance so one Rovo request cannot leak into another.
- Adds strict-mode runtime tests that execute the actual packaged content script and shared parser, covering initialization, DOM mutation/rebinding, timeout diagnostics, cancellation, successful handover capture, successful follow-up capture, and concurrent-request isolation.
- Keeps the shared schema-driven handover/follow-up detector, automatic validation/mapping, request-owned cleanup, and all v4.3.22 behavior unchanged.

## 4.3.22
- Replaces completion text/label heuristics with one language-independent, schema-driven capture state machine shared by handover and colleague follow-up operations.
- Walks visible structural conversation/message containers from bottom to top, ignores composer/navigation/footer and submitted prompt content, reads nested visible text, and chooses the newest candidate whose operation-specific JSON schema contains the exact expected Case ID set.
- Adds shared handover-row and follow-up-group validators supporting plain, fenced, double-encoded, and prose-surrounded JSON, with missing/duplicate/unknown/incomplete diagnostics.
- Rebinds candidate observers when Rovo virtualizes or replaces message nodes and requires 1.75 seconds of unchanged selected text/DOM before emitting exactly one completion event.
- Allows only a visibly active streaming indicator scoped to the selected response turn to delay completion; generic page-level indicators and language-specific labels cannot block a stable valid result.
- Adds screenshot-shaped nested conversation regression coverage using the exact four-ticket follow-up payload plus handover schema coverage.

## 4.3.21
- Replaces stop-button-only Rovo completion detection with document- and response-node `MutationObserver` monitoring that automatically rebinds when the assistant message node is replaced during streaming.
- Extracts and validates plain, fenced, double-encoded, and prose-surrounded follow-up JSON in the extension before handoff. Completion requires every expected eligible Case ID exactly once, no unknown/duplicate IDs, a 1.75-second quiet DOM period, and no active streaming/generating indicator.
- Emits one completion event per request, disconnects all observers/timers immediately, automatically validates/maps/saves the preview, and starts request-owned cleanup without requiring a manual Validate click.
- Keeps Cancel immediately functional, stops active observers and waits, and prevents late or duplicate completion events after cancellation.
- Adds stage-specific timeout diagnostics reporting whether valid JSON was seen plus missing, duplicate, and unknown Case IDs.
- Adds executable parser regressions for the exact four-ticket payload across plain JSON, fenced JSON, JSON-string encoding, surrounding prose, and missing/duplicate/unknown diagnostics.

## 4.3.20
- Changes Rovo follow-up output to `followups[].tickets[{caseId,summary}]`, while preserving compatibility with grouped `caseIds` plus `message` and legacy per-case arrays.
- Builds the editable Teams message locally with a short greeting and one bullet per ticket. Every bullet uses the ticket key and URL from trusted synchronized Jira records, never Rovo output.
- Validates exact eligible Case ID coverage and rejects missing, duplicate, unknown, cross-recipient, malformed, serialized-envelope, or empty-summary output without replacing the previous valid follow-up.
- Removes generic assistance closings such as “Is there anything else you need from me?” or “Let me know if you need anything else from me on these” in the prompt, client normalizer, editor blur normalization, posting path, and server validation.
- Adds exact executable regression coverage for four tickets across plain JSON, fenced JSON, JSON-string-encoded JSON, surrounding Rovo prose, and the prior grouped payload; every bullet is verified against its trusted Jira URL and raw JSON is forbidden.
- Corrects synchronization grammar: normal sync uses `Synchronized 1 open Jira case` / `Synchronized N open Jira cases`; `Tested` is reserved for explicit Follow-up test-mode eligibility results.

## 4.3.19
- Adds the default-enabled **Include my own tickets for testing** option inside safe Follow-up test mode only.
- Allows a self-assigned Jira ticket to qualify for the temporary test preview only when the current signed-in Jira user authored a meaningful comment, worklog, transition, or history/changelog update inside the selected 24-hour or 7-day test window.
- Uses the synthetic session-only recipient **Test preview - me** for qualifying self-ticket previews. The test result is never posted to Teams, persisted as a production colleague follow-up, or used to advance the production contribution cutoff.
- Keeps production behavior unchanged: self-assigned tickets remain skipped because there is no separate colleague recipient.
- Shows explicit self-ticket exclusion reasons when the option is off or when no qualifying current-user activity exists, and clears the synthetic preview when leaving test mode.

## 4.3.18
- Parses Rovo's `followups` array, validates exact eligible Case ID coverage, maps trusted Jira URLs, accepts nested/double-encoded and legacy per-case arrays, and renders only editable message text—never raw JSON.
- Corrects follow-up purpose to one internal Microsoft Teams message per Jira assignee/owner colleague. Eligible tickets are grouped by colleague; self-assigned tickets are skipped by default and requesters/customers are never treated as recipients.
- Uses contribution evidence only for eligibility and high-level factual context. The Rovo prompt excludes exact Jira comment/note text and requires a concise work/status plus handback/check-in message without internal audits, troubleshooting narration, or invented outcomes.
- Keeps Cancel outside the inert busy region, stops local synchronization/waiting/capture, aborts client validation, ignores late Rovo events, preserves accepted follow-ups, and asks the extension to safely delete when appropriate and close only the request-owned workspace.
- Confirms closure of both the exact request-owned popup and tab, then clears stored workspace IDs before reporting cleanup complete. Deletion-disabled completion also closes the workspace; failed cleanup retains it for Retry.

## 4.3.17
- Replaces conversation-ID/marker cleanup with direct UI automation confined to the same extension-created tab/window owned by the current request; every Rovo job now gets a fresh minimized popup workspace and a newly created conversation.
- Uses stable selectors `rovo-chat-header-more-menu-button`, `rovo-chat-header-delete-button`, and `deleteConversationModal`, then scopes the final visible Delete button to that modal while excluding Cancel and close controls.
- Adds bounded MutationObserver-driven waits for menu, modal, modal dismissal, and deletion confirmation. Cleanup requires a secondary route/header/empty-state/navigation signal, prevents double-clicks, and reports precise stages including `delete-click-not-accepted`, `modal-did-not-close`, and `deletion-not-confirmed`.
- Shows the effective production contribution window: the most recent accepted draft, or the preceding 24 hours when no accepted draft exists.
- Labels self-assigned tickets, permits them only through current-user-authored evidence, and skips customer/reporter-is-current-user cases by default.
- Adds safe Follow-up test mode with temporary 24-hour or 7-day lookback, exact evidence/time display, read-only Jira evaluation, optional session-only Rovo preview, disabled Teams/review actions, and no production cutoff change.

## 4.3.16
- Replaces the modal busy overlay with inline spinners and processing labels on the active button or relevant status component while the visible page remains in place and all other controls are inert.
- Makes every preview table textarea wrap and auto-expand to its complete content with adaptive row height; centers Pending On in both header and body while preserving centered action headers and left-aligned action body text.
- Tracks a request-created conversation for deferred cleanup and removes prompt/response content from extension session persistence.
- Delays cleanup until after successful local import and keeps Retry cleanup when verification fails.
- Makes Follow-up reply inspect paged Jira comments, worklogs, and changelog history for the current signed-in Jira user during the handover period. Assignment or visibility alone never qualifies.
- Shows **Skipped - no action by current user** without opening Rovo when no ticket is eligible; batches all eligible cases into one acknowledged, duplicate-protected Rovo request.
- Validates and maps exactly one customer-facing message per eligible Case ID into separate editable preview items, while preserving previous valid follow-ups if synchronization, generation, parsing, or validation fails.

## 4.3.15
- Centers the Current Action and Next Action header titles while keeping their preview and Teams body content left-aligned.
- Makes every preview table body cell editable and preserves a separate Open Jira link for each case; follow-up messages are editable before review and posting.
- Adds one global modal processing state using an inert interaction root, so Jira synchronization, Rovo launch/waiting, validation, configuration saves, Teams posting, and shutdown block all inputs and actions until completion.
- Changes the follow-up prompt to request only the final customer-facing message text rather than JSON.
- Accepts follow-up output as plain text, fenced JSON, JSON objects, nested message/body/content/text/output/response/answer fields, and arrays, then places only the normalized message in Preview.
- Keeps structured response diagnostics internally without exposing metadata values in the customer message.
- Treats malformed or unexpected follow-up responses as non-fatal validation errors and preserves the previous valid editable follow-up.
- Adds the default-enabled **Delete temporary Rovo chat after successful import** setting.
- Creates and tracks a dedicated Rovo conversation identity for the current generation request, delays cleanup until the validated draft is saved locally, deletes only an exact request-created identity, and closes the minimized workspace after confirmed deletion.
- Leaves the conversation and workspace untouched when identity proof, delete controls, confirmation, validation, or deletion verification is unavailable; reports a non-blocking cleanup status with **Retry cleanup**.
- Removes prompt text from extension session storage and never persists the captured Rovo response; only bounded request identity and cleanup diagnostics are retained.

## 4.3.14
- Adds an unpacked Manifest V3 Edge/Chrome extension that starts only after the user selects Generate with Rovo.
- Opens or reuses one background Atlassian tab, submits the evidence-only prompt through the rendered Rovo Chat UI, waits for a stable response, and maps the response automatically.
- Adds launching, waiting, sign-in-required, Rovo-error, timeout, validating, complete, and cancelled states.
- Prevents duplicate active requests in both the app and extension service worker.
- Preserves exact one-row-per-imported-case validation and restores ticket URLs only from imported Jira evidence.
- Keeps MCP removed and never requests or accesses browser cookies.
- Preserves bookmark import, manual tickets, saved drafts, stable UI, single-tab launcher, Power Automate configuration, review gate, Teams post, and stop screen.

## 4.3.12

- Replaces direct Atlassian MCP generation with a browser-assisted Rovo Chat workflow: one click copies a sanitized, evidence-grounded prompt and opens the user's Atlassian site for Rovo Chat.
- Removes the MCP endpoint, OAuth/DCR registration, callback, token refresh, connection state, connection buttons, and remote generation code.
- Accepts Rovo's returned Markdown/HTML table or JSON, then enforces exactly one row per imported case, exact case IDs, no duplicates, all four required fields, bounded clean text, and ticket URLs restored only from imported Jira evidence.
- Keeps follow-up reply import, bookmark/JSON ticket import, manual tickets, imported tickets, prior drafts, Power Automate posting, stable focus-only import refresh, single-tab launcher, and dedicated stop screen.
- Migrates the existing DPAPI-protected `settings.bin` in place. Power Automate configuration, tickets, revisions, and drafts are retained while retired MCP client registrations and tokens are removed.
- Never presents copied Jira text or a local deterministic fallback as AI-generated content.

## 4.3.11

- Uses the live primary Rovo `search`/answer tool when Atlassian exposes it directly, including the schema-advertised `AGENTIC` answer mode, instead of incorrectly asking `discover` to return a primary operation.
- Retains the deferred MCP v2 path for account-specific answer operations: `discover` followed by schema-driven `executeRead`.
- Accepts actual discovery variants returned as structured content, JSON text, fenced JSON, nested function/operation descriptors, alternate input-schema names, `oneOf`/`allOf` properties, and operation ID envelopes.
- Classifies read safety from operation names, risk metadata, and `readOnlyHint`; a read-only description that says it cannot create, update, or delete is no longer rejected merely because those words appear in the prose.
- Extracts generated answers from text or structured `answer`, `output`, and `response` fields, including JSON surrounded by citations or explanatory text, while preserving the strict evidence contract.
- Keeps the stable UI, DPAPI credentials, imported tickets, last successful draft, bookmark import, single-tab launcher, and stop screen unchanged. No local or deterministic draft is presented as Rovo output.

## 4.3.10

- Replaces the gateway-style `?tools=all` scan with Atlassian MCP v2's documented deferred-tool flow on `https://mcp.atlassian.com/v2/mcp`.
- Lists the primary catalog, calls `discover` with a read-only Rovo Search/semantic-answer intent, and invokes the discovered operation through `executeRead`.
- Builds discovery, deferred-operation, and execution arguments from the live JSON schemas rather than assuming historical tool names or fixed parameter names.
- Rejects JQL/CQL-only and all create, update, write, delete, or destructive candidates. Only the read execution path is permitted.
- Accepts only remote Rovo output that validates as exactly one evidence-matched row per imported ticket (or the required follow-up reply JSON). There is still no deterministic/local fallback.
- Preserves the stable UI, existing DPAPI settings, OAuth credentials, imported tickets, last successful draft, Jira bookmark import, single-tab launcher, and dedicated stop screen.

## 4.3.9

- Fixes the v4.3.8 startup regression by using the fast local health route when replacing an older instance, instead of the status route that can block on OAuth refresh.
- Tracks only the known Smart Handover server PID, validates its command line before forced cleanup, and never terminates an unrelated process that may use the same port.
- Extends first-start readiness to 20 seconds and writes a redacted startup error tail to `server-error.log`, so failures no longer end with only a generic launcher message.
- Makes the local server source Windows PowerShell 5.1-safe and ASCII-only, avoiding legacy script-decoding and constructor-syntax compatibility failures while retaining current-user DPAPI data.
- Removes the deterministic/local evidence fallback from **Generate with Rovo**. The endpoint now returns only validated output from a compatible Rovo AI tool, or a clear unavailable/error response without replacing the existing preview.
- Stops treating generic Rovo Search, fetch, read, list, and Teamwork Graph context tools as prose generators. Eligible tools must explicitly advertise generation, drafting, summarization, answering, composition, or reasoning.
- Adds strict evidence validation: exactly one row per imported case ID, no unknown or duplicate IDs, ticket URLs restored from imported evidence, bounded fields, and no raw Jira markup.
- Converts Jira ADF nodes to clean text in both the bookmarklet and server. Mentions, hard breaks, media, lists, Unicode, and common mojibake are normalized before persistence or prompting.
- Removes the five-second import poll and 250 ms ticket autosave loop. Status is loaded once; imports refresh once when the tab regains focus/visibility; explicit ticket changes save once.
- Persists the last successful Rovo draft in the DPAPI-protected settings file as well as browser storage, while failed generation leaves it untouched.
- Reserves a stable message area and guards generation from duplicate clicks to reduce layout movement and duplicate requests.

## 4.3.7

- Removes both crash-prone PowerShell format expressions from diagnostic output. Diagnostic file and stderr writes are now best-effort string concatenations, and a log failure cannot escape the request handler.
- Selects a Rovo draft tool by its input schema, name, title, description, and annotations rather than four exact historical names; namespaced or renamed tools remain eligible.
- Rejects JQL/CQL retrieval tools as prose-drafting tools instead of sending an invalid natural-language prompt to their first string parameter.
- Removes the unsupported conclusion that a missing tool proves an organization policy. Atlassian MCP tool availability is dynamic and a changed catalog alone is not enough to attribute the cause.
- If no prompt-based draft tool is exposed, or if the selected tool does not return the required JSON, creates a clearly disclosed deterministic draft from the already imported Jira evidence. Rovo failures remain diagnostic and non-fatal.
- Preserves imported tickets and the previous successful preview across generation errors, reloads, and restarts.

## 4.3.6

- Fixes Generate with Rovo sending a literal placeholder instead of the OAuth bearer token, the direct cause of the connected-but-generation-fails path.
- Uses Atlassian MCP v2's complete, paginated tool catalog, sends the negotiated MCP protocol header, and supplies an accessible `cloudId` when the selected Rovo Search schema requires it.
- Treats browser reloads and cancelled fetches as disconnected clients rather than fatal listener errors, so a reload cannot terminate the local server.
- Preserves imported tickets and the last successful draft in browser storage; imported tickets are also protected with the existing current-user Windows DPAPI settings file.
- Keeps a failed generation from erasing the previous successful preview.
- Adds durable, redacted diagnostic IDs to API errors and `%LOCALAPPDATA%\SmartHandover\server-error.log`; raw stderr is kept separately.
- Rotates local diagnostics after 2 MB and never records bearer tokens, OAuth codes, verifier values, or request bodies.

## 4.3.5

- Fixes `Smart Handover: Jira search failed (410)` in the bookmark importer by replacing Jira Cloud's removed `/rest/api/3/search` endpoint with the enhanced `/rest/api/3/search/jql` endpoint.
- Improves bookmarklet error details and tells users to replace bookmarks copied from v4.3.4 or earlier; a saved bookmark cannot update itself.
- Clarifies in the UI and setup guide that bookmark import and Rovo MCP are separate: import uses the signed-in Jira page and works without Rovo, while Rovo is required only for Generate with Rovo.
- Retains same-origin Jira requests, localhost-only transfer, no cookie extraction or replay, and the 100-ticket import limit.

## 4.3.4

- Fixes Atlassian's post-consent `invalid_request: Incorrect request parameters` failure by requesting the currently required `read:me`, `read:account`, and `offline_access` platform scopes with Jira Read and Search. This is Atlassian's published workaround for ID-9242.
- Forces one fresh DCR registration and clears incompatible cached tokens through OAuth context schema 3, so v4.3.4 cannot reuse the narrower v4.3.3 consent.
- Writes caught local API failures to `server-error.log`, so connection and generation errors leave useful diagnostics without logging tokens.
- Keeps the v4.3.3 DCR-provider binding, PKCE S256, protected-resource indicator, bearer authorization, single-tab launcher, fast health check, native DPAPI storage, and stopped screen.

## 4.3.3

- Fixed Atlassian's post-consent `invalid_request: Incorrect request parameters` failure.
- Bound every cached DCR client registration to the discovered issuer, registration endpoint, callback URI, protected resource, and a local schema version.
- Automatically discards the unbound client registration saved by 4.3.2 and earlier, then registers a fresh client with Atlassian's current authorization provider.
- Requests `read:me` with the Jira Read and Search scopes and no longer sends an unconditional `offline_access` scope.
- Uses the protected-resource URL advertised by Atlassian consistently for authorization, code exchange, and refresh.
- Added OAuth migration and parameter-contract regression tests.

## 4.3.2

- Fixed startup and settings-save failures on Windows runtimes where `[Security.Cryptography.ProtectedData]` is unavailable.
- Replaced the optional managed `ProtectedData` dependency with direct Windows DPAPI calls through `crypt32.dll`.
- Preserved current-user DPAPI scope and compatibility with existing `%LOCALAPPDATA%\SmartHandover\settings.bin` data.

## 4.3.1

- Fixed OAuth discovery when Atlassian returns one authorization-server URL. The URL is now kept as an array item instead of being truncated to its first character (`h`).
- Restored the required bearer authorization header for Atlassian MCP calls and added HTTPS issuer validation plus clearer DNS/proxy/firewall diagnostics.
- Added a lightweight `/api/health` readiness check so launch no longer waits on token refresh or remote connectivity.
- Removed browser launching from the server; the launcher is now the sole owner of opening the app, so only one app tab opens.
- Added a launcher mutex and handling for an older running instance to prevent duplicate starts.
- Added an installed-payload checksum stamp. Repeat launches reuse the verified local app instead of decoding, extracting, and validating the embedded package every time.
- Reduced background Jira-import polling to every five seconds and paused it while the tab is hidden.
- Added a dedicated stop screen and changed shutdown to flush the response before the listener closes.
- Added regression tests for connection discovery, bearer transport, launch ownership, fast health checks, and the stop screen.
