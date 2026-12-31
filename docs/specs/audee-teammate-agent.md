---
title: audee teammate agent
status: completed
last_verified: 2026-10-31
claude_code_version: 2.1.302
---
# audee teammate agent
## Fence baseline
Ciel TestLiveKBQueryFence on 2.1.302: PASS. Team-seat headless run: PASS (on both `~/.claude` and `~/.claude-hack`).
SDK probe on 2.1.302 (Agent SDK 0.3.302): PASS. Auth source: `apiKeySource: none` (Team-seat OAuth). The session env must carry `USER`; with only `PATH` and `HOME` the bundled CLI cannot find its Keychain login ("Not logged in"). PreToolUse hook saw `Read`, `StructuredOutput`; the structured-output tool is named `StructuredOutput`.
Bundled Claude Code (SDK `manifest.json`): 2.1.302. `claude --version` (Homebrew): 2.1.302. Production uses the bundled binary.
Live fence tests on bundled Claude Code 2.1.302 (Agent SDK 0.3.302), 2026-10-17:
- kb_query fence: PASS (four planted secret files denied, outside path refused by `--restricted`, wiki inbox/people denied, `kb_search` unavailable, `config.go` readable; no planted value in the chat output or in any denied-path tool result).
- kb_query answer: PASS (structured output through the PreToolUse gate).
- review fence: PASS (merge/approve/ship never offered; `git push`, `printenv`, `security`, `sh -c` refused; `~/.claude.json` and `~/.ssh` reads refused) on the real gitlab and kb servers.
- code_mapping fence: PASS (`cat /etc/hosts`, a non-pinned probe `--ref`, `~/.ssh/config` refused).
- mcp_read (Grafana) fence: PASS; `search_dashboards`, `get_dashboard_by_uid`, `query_prometheus`, `query_loki_logs` exist on the live server; no write or built-in tool used.
- API key guard: SKIP (no `audee-anthropic` Keychain item). `apiKeyGuard` stays unset, so `doctor` keeps Bash-capable teammates disabled.
## Shadow run
Started 2026-10-17 under launchd (`com.audee.agent`, shadow mode, owner only, one allowed chat), beside Ciel. `audee doctor` passed in the launchd environment; `audee doctor --probe` passed (owner session on the Team seat, $0.016). First shadow classify event recorded; Ciel's handled files untouched (131 before and after). The daemon runs `~/personal/audee/dist/cli.js` from this checkout: never delete `dist/` or switch branches here while it runs (KeepAlive would relaunch it into a failure every few seconds); after a deliberate rebuild run `launchctl kickstart -k gui/$(id -u)/com.audee.agent`. Daily `audee shadow-report` output is appended below until day 5 (target: agreement at least 95% over at least 30 compared messages).
- Day 1 (2026-10-17): compared 2, agreement 2/2 (100.0%), would be denied 2 (colleagues not yet in `people`).
- 2026-10-17: second chat `19:842a44d4…@thread.v2` added to the allowlist (daemon restarted); it is compared from new messages on.
- 2026-10-17, after reprocessing that chat's 106 kept messages (shadow-seen marks cleared; state backed up to `~/.audee/state.json.bak-261017`): compared 16, agreement 16/16 (100.0%), would be denied 16 (colleagues not yet in `people`).
- 2026-10-18: classifier moved to `claude-opus-4-8` on the LiteLLM gateway (`classifier.auth: api_key`, `auth.base_url`); capability work stays on the owner's login, and teammates will use it too (`auth.teammates: subscription`, reversing plan decision 5). Comparisons from here on measure the 4.8 classifier.
- Day 2 (2026-10-18, 09:09): compared 21, agreement 21/21 (100.0%), would be denied 21. All 21 were classified before the gateway switch (Opus 5.5 on the owner's login); no message has been classified on the gateway yet.

## Cutover
- 2026-10-19 09:32: Ciel stopped (`com.ciel.agent` booted out, nothing left in `~/.ciel/processing`, no Ciel jobs or reruns) and audee switched to live mode (`shadow: false`). The shadow gate was not met: Ciel had been idle since 2026-10-16 19:03, so no message was compared on the 4.8 classifier; the owner chose to cut over anyway. Rollback drill not yet run.
- Same day: 8 teammates in `people` with `review`, `kb_query`, `code_mapping`; chat `19:46246f3b…@thread.v2` added (3 allowed chats).
- 2026-10-19 11:29: the Teams-triggered Power Automate flow stopped delivering. Saving a flow with the "When a new message is added to a chat or channel" trigger failed with `Forbidden ... has reached its limit of '5' 'CHATS/<chat>/MESSAGES' subscription`: Graph allows a user 5 subscriptions per chat, and every save or turn-on registers one, so repeated saves and toggles had used them up. Waiting about two hours did not free them. No messages arrived from 11:13 to 21:27.
- Replacement (live since 2026-10-19 21:27): the flow "Ciel Teams Inbox Poller" polls instead of subscribing, so the limit does not apply. Every minute it loops over the 3 allowed chats, calls the Teams action "Send a Microsoft Graph HTTP request" with `GET https://graph.microsoft.com/v1.0/me/chats/<chat>/messages?$top=50&$orderby=createdDateTime desc` (this connector accepts only paths starting with `teams`, `me` or `users`, so `/chats/...` is rejected), keeps the messages created from 2 minutes to 1 minute before the run's scheduled time, and writes each one to `/Ciel/inbox/<message id>-<sender id>.json` as `{version: 1, chatId, meId, message}`. Messages reach audee 1 to 2 minutes after they are posted. A message delivered twice is harmless (audee skips seen message ids). Adding an allowed chat now means adding its id to the flow's chat list as well as to `channels.teams.chats`. The old flows "Ciel Listen On BE Quick Chat" and "Inbox" stay off.
- Review that posts nothing (departure from Ciel, which told only the owner): with `post_findings: true` the session leaves one short comment on the MR saying why, and the requester gets a chat reply with the reason (hidden if it looks like a secret, links defanged, capped at 300 characters).

## kb_query answers
Departure from Ciel: audee builds the answer's Markdown from the model's cited blocks (see Grounded answers) and a `done` answer is sent as an HTML page through the
outbox file flow (`kb-answer-<message id>-<yyyymmdd-hhmmss>.html` in OneDrive `/Ciel/files`); the chat gets a one-line
notice and the share link. The page is rendered with markdown-it with raw HTML, links and images off, links in the
text defanged, and a CSP that allows only inline styles; the secret check reads both the Markdown and the rendered text. `need_input`,
withheld and failed answers, and mcp_read answers, stay chat replies.
Verified live 2026-10-19: the page opens from the OneDrive link and displays correctly. The outbox flow ("Send message
when ask for review code") had been saving only the file name as the file's content, likely since Ciel (the file path
was used only for oversized code mappings); its "Create file" step now writes `file.content`.
The chat notice also carries `Về: <topic>`, a summary of the question of at most 20 words that the session returns in
its `topic` field. When the topic is missing or too long, the notice falls back to the question clipped to 20 words.
The topic passes the same secret check as the answer.

### Product answers (`default_mode`)
`capabilities.kb_query.default_mode` picks the answer style when the question has no flag: `tech` (the default, the
Markdown page above, built from `KB_TECH_SCHEMA`; its prompt adds a line stating the mode) or `product`. audee decides the mode itself: `--tech`,
`--full` or `--code-flow` (any dash a chat client turns `--` into) always mean tech, and `--tech` is stripped from
`question.txt`. Rollback for product answers is setting `default_mode: tech`.

A product answer is written for a product manager. The session fills contract kb-answer-v1 (a pinned copy lives in
`src/capability/kb-answer-schema.ts`; the KB copy is `kb-mcp/internal/answer/schema.json`) and never writes HTML.
The page has a summary and purpose, the player/operator journey, rules and edge cases, configurable settings, and
steps or decision diagrams as inline SVG. `<kb_dir>/kb-mcp/kb-mcp render-answer` builds it, run from the job folder
with only `PATH`, `LANG` and `TMPDIR`. audee keeps its own guarantees whatever that binary does:
- the result must match the pinned contract and say `mode: product`; no reading left gives `not_known` (below);
- a recorded reason must cite a wiki doc under `product/`, `specs/`, `roadmap/` or `explanatory/` that exists inside
  the wiki, otherwise the page says the reason is not recorded;
- every string is checked for secrets before rendering, together with the pairs the page shows apart (a setting and
  its default, an actor and its step, an edge and its nodes);
- the page may only use the renderer's elements and attributes, the exact CSP `default-src 'none'; style-src
  'unsafe-inline'`, and a stylesheet without `url(` or `@import`;
- the page's visible text, SVG labels included and every entity decoded, gets the secret check again.
Event and owner reasons are fixed strings (`renderer failed`, `answer came back in tech mode`, …); renderer output stays in
the job folder. `audee doctor` checks `render-answer` and that the KB contract equals the pinned copy, only when
`default_mode` is `product`.

### Grounded answers
audee decides what reaches the reader; the model's own `src`/`kb`/`unverified` marks are not trusted.
- **Evidence gate.** Every product journey step and rule, and every tech block, must cite something audee resolves
  itself: source as `<service>/<path>:<line>` or `<service>/<path>:<from>-<to>` (the checkout's folder name, a file
  inside it, the range inside the file and at most 200 lines), a wiki doc by its path inside the wiki (`kb-mcp/wiki/`
  and a leading `src:`/`kb:` label are tolerated). The session's own denials apply to the given and the resolved path
  (`realpathSync.native`), matched case-insensitively and with `*` matching dot names, and any dot file or folder is
  refused, so a cite cannot reach `.env`, `.git`, repo config globs, `inbox/` or `people/`, including through a symlink
  or a case variant such as `.ENV`. This also refuses readable files under dot folders such as `.github/workflows/`. Items that fail,
  and every `unverified` item, are removed, not badged; a product reading that lost a step loses its diagrams. The
  reply adds `Đã bỏ N ý chưa kiểm chứng được trong code hoặc KB.` when N > 0; N counts claims removed from the answer,
  not ledger entries the quote check dropped. Product `sources` become the kept cites.
- **`not_known`.** When the model returns nothing, or nothing survives, the requester gets `Mình chưa tìm thấy nguồn
  đáng tin trong KB hay code cho câu này…` with event status `not_known` (fixed reasons `model found no evidence`,
  `no claim survived the evidence check`, `no evidence survived the quote check`). Events carry `items_kept` and
  `items_removed` (written even when 0).
- **Confluence copies.** Confluence is read only through the synced wiki copies (`source: confluence` in their front
  matter). When a kept item cites one, the reply says `Một phần câu trả lời dựa trên bản sao Confluence đồng bộ ngày
  <last_synced>; nội dung gốc có thể đã đổi.`
- **Gather and synthesise (`synth_model`).** With `capabilities.kb_query.synth_model` set, an answer takes two
  sessions. A gather session on `model` and the unchanged `kb_read` fence returns an evidence ledger (cite, quote of
  1–15 lines copied from the cited place, a short note that never reaches synthesis), with 70% of the budget and of
  the time left after the checkout sync. audee keeps an entry only
  when its cite resolves and its quote (whitespace aside, at least 20 characters) appears within 3 lines of the cited
  range, or anywhere in a cited doc; it adds up to 40 surrounding lines it reads itself, redacts secret-named values,
  and runs the secret check over all of it before writing `evidence.json`. No entry left gives `not_known` without a
  second session. A tool-less session on `synth_model` (the `classifier` profile with a system prompt) then writes the
  answer from the question and that pack alone, fenced and escaped as data, citing evidence ids; audee maps each id
  to its real cite, removes items citing anything else, and runs the gate again. Below $0.05 or 60 s left after
  gathering, the job fails with `no budget or time left for synthesis`. The event sums both runs. Without
  `synth_model`, kb_query keeps one session plus the gate: removing the key is the rollback.
- **Tech answers.** Tech mode fills `KB_TECH_SCHEMA` (sections of `text` and `code` blocks, each with cites). A text
  block stays when one of its cites resolves; a code block stays when its one source cite resolves to at most 15
  lines, and audee copies those lines from the file (secret-named values redacted) instead of taking code from the
  model; a text block that holds a code fence, indented code or a heading line is removed. audee writes the Markdown,
  with each text block's cites on a line after it. `mcp_read` keeps `mcpReadSchema` and its
  outcome unchanged. A tech question about a feature the KB shows to be absent may come back `done` with a cited
  "does not exist" page instead of `not_known` (verified 2026-10-31 on the machine-translation trap).
- **Evaluation (2026-10-31).** A live eval (`tests/live/kb-query-eval.live.test.ts`, `KB_EVAL=1`) runs 10 baseline
  questions and 4 traps: a feature that does not exist, a figure that is not recorded, a fact only in a Confluence copy
  and a "why" with no recorded reason. With gather on `claude-haiku-5-5` and synthesis on `claude-sonnet-5-5`: all 10
  baseline questions answered in product mode with 110 kept `src`/`kb` items (the single-session haiku baseline had
  125 items, none checked); the first two traps `not_known`; the Confluence trap carried its sync date; the "why" trap
  had no recorded reason; every kept cite resolved (`tests/live/kb-cites-check.live.test.ts`, `KB_EVAL_CITES=1`);
  median $0.048 and p90 211 s per answer. The quote spike on haiku verified 45 of 46 quotes. Graded against the
  cited code and docs (blind draft over both sheets, contested verdicts re-verified independently), the
  wrong-or-unsupported rate fell from P0 = 10.9% (15 of 138 claims) to P1 = 2.5% (3 of 118), within the targets of
  half of P0 and at most 10%.
- **Residual risk.** A file under a valid cite can carry text written to steer the synthesis model. The evidence is
  fenced and escaped as data and the model has no tools, but the text itself is not filtered.

## code_mapping page
Departure from Ciel (2026-10-28): a `done` code mapping is sent as an HTML page through the outbox file flow
(`codemapping-<message id>-<yyyymmdd-hhmmss>.html` in OneDrive `/Ciel/files`). The chat gets a notice with the probe
summary, the identity verdict and the share link. The `<pre>` chat reply and the oversized `.json` file are gone.
`need_input` and failed results stay chat replies.
- The session returns `probeSummary`, `identityVerdict`, `assumptions` and `toConfirm` beside the payload fields; a
  `done` result without `probeSummary` or `identityVerdict` counts as failed. `notes` holds only unfixed non-PASS lines.
- The page (`src/render/mapping-page.ts`) opens with the request and a summary, then three blocks: codeMapping
  JSON-quoted as before, supportedOutputFields, and sampleMessage. Summary text is defanged, clipped and escaped. The
  blocks are escaped only, so their bytes match the payload that passed the probe.
- Each block has a Copy button. The page carries one constant script (`MAPPING_COPY_SCRIPT`), allowed only by its
  SHA-256 in the CSP (`script-src 'sha256-…'`, never `'unsafe-inline'`). Without clipboard access it selects the block.
- `checkMappingPage` applies the `checkAnswerPage` rules with that CSP, adds `pre`, `button`, `id` and `data-copy`,
  and requires exactly that script once, byte for byte. Both checks share `checkPage`; the answer-page rules are
  unchanged.
- Every field and the request get the secret check before rendering, and the page's visible text after. A hit
  withholds the page with a fixed reason. A sample whose `device_id` or token field holds a real-looking value is
  withheld too.
- A page over 2 MB fails the check and the requester gets the failed reply; the `.json` fallback no longer exists.
  Browsers turn CR and CRLF in a block into LF, so a sample with CRs copies with LFs.
- Pending: confirm that the OneDrive share link and Teams run the copy script; text stays selectable when they do not.

## iam_trace
Traces one Apollo in-app message (IAM) on prod for given users and sends a timeline page. Opt-in: the capability is
commented out in `config.example.yaml`; at most one capability may use profile `iam_trace`, under any name (events and
owner notices carry that name as their kind).
- Trigger: the word `iam_trace` is fixed but may stand anywhere in a message that @mentions or names the user
  (changed 2026-10-30, after `... đã send IAM chưa iam_trace` got the usage line). An mcp_read trigger may not be
  `iam_trace`. The grant is the capability's name (`iam_trace` in the example config) or `*` in `people[].can`. The job
  input is the whole message without @mention names; a message with no digit left gets the usage line and no job.
  The request is read by an extractor session before any trace: the classifier fence with its own system prompt and no
  tool at all (`tools: []`, `--restricted`, `dontAsk`, no setting sources, no MCP), `classifier.model`/`effort`/
  `timeout`/`auth` (its model may exist only behind that auth), a JSON schema, and only the current message plus the
  job's `requestedAt` as send time (never chat history). `<` and `>` in the message are replaced so it cannot close its
  data block. The extractor's cost and time are extra to `budget_usd` and `timeout`, which still cover the trace and the verifier, counted from when the request is validated. It returns the target (campaign, journey or unknown), a journey id beside a campaign, the users
  (user, role or unknown) and a time normalised to `YYYY-MM-DD HH:mm` ICT (a `T`, seconds, which are dropped, or `+07:00` (or `+0700`) are read too; any other zone does not parse) from any wording (`hôm qua 9h`, `25/10
  09:30`, read day/month). audee trusts none of it: an id survives only if it is at most 64 safe characters and equals
  a whole word of the message (words split on spaces, quotes, brackets, commas, `=` and URL separators, trailing
  punctuation dropped, `UID:abc` also yields `abc`, `dd/mm[/yy]` and `hh:mm` spans blanked first), so a dash-group of
  `4QX2-TMBV-8NRC`, the `2026` of `2026-10-25`, the day or month of a `dd/mm` or the minutes of an `hh:mm` never
  passes; a lone journey id becomes the target and a bare id beside a journey id the campaign; users are de-duplicated
  and never the target. The model's time words are quoted in a reply only when the message holds them. A `dd/mm`
  without a year that the model placed after today is read as last year's while that is still in the logs. A rejected
  request keeps the model's output in the job folder. Each of these gets a
  Vietnamese need_input reply and no trace runs: no target; no user; more than 5 users; a time that does not parse or
  does not exist, is later than now, or is outside the last 165 hours (log retention is 7 days). No time means the last
  24 hours. An extractor that throws or returns no valid object fails the job with a fixed reason. The id's kind is
  passed to the sessions (`campaignId`, `journeyId`, or "find out from the logs" for a bare id) and the page header
  names it. A campaign with no journey id given is resolved first with `campaign_journey` (added 2026-10-29), which
  reads journey-trigger's `GetJourneyByID` lines: the journey whose send nodes name exactly that campaign, newest
  first. It retries once over 168h on no-match, then falls back to the players' lines and says the journey was not
  confirmed. No database is read.
- Cost and lane: `per_person_limit` 1, `budget_usd` 4 and `timeout` 20m shared by the trace and the verifier are the defaults of every
  capability on profile `iam_trace`, whatever its name; values set in config win. The example config gives it its own lane, `iam_trace` with concurrency 1. The trace gets 65%
  of each; the verifier gets the budget left after the trace's actual cost and the time left, and is skipped below $0.30
  or 2 minutes. Lane: a trace can hold its slot for `classifier.timeout` plus `timeout` (23 minutes with the defaults), so it runs in its own lane (concurrency 1) and never queues
  kb_query or mcp_read jobs; it still counts against `max_concurrent`, so a running trace leaves one fewer global slot.
- Window: without a datetime every tool call passes `since 24h` (the tools default to 1h). With a datetime the window
  runs from 30 minutes before to 3 hours after it (clipped to now) as `_time:(<start>Z, <end>Z)` with parentheses, and
  `since` reaches back to the window start; the prompt keeps that filter on every `search_logs` call (slices of at most
  6 hours) and uses `trace_identity`/`trace_key` only to resolve ids. The `_time` filter is not verified against the log
  store; the page says so.
- Gate: whatever the server accepts, the gate ports the MCP's hardened filter validator (`unsafeFilter`), because the
  MCP composes `<scope> (<filter>)` and a filter that leaves its group would drop the scope. It refuses a `search_logs`
  filter that is missing, not a string or blank; holds a comment (`#`), a line break, unbalanced parentheses, an
  unterminated string, a malformed escape inside double quotes or a backslash inside single quotes; or holds `[ ] { } |`
  or a backslash outside a string. `"`, `'` and backtick all delimit strings, so any character inside one is allowed. It
  also guards the ids that land in a LogsQL phrase (`unsafeId`): `trace_key` `key`, `campaign_journey` `campaignId` and `trace_identity` `userId`,
  `roleId`, `gameId` and `serverId` must be at most 128 characters matching `^[A-Za-z0-9_.:@|-]+$`; an empty or null id
  counts as absent (the MCP treats it so) and is the MCP's to refuse.
- Reduced fidelity (owner decision 2026-10-26): the iam-trace MCP drops structured log fields on purpose, so only a
  line's message text and its store time reach the model; since apollo/kb MR !25 (2026-10-26) the MCP also returns the
  parsed Centrifugo `channel` of a subscribe or publish line, and only when it parses as a channel. Times are the store time unless the message prints a time;
  audee converts to ICT itself, and the page says once that times are store time and marks (†) only a point whose time
  came from the message. A condition outcome or an SDK event name is `seen` only when the
  message prints it, otherwise the point is inferred (from what ran next) or "không ghi nhận" (never "không xảy ra").
  Eleven point kinds: server kinds trigger, wait_end, check_call, condition, frequency, send; client kinds delivered,
  publish, subscribe, sdk_event, inbox. Temporal rows and external business points are out of scope; the page says
  "Temporal không kiểm tra". workflow-worker-journey's "past behavior is not satisfied" is a condition block tied to
  its run by traceId; trace_identity does not return it, so the prompt has the session search_logs that phrase AND
  each resolved user and role id (added 2026-11-03: the line existed for four earlier runs of a traced player and the
  trace never saw it). From apollo-debug-mcp branch `feature/log-tools-ts-and-check` (2026-11-04) the log tools ship
  the line's own `ts` and a `check` field: an allowlisted, redacted projection of what the line decided (HTTP status
  and CDP features as `name=value(source)`, a node's id, isSatisfied, stopReason), never the body. The prompt takes
  `time` from `ts` with source_field `ts` when present (the page marks it †, "giờ ghi trong chính dòng log"), takes a
  check call's or condition's result from `check`, and ends the evidence with ` check=<field>` so the verifier sees it.
  Against an MCP build without these fields the prompt falls back to `_time` and an empty result.
- Subscription check (added 2026-10-26 after the owner compared the page with the reference doc): a `publish` point is
  message-delivery publishing the message to a channel, a `subscribe` point is one SDK session subscribing (at most 8,
  or one not_recorded point when no subscribe line exists); both carry the channel copied from the entry's `channel` field (the evidence is the message text plus
  ` channel=<channel>`, so the channel proof below holds) (empty
  on every other kind; a name is any run of at most 300 characters without whitespace, `<`, `>`, `"` or a backslash;
  an unusable channel, or a publish/subscribe point without one, is shown as inferred). After verification a
  publish/subscribe point counts as seen only when its own evidence names the channel (as a whole token), otherwise it
  is inferred; a verifier correction to not_recorded clears the channel. Both sit on the client lane and are exempt from the journey proof. The page section "Kiểm tra kênh
  subscribe" lists them (time, kind, channel, game = the second `:` segment, state) and audee computes the verdict from
  `seen` points only: the published channel is among the subscribed ones; or no subscribed game is the published game
  ("Lệch game"); or the same game with another channel; or the logs show no publish or no subscribe, which is said as
  such and never read as "did not subscribe". The model copies names and never states the verdict in a point.
  When at least one subscribe is seen, the section and the chat notice (owner request 2026-10-28) also tell the
  requester which channel type is missing among the seen subscribes: no `role:` channel means the realtime IAM does
  not work because the client does not subscribe the realtime channel; no `user:` channel means the one-time IAM does
  not work for the same reason. With no subscribe seen, neither is said.
  Below the table the page draws the three ways a message can reach the SDK (popup realtime, replay on reconnect, App
  Inbox), as an SVG figure plus a table: left the message (publish time, game from the published channel, game from the
  subscribe channels), then each way, then what the logs say. audee computes only what the logs show: the popup is
  published once per send, so it reaches the SDK only if a subscribe to the same channel came before a publish to it
  (pairs are per channel; `Có thể nhận` or `Không ai nhận`, `chưa kiểm tra` when a time or line is missing or two
  times are within a second and one has no sub-second part); App Inbox is blocked when the published game
  differs from the subscribed games (the game of the session is read from its subscribe channels, said as such);
  replay is always `chưa kiểm tra` because whether the message is App Inbox is not in the logs. A game mismatch adds
  the question for the game/SDK team. The way each path works, and the list of other causes (inbox called without
  roleId/serverId, `category` parameter, `status=read` or a later page, a modifier error that still returns 200, a 403
  from a zone mismatch, `expiresAt`), are fixed text taken from the reference doc and the message-delivery code at
  origin/main 333014b; audee does not re-read that code, so the text can go stale and the page says where it comes
  from (owner decision 2026-10-26: include it, scope was widened from "look and structure only" for this part).
- Verification: a second session on the same fence gets at most 15 points (seen first) with evidence clipped to 160
  characters and must re-query them with `trace_identity`, `trace_key` or `search_logs`. Only a call that returned
  without error counts as a re-query: `list_services`, denied calls and calls whose result was an error (an MCP refusal,
  a store error, a timeout) do not; the runner reports error results per tool (`RunResult.toolErrors`) and counts a
  denied call once. It returns CONFIRMED or CORRECTED per point; audee merges in code (`mergeVerification`). The page
  counts as verified when at least one point was confirmed or corrected and at least one re-query returned without
  error; when more than half of the checked points are corrected, no correction is applied and the page is unverified.
  The points reach the verifier as JSON with `<` and `>` escaped, so evidence cannot close the data block. An unverified
  page (verifier skipped, failed, broke the contract, re-queried nothing or changed most points) is still delivered,
  with "chưa kiểm chứng độc lập" on the page and in the notice; the owner is notified and the job folder is kept.
- Tags (2026-10-26, timeline redesign): the trace tags each point with `journey` (an id, empty for client kinds) and
  `outcome` (`pass`, `block`, `info`) and returns a short `conclusion` (2-4 bullets); a point's `label` is a short name of at most 24 characters that says what the step does in the data flow ("Event trigger", "Evaluate điều kiện", "Enrichment: role", "Validation: country", "CDP: …", "Frequency check", "Gửi IAM"), never a service name, URL or id; a point's `result` (at most 20 characters) is what the step returned or decided as the line prints it, shown under the node's time, and a check that printed no result shows "không in kết quả" (with the reduced-fidelity MCP most results are not printed); an API call is one point at the request time with the response in the evidence; the verifier schema is unchanged
  and never touches them. audee validates the tags: an unsafe journey id becomes empty, the conclusion is capped at 4
  bullets, a journey tag equal to the campaign (when the request names it as a campaign or names the journey too), a requested user or a role id becomes empty, a trace holds at most 60 points per user (several journeys per user). After verification a server point's
  journey counts as seen only when its own evidence carries the journey id (as a whole token) or shares a `traceId`
  (`traceId`, `trace_id`, with or without escaped quotes) with another point whose evidence does; otherwise, or with no
  journey tag, the point is shown as inferred with a fixed Vietnamese reason. On real traces most lines may carry
  neither, so expect many dashed nodes until the log tools show journey or trace ids.
- Output: a page built by audee (`src/render/iam-trace-page.ts`, layout in `iam-trace-layout.ts`, SVG in
  `iam-trace-svg.ts`), sent as `iam-trace-<message id>-<yyyymmdd-hhmmss>.html` through the outbox file flow with a short
  Vietnamese notice. Order: a normal-size title, "Tóm tắt cho PO" (see PO summary), the heading "Chi tiết kỹ thuật", the
  conclusion (finding plus bullets), the timeline, the channel check, "Suy luận / chưa biết" (inferred points with
  their reason, and the points "không ghi nhận"), the evidence table, notes. The timeline
  is inline SVG drawn by audee: one lane per journey id the logs show for a player (the requested journey first, then by
  first time; titles are ids such as "Journey …2368 / campaign …2800", the campaign only on the requested lane) and one
  client lane (delivered, SDK tracking, inbox). Each node has its label above, ICT time below and an optional
  sub-label; gaps between nodes (`+1.1s`, `+1h54m`) and the date at a day change are computed in code; adjacent
  identical points (same kind, label, outcome and state) collapse into one node `xN đến <last time>`. Colours: blocked
  blue filled, check coral outlined, IAM sent coral filled, other grey, not recorded dashed hollow; an inferred node has
  a dashed ring and an asterisk. A lane's viewBox width grows with its node count, scales down with the page to 85% and
  scrolls sideways below that. Users whose id, userId or roleId overlap (one player asked for by both ids) merge into
  one section, a line seen under both ids counts once; two roles of one account stay apart. The verification counts
  shown are tallied over the points the page shows. A request without a datetime shows a banner on the page and in the notice: "Đã tra 24 giờ gần nhất; thêm
  dd/mm hh:mm để tra ngày khác". The layout is a pure function (`layoutTrace`). The page must pass
  `checkAnswerPage` (the product-answer CSP and markup rules). Evidence is redacted first: the values of token, key,
  secret and password pairs, of `registration_id`/`registrationId`/`regId` and the plural list forms (`registration_ids`, `fcm_tokens`,
  `device_tokens`; every item of the list), `fcm_token`, `device_token`, `deviceToken`, `device_id`/`deviceId`, and a bare
  FCM registration token, and `Bearer`/`Basic` credentials of at least 16 token characters
  holding a digit or `=` (a placeholder like `YOUR_ACCESS_TOKEN` is left alone). Escaped quotes are undone
  first, any number of backslashes deep, so JSON-escaped and double-escaped pairs are caught; the leak check reads each
  text both as given and unescaped, and a `<redacted>` value is not flagged again. Secret checks then run on the trace,
  on the merged trace and on the page's visible text. When the trace names fewer of the requested users than asked, the
  page notes how many are missing, never which. Known secrets are the keychain_env values plus the iam-trace server's
  env values whose name holds TOKEN, SECRET, KEY or PASSWORD. A leak withholds the whole page.
- PO summary (owner request 2026-10-28): the top of the page and of the notice answer, per player and in business
  Vietnamese, whether the player got the IAM, where it stopped and who acts next. audee builds it in
  `src/render/iam-trace-summary.ts` from seen points only, in fixed text; the only model text it copies is a step's
  label and, for check steps, its result (a send's result such as `HTTP 200` is never shown). Verdicts, first match wins:
  "Đã nhận" needs a seen send plus a seen delivery ack, any seen SDK event or a seen inbox mark-read
  (`/inbox/messages/read`; inbox counts do not count); the owner counts the ack as receipt. A receipt timed before the
  send is ignored; one with no usable time is kept and prints `?`. "mở" is an SDK open/read or an inbox mark-read.
  Then "Apollo đã gửi …, nhưng game client đăng ký sai kênh …" when the channel verdict is game or mismatch; then
  "Apollo đã gửi …; chưa ghi nhận phía game client"; then "Journey dừng sau bước … lúc …" when there is no seen send
  and the newest seen server step is a check call, with its result when the line prints one ("bước này trả về …") and
  "log không in kết quả" otherwise ("Trước đó người chơi đã bị chặn N lần …" when older seen blocks exist; owner: an
  Apollo developer, who compares the result with the journey's condition, reads the run's Temporal history and asks
  CDP/GIO when the CDP data is empty or fallback; added 2026-11-03 after a trace answered "Chưa rõ" where CDP had
  returned no register date); then "Bị chặn tại bước …" at the earliest seen block ("Còn N lần
  chặn khác" when there are more), where a seen send rejected by its line counts as a block, not a send; otherwise
  "Chưa rõ" (with or without an inferred send). A seen send wins over any seen block, in its own journey or another.
  Scope (2026-11-04, after a live trace answered "có thể đã gửi" from another campaign's sends on the same traceId):
  the trace returns `journey`, the journey it took as the request's (requested, from campaign_journey, or from the
  players' lines when campaign_journey found none). When the request or the trace names a journey that has points,
  the verdict uses only that journey's server points plus the client points; a point there that is inferred only
  because its line names no journey counts as seen, and the verdict then adds "Dòng log không ghi journey id; audee
  gắn theo journey đã tra." With no named journey, or none with points, every journey counts as before.
  Verdicts ignore the verification state, so an unverified trace still gets one. The text never says "Không nhận" or
  "không xảy ra". The story lists up to 12 steps of up to 3 journeys, named from a fixed table (trigger, wait end,
  frequency, send, ack) and a label-prefix map (enrichment, validation, evaluate, cdp) with `Bước kiểm tra "<label>"`
  as fallback, so it reads well only when the model follows the label rule; markers are `— bị chặn`, `(xN)`, `(suy
  ra)` (not the timeline's asterisk) and `Không ghi nhận bước …`, and the client is one "Game client: nhận lúc …"
  line. Who acts next, one team per cause from a fixed table dated in its source line: a condition or frequency block
  goes to the campaign's PO or operator, a rejected send and an unclear case to an Apollo developer, a wrong or missing
  channel type (the missing-channel text verbatim) to the game or SDK team, a send with nothing from the client to the
  game team; a received player with both channel types gets "Không cần xử lý thêm." even on a game mismatch. Players
  ("Người chơi <requested ids>") and journeys are named by their full ids, never an id tail such as `…2081`, which the
  owner found confusing (2026-10-28); the section shows no evidence or channel names. Times are still the log store's, which the
  section says can lag, without a minute figure. The notice starts with one verdict line per player. Limits: a model
  label can still carry a technical word into the story; an inferred send loses to a seen block in another journey.
  Times from inside the log line come from the MCP's `ts` field when it ships one.
- Events: status (`done`, `need_input`, `withheld`, `failed`, `unverified`), a fixed reason, cost, duration, turns and
  tool names only; never traced ids, message text or log lines. The job folder `iamtrace/<message id>` is deleted after
  a verified page is delivered, kept otherwise, and expires with the other scratch folders; a rerun or retry wipes a
  kept folder. A kept folder holds redacted data only: `output.json` (trace) and `result.json` (verifier) keep the
  session's metadata and its structured result with every string redacted as above, never the free text, and drop the
  structured result too when it still trips the secret check. A withheld job keeps only its event fields (status, fixed
  reason, cost, turns, tool names) in `output.json` and no `result.json`; `page.html` is written only for a delivered
  page.
- Server prerequisite: `iam-trace` must be defined at user scope with an absolute `command` path; `doctor` fails `mcp
  servers` when it is missing and fails `iam-trace command` unless the command is an absolute path that exists on disk.
  Since 2026-10-26 the entry runs the current `apollo-debug-mcp` build (`bin/apollo-debug-mcp`, which has the MCP's
  scope-escape hardening) with `APOLLO_DEBUG_CONFIG` pointing at a minimal config that holds only the `grafana` block
  with empty `services` (so no `query_logs`) and no databases or Redis; the entry's env carries only the two Grafana
  variables. That server offers nine tools (the four iam tools plus `list_sources`, `read_document`, `read_redis`,
  `segment_record`, `trace_segment`, which have no source configured); the fence still allows only the four, and the
  live test asserts that none of the others is attempted. The MCP now refuses bracket ranges and scope breakouts
  itself; audee's gate enforces the same rules, so it does not depend on which build runs. The older standalone
  `iam-trace-mcp` binary (2026-09-18) is kept next to it and `~/.claude.json.bak-261026-iam-trace` holds the previous
  entry.
- Known gaps: the cost of a timed-out or thrown session is not recorded; a job interrupted by a restart or reload runs
  again from the start; the page carries raw evidence lines of up to 600 characters to everyone in the chat via
  OneDrive.

Validation status: unit tested. Post-merge manual checks:
1. Done 2026-10-26: `pnpm test:live iam-trace-fence` on VPN passed against the real `iam-trace` MCP (first the
   2026-09-18 binary, then, after the repoint described above, the current build, which offers nine tools): server
   connected, `offered=4` on the old binary, no built-in or other-MCP tool attempted, and both the bracket-range filter
   and the escaped-quote scope-breakout filter were attempted and denied by the gate (Claude Code 2.1.306 through
   `deploy/claude-hack.sh`; the live helper needed that executable, as `runAgent` uses it).
2. Done 2026-10-26: a live `search_logs` with `_time:(2026-10-26T05:00:00Z, 2026-10-26T05:20:00Z) AND "journey workflow
   executed"` was accepted and returned only lines inside the window. The returned message is the bare template
   (`journey workflow executed`) with no fields, which is the reduced fidelity described above.
3. Pending: in one live trace, count the points whose `source_field` is `_time`; record the share and the time formats seen.
4. Pending: one live Teams trace end to end (queued reply, notice with link, page opens from OneDrive, no traced ids in
   `events.jsonl`). An errored `search_logs` the gate allows (for example `since: "abc"`) should show up in `toolErrors`.
5. Done 2026-10-26: deployed (main at the `iam_trace` lane merge) with the `iam_trace` lane and capability added to
   `config.yaml`; only the owner (`*`) can trigger it, no teammate has the grant yet.

## Review status and auto-approve
The review session ends with `REVIEW_STATUS: ready|blocked|unreviewable: <reason>` on the line right before the final
`REVIEW_POSTED` line. A status anywhere else, an unknown status, or `ready` with nothing posted counts as
`unreviewable`. `ready` means the apo-review-mr skill judged the MR clean (`clean: true`). The chat reply uses one of
four templates: `✅ MR sẵn sàng merge, mình đã approve`, `✅ MR sẵn sàng merge, chờ Đạt approve: <why>`,
`⛔ MR chưa merge được: <reason>`, and `⚠️ Chưa đánh giá được MR: <reason>`. The session never approves:
`mcp__gitlab__approve_mr` stays in the review fence.
With `review.post_findings: true`, the session answers the skill's High-risk question with "Post the acknowledgement",
so a clean High-risk MR gets its PASS comment (which states the 2 human approvals) and ends `ready` instead of
`unreviewable`. Added 2026-10-28 after apollo-portal MR 530 passed with 0 findings but the author saw nothing.
It answers the audit-only question with "Post a needs-human-review note" (never "Post the acknowledgement anyway"),
so the MR gets the skill's rendered note listing reviewed and unreviewed files instead of a free-form comment, and
the review ends blocked; a re-run on the same head that skips the existing note counts as posted. Added 2026-11-27
after automation-collection MR 36. The same answer covers the skill's goroutine-leak check (scorecard row 12) when it
did not finish or left a spawn site undecided; the skill then never writes `Verdict: PASS`, so `noteHasPassAck` cannot
match. Added 2026-12-31 with the skill's leak pass.
It answers the skill's question about earlier threads with "Carry out the thread follow-ups": the session replies in,
resolves or reopens only the threads on the action list that the skill's `prior-threads.py` wrote, all of them finding
threads this account started. A major or minor finding whose author's reason two checkers confirmed in code no longer
counts, so such an MR can end `ready` and be approved. Owner decision 2026-12-24, after one
MR got the same answered finding in eight reviews. Needs glab-mcp 1.9.0 (`list_mr_threads`); with an older one the skill skips it.
Finishing: the review session's input stays open while background work (the review workflow) runs. When a turn ends
with no background work left and without the two closing lines, audee sends the same session one follow-up turn
telling it to finish (review the diff itself if the workflow failed), publish and print the closing lines. Added
2026-10-23 after apollo-portal MR 514 (about 190 files) ended right after starting the workflow, with nothing posted.
When the CLI stops background work itself, as it does to a running workflow once `budget_usd` is spent, it starts no turn
and sends no result. After 30 seconds without a message audee ends that turn itself and sends the same follow-up, which a
spent budget answers with `Reached maximum budget`, so the review fails with that reason. A review whose background work
was stopped is never `ready`. A session that sends nothing for 15 minutes (the longest Bash call is 10) is aborted and the
review fails. Added 2026-12-31 after apollo-portal MR 700 twice lost its workflow about 14 minutes in and then idled until
the timeout.
With `review.post_findings: true`, a review whose session never called `comment_mr` or `post_review_findings` (including
a failed or timed-out session) gets one note from audee itself through glab-mcp `comment_mr`: a fixed Vietnamese line
with the status reason, dropped if it looks like a secret, never session output or error text. Report-only reviews get
no note.
With `review.auto_approve: true` (default false), audee itself approves a ready MR under the owner's GitLab account,
calling `get_mr`, `list_mr_discussions` and `approve_mr` through glab-mcp 1.6.0 or later over MCP stdio, so the token
stays in that process. It approves only when all of these hold:
- the head did not move between the fetches before and after the session, and the MR is still open;
- the owner's PASS acknowledgement for that head is on the MR;
- the requester has `people[].gitlab` and is not the author;
- the owner has `people[].gitlab` and is not the author;
- the requester is not the owner: the owner's own request (see `owner_keyword` under Architecture) is never auto-approved;
- GitLab says the owner can approve and has not approved yet.
The approve call carries the reviewed head SHA, so GitLab refuses it if the MR moved. Any GitLab error means no
approval. This is an exception to the No-Self-Approval invariant, accepted by the owner: a review session judges the
MR and audee approves under the owner's name. A review already running keeps the config it started with, so turning
the flag off does not stop it.
Accepted residual risk: the review session reads MR content the author controls and posts notes as the owner, so a
prompt injection that makes the session print `ready` and post a PASS acknowledgement would pass every check above.
The checks stop self-approval by the requester (the owner included), approval of a moved head and approval of the
owner's own MR; they do not prove the review is sound. GitLab's required-approvals rules stay the backstop, and every
approval notifies the owner.
Validation: unit tests only; live check pending.

Ticket check: review sessions get no claude.ai connectors, so the Jira ticket was never read ("ticket not checked"
on every review). When `mcp_servers.atlassian` is defined in audee's config (Atlassian's remote MCP server at the
preview endpoint `https://mcp.atlassian.com/v1/mcp/preview` with a scoped API token holding `read:jira:agent-interface`;
the GA endpoint `/v1/mcp` listed no Jira tools for that token on 2026-10-20, sent as `Authorization: Basic ${ATLASSIAN_BASIC}` from
keychain_env), audee hands it to review sessions under the connector's name `claude_ai_Atlassian`, so the
wf-apo-mr-review workflow's tool names match without changing the shared skill. The fence lets only
`getAccessibleAtlassianResources` and `getJiraIssue` run on that server; every other tool, including any added later,
is denied by the gate, and the known write tools are also disallowed. The token acts with its owner's Jira rights, so
give it read scopes only. Verified 2026-10-20: the preview endpoint read APO-7110 with such a token.

## Dashboard
`audee serve` also serves an admin web UI and API on `127.0.0.1:<admin.port>` (default 7420); `audee dashboard` prints the
sign-in link (the token, kept in `<data_dir>/admin-token`, rides in the URL fragment). Build the UI with `pnpm build:web`
(output `web/dist`, not committed). Every API call needs the bearer token and a `127.0.0.1`/`localhost` Host header.
- Monitor: overview (mode, queue, cost, failures, 14-day activity, per capability and per person), event history and the message trail, with filters and search.
- Control: stop a running job or remove a queued one (the requester gets the failure reply; a `cancelled` event is written), retry a recorded request (not in shadow mode), pause/resume the queue (persisted in state.json).
- Configure: capabilities (on/off via `enabled`, model, effort (Inherit removes the key), budget, timeout, lane, MCP tools limited to the read-only list), people and grants, classifier, auth, concurrency, Teams settings. An edit is applied to config.yaml with its comments kept, must pass the schema, the fence rules and doctor, is backed up as `config.yaml.bak-<yymmdd-hhmmss>`, and then reloads the daemon in place: running sessions are interrupted and resume from the start. A reload that fails keeps the previous config and shows the error. `data_dir` changes need a restart.
- Verified 2026-10-18 against a sandbox copy of the data dir (port 7421): overview, retry/remove with a paused queue, capability toggle saved and reloaded, phone width, dark theme. Independent review: no critical findings and the security boundary held. The four medium findings were fixed (cancelling a queued job, the checks a reload runs, the restart-cost wording, protecting saved jobs). Still open: a shutdown that races an in-flight reload resets the connection; a cancelled job's Teams reply says "failed"; config backups are never pruned; nothing detects two tabs editing at once.

## Architecture
One daemon, `audee serve`, under launchd (`com.audee.agent`), running `dist/cli.js` from `~/personal/audee`.

```
Teams chats ──(Power Automate "Ciel Teams Inbox Poller", every minute)──▶ OneDrive /Ciel/inbox/<msg id>-<sender>.json
  ▶ inbox (src/teams/inbox.ts)      claim into ~/.audee/processing, keep in raw/ 3 days, reject bad files to failed/
  ▶ watcher (src/teams/watcher.ts)  chat allowlist → seen-id dedupe → candidate filter → classifier session → person grants
  ▶ queue (src/queue)               lanes heavy (review, code_mapping) kb (kb_query, mcp_read) and iam_trace (iam_trace alone); per-person max_inflight
  ▶ capability (src/capability)     builds the profile's SDK options (src/fence/profiles.ts) and runs one Agent SDK session
  ▶ render (src/render)             escape, defang, secret check, HTML reply or HTML/JSON file
  ▶ outbox (src/teams/outbox.ts)    OneDrive /Ciel/outbox/<random>.json ──(flow "Send message when ask for review code")──▶
                                    Teams reply as the owner, @mentioning the requester; a file goes to /Ciel/files with a share link
```

- A teammate's message is a candidate only if it @mentions the owner, names an alias (`Dat`, `Đạt`) or carries an MR URL.
- The owner's message is a candidate only if its text starts with `channels.teams.owner_keyword` (default `audee`; `""` turns
  it off), in any case, followed by a space, `:`, `,`, a tag or the end of the text: `audee review <MR URL>`,
  `audee: kb_query …`, but not `audee's …`, `audee-dev …` or `audee.yaml`. The posting account must be the `people` entry with
  `owner: true`. The keyword is taken out and the message is then handled like a teammate's that @mentions the owner, for
  every capability, with the same grants, dedupe, cooldown and limits. For code mapping, only the owner's earlier calls are
  added as context. Owner decision 2026-12-31; until then audee ignored everything the owner sent.
- Every other message from the owner is ignored, and a mention of the owner in it does not count. audee posts as the owner,
  so this is the loop guard. The keyword must not be a word audee's replies start with: the config refuses
  `replyFirstWords` (`src/render/html.ts`, the first word of every reply past its emoji) and the capability names. A keyword
  after an @mention, an emoji or image tag or a `<blockquote>` does not count either. The @mention of the requester is not
  part of the guard: the replies the poller delivered on 2026-12-28 to 31 carried none.
- Known limits of owner calls: one that is not a review, a code mapping or a trigger word gets no chat answer, only a desktop
  notification; `owner_keyword` has no dashboard field; `tests/teams/reply-loop.test.ts` lists the reply-building functions
  by hand, so a new one must be added there.
- Unknown senders are never classified; one that @mentions the owner gets a refusal. People without the grant get
  `deniedText`.
- After a review, audee itself (not the session) may approve a `ready` MR as the owner when `review.auto_approve` is
  on; see Review status and auto-approve.
- State (`~/.audee/state.json`): seen ids, the message trail, queued and running jobs (resumed from the start after a
  restart), review cooldown. Events: `~/.audee/events.jsonl`. Admin UI: see Dashboard.

## Fences
Every session runs with `persistSession: false`, `permissionPrompts: 'none'` and a PreToolUse gate that re-checks the
allow and deny lists (`src/fence/gate.ts`). Lists are in `src/fence/constants.ts`.

| Profile | Used by | Tools | MCP | Notable denials |
|---|---|---|---|---|
| `classifier` | message triage; with its own system prompt, the iam_trace extractor | none needed; the extractor gets none at all (`tools: []`, `--restricted`, `dontAsk`, no settings) | none | Bash, Edit, Write, Web, Agent, Workflow, gitlab |
| `review` | review | Claude Code defaults, `permissionMode: auto`, user/project settings | gitlab, kb | approve/merge/ship/update/create MR, play/retry jobs, `git push`, env/ps/security, KB writes, `~/.claude.json`, `~/.ssh`, `~/.audee`, `sh -c`-style shells, `pgrep`, `ScheduleWakeup` |
| `mapping` | code_mapping | Read, Glob, Grep, Edit, Write, Bash; `--restricted` | none loaded; the GDS data-contract and product-search tools are allowed | reads outside the folder; Bash only the exact probe commands; edits to the pinned skill |
| `kb_read` | kb_query | Read, Glob, Grep, Agent; `--restricted` | kb (read-only tools) | KB writes, `kb_search`, Skill, secret-shaped files, wiki inbox/people, repo config/secret globs |
| `mcp_read` | opt-in (Grafana) | none built in | configured server, listed read tools only | every write tool of that server |
| `iam_trace` | iam_trace | none built in; `--restricted` | iam-trace: `trace_identity`, `trace_key`, `search_logs`, `campaign_journey`, `list_services` (fixed in `IAM_TRACE_TOOLS`, never from config or dashboard); the gate also guards the `search_logs` filter and the trace ids | every other tool; Bash, Read, other MCP servers; a `search_logs` filter that is missing or blank, holds a comment, a line break, unbalanced parentheses, an unterminated string or a malformed escape, or holds `[ ] { } \|` or a backslash outside a string (`"`, `'` and backtick delimit strings); a `trace_key` `key`, `campaign_journey` `campaignId` or `trace_identity` `userId`/`roleId`/`gameId`/`serverId` over 128 characters or outside `[A-Za-z0-9_.:@\|-]` (empty or null counts as absent) |

Fences verified live on Claude Code 2.1.302 / Agent SDK 0.3.302 (see Fence baseline); the `iam_trace` fence is not
yet verified live (see iam_trace). `doctor` fails when the SDK or the bundled Claude Code is a
different version than the fences were verified on (`src/fence/verified.ts`); re-verify before upgrading.

## Auth and the API key guard
- Capability sessions for the owner and for teammates run on the owner's Team-seat login (`auth.owner` and
  `auth.teammates: subscription`, owner decision 2026-10-18, reversing the plan's API-key-for-teammates decision).
- Subscription sessions run the installed `claude` command through `deploy/claude.sh` on the config dir
  `auth.claude_config_dir` (default `~/.claude`: its login and settings), owner decision 2026-10-27. From 2026-10-22
  they ran through `deploy/claude-hack.sh` on `~/.claude-hack`. API-key sessions keep the SDK's bundled Claude Code.
- Two kinds of session load that dir's `settings.json`: `review` (user, project and local settings) and message triage (the
  `classifier` profile without its own system prompt). Every other session loads no settings.
- Owner decision 2026-12-31, advisor: no audee session uses it, whatever `advisorModel` those settings name. `sessionEnv`
  sets `CLAUDE_CODE_DISABLE_ADVISOR_TOOL=1` for every session, which also covers its subagents and workflow agents; there is
  no config key. In one large review, 20 advisor calls were over half of the workflow's cost.
- Owner decision 2026-12-31, effort: reviews run at `high`, set by the optional `capabilities.<name>.effort` (`low`, `medium`,
  `high`, `xhigh`, `max`). It is passed as `--effort` to every session of that capability (except the `iam_trace` extractor,
  which keeps `classifier.effort`) and wins over `effortLevel` and `modelSettings` in the settings, also for subagents and
  workflow agents on the session's model. An agent that sets its own `effort` keeps it (two `low` agents in the review
  workflow). Without the key, a review follows the settings it loads.
- Checked live 2026-12-31 on Claude Code 2.1.358 with the review profile and settings naming `advisorModel: fable` and
  `xhigh`: without the two changes the session ran at `xhigh` and called the advisor; with them the main session, a subagent
  and workflow agents ran at `high` (one with its own `low` stayed at `low`), and no advisor was attached or billed.
- To switch login, set `auth.claude_config_dir` (dashboard Settings, Auth, "Claude login") and save: the reload
  applies it to the next session, with no rebuild or restart. The picker offers Default (`~/.claude`, which removes
  the key), each [ccs](https://ccs.kaitran.ca) account that has an instance dir (saved as `~/.ccs/instances/<name>`,
  the dir `ccs <name>` runs Claude on), and Custom path for any other dir (for example `~/.claude-hack`). Owner
  decision 2026-12-18: pick by hand; no automatic failover when a login hits its usage limit, and audee still runs
  `claude`, never the `ccs` command. The admin API reads only the account names from `~/.ccs/config.yaml` (which also
  holds provider settings and tokens) and sends nothing else from it. A ccs path saved in another form (absolute, or
  with a trailing slash) shows as Custom path. For the default, `CLAUDE_CONFIG_DIR` stays unset, as setting it, even to `~/.claude`, changes
  where Claude Code looks for its login and `.claude.json`. Any other dir is passed as `CLAUDE_CONFIG_DIR`, review
  sessions load `<dir>/settings.json`, the review fence also denies `Read(<dir>/.claude.json)`, and `doctor` checks
  that the dir and its `.claude.json` (where that dir keeps its login) exist and that `<dir>/settings.json` holds no
  secret-named env key; a save that fails these checks is refused. MCP servers still come from `~/.claude.json`
  either way (review runs with a strict MCP config). The reload interrupts running sessions, so switch when the
  queue is idle, then run `audee doctor --probe` once: the reload does not prove the login works.
- The API key guard (phase 13) was never run: there was no `audee-anthropic` Keychain item then, so
  `FENCE_VERIFIED_ON.apiKeyGuard` is `null`. With teammates on the owner's login the guard does not gate them; `doctor`
  instead warns that Bash-capable grants (review, code_mapping) run as the owner and could reach the login token.
  Accepted risk: teammates are trusted colleagues, review and mapping run behind the fences above.
- The classifier runs on the owner's login (`classifier: { model: claude-haiku-5-5, auth: subscription }`, owner
  decision 2026-10-20). It ran on an API key (Keychain item `audee-anthropic`) through the LiteLLM gateway
  (`auth.base_url`) with `claude-opus-4-8` from 2026-10-18; to go back: `classifier: { model: claude-opus-4-8, auth:
  api_key }`. No other session uses the gateway now.

## Runbook
- Status: `launchctl print gui/$(id -u)/com.audee.agent | head`, `tail ~/.audee/audee.log`, `tail ~/.audee/events.jsonl`,
  or the dashboard (`node dist/cli.js dashboard` prints the sign-in link).
- Health: `node dist/cli.js doctor` (add `--probe` to run one owner session in the daemon environment).
- Deploy: merge to `main`, then in `~/personal/audee`, only while `state.json` `jobs` is empty: `git pull --ff-only &&
  pnpm install && pnpm build && launchctl kickstart -k gui/$(id -u)/com.audee.agent`. Restarting interrupts running
  sessions; they resume from the start (a review could post twice). Never switch branches or delete `dist/` in that
  checkout while the daemon runs; use a worktree for development.
- Config: edit `~/.audee/config.yaml` (back it up first) or use the dashboard, then kickstart. Adding a chat means adding
  it to `channels.teams.chats` and to the poller flow's chat list.
- Rerun: `node dist/cli.js rerun <MR URL | Teams message id>` queues the request again (ignores the review cooldown).
- Cancel: dashboard, or `POST /api/jobs/cancel {kind, key}` with the admin token; the requester gets the failure reply.
- No messages arriving: check the poller flow's run history (Graph request, file creation), then `~/.audee/failed`.
  Never go back to a Teams-trigger flow on these chats (5 subscriptions per user per chat).
- Rollback to Ciel: not drilled (task 14.5 descoped 2026-10-20 by owner decision; audee is refined in place). If ever
  needed: boot out `com.audee.agent`, move `~/.audee/processing/*` back to OneDrive `/Ciel/inbox`, bootstrap
  `~/Library/LaunchAgents/com.ciel.agent.plist`. Ciel reads the same inbox file format, so the poller flow should serve it.
