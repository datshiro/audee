// Port of Ciel's MR review (ciel/actions.go) onto the review profile.
import type { McpServerConfig } from '@anthropic-ai/claude-agent-sdk';
import { claudeConfigDir } from '../authz/people.js';
import { expandHome } from '../config/load.js';
import type { Capability as CapabilityConfig } from '../config/schema.js';
import { REVIEW_JIRA_ALIAS, REVIEW_JIRA_SERVER, REVIEW_MCP_SERVERS } from '../fence/constants.js';
import { loadMcpServers } from '../fence/mcp-servers.js';
import { buildOptions } from '../fence/profiles.js';
import { failedReply, firstLine, replyHTML, reviewApprovedReply, reviewBlockedReply, reviewReadyWaitReply, reviewUnreviewableReply } from '../render/html.js';
import { leaksSecret } from '../render/secrets.js';
import { runeSlice } from '../render/text.js';
import { InterruptedError, type RunResult } from '../runner/run.js';
import { type ApprovalDecision, approvalDecision, connectGitLabMr, type GitLabMr, mrRef } from './gitlab-mr.js';
import { capabilityConfig, sessionEvent, sessionInput } from './session.js';
import type { Capability, CapabilityContext, CapabilityOutcome } from './types.js';

// actions.go:20-26
export const unattendedIntro = `

You are running unattended from a chat watcher; nobody can answer questions.
MCP servers may still be starting when this session begins. Before starting the review, run ToolSearch
with "select:mcp__gitlab__list_mrs". If it is not found, run \`sleep 5\` and search again, up to 12 times.
Start the review only once it is found; if it never appears, review anyway and say that GitLab was unavailable.
If the review runs a background workflow, wait for its completion notice; do not schedule a wakeup or poll for it.
When it returns, judge the MR from its result. If you need more than the result shows, Read the report at its
report_path; do not Read files outside your working directory. When its status is done, a refused read does not
make the MR unreviewable.
`;

// actions.go:28-32
export const postFindingsAnswer = `Publishing: the user wants confirmed findings posted on the MR. If the review asks whether to post
them, the answer is "Post review comments on the MR". If it asks whether to acknowledge a clean High-risk MR, the answer is
"Post the acknowledgement", so the author sees the result. If it asks what to do when only the independent audit, an
incomplete security scan or an unfinished or undecided goroutine-leak check blocks a review with no findings, the answer is "Post a needs-human-review note", never
"Post the acknowledgement anyway". Post every finding as an inline diff comment on its
file and line (mcp__gitlab__post_review_findings with file and new_line); only a finding whose line is not in the
diff may fall back to a general note. Then add one summary comment (mcp__gitlab__comment_mr).
If it asks whether to carry out its follow-ups on earlier threads, the answer is "Carry out the thread follow-ups": reply,
resolve or reopen exactly as its action list says, and touch no other thread.
If the review skipped the acknowledgement or the needs-human-review note because one for the same head commit already
exists, post nothing more; that counts as posted.
If you end up posting nothing on the MR (for example a rule says to post nothing), still post one short comment
with mcp__gitlab__comment_mr saying the review ran and why nothing was posted, unless GitLab is unreachable.
That comment does not count as posting: finish with "REVIEW_POSTED: no: <the same reason>".
`;

// actions.go:34-36
export const reportOnlyAnswer = `Publishing: the user wants findings kept off the MR. If the review asks whether to post them,
the answer is "Leave it report-only"; do not post findings any other way.
`;

// actions.go:38-41
export const ticketUnavailable = `If the Jira ticket cannot be read (for example the Atlassian connector needs authorization), that alone
does not make the code review untrustworthy: judge the MR on the code review and post as you would for that result.
In the acknowledgement or summary, replace the ticket line with "_Ticket <key> not checked (<reason>)._".
`;

// actions.go:43-46
export const unattendedOutro = `If any other step would ask the user something, take the option that posts nothing extra.
Never approve or merge the MR yourself; only report its status.
Finish your answer with exactly two final lines.
First: "REVIEW_STATUS: ready: <reason>" only when the review skill judged the MR clean (its clean: true, acknowledgement posted),
"REVIEW_STATUS: blocked: <reason>" when there are findings, lint blocks, ticket gaps or an audit objection,
otherwise "REVIEW_STATUS: unreviewable: <reason>". The reason is at most 15 words, in Vietnamese, naming the main blocker
categories with counts (for example "2 lỗi blocker, ticket thiếu tiêu chí AC-3"), with no links.
Last: "REVIEW_POSTED: yes" if you posted anything on the MR (inline comments, a summary or an acknowledgement),
or if the review skipped the acknowledgement (or the needs-human-review note) because one for the
same head commit already exists,
otherwise "REVIEW_POSTED: no: <short reason>".`;

// Sent once into the same session when it stops without its closing lines, for example after a workflow that
// failed or never reported back.
export const finishReviewPrompt = `You stopped without the two closing lines, so the review is not finished.
If the review workflow failed or returned no result, review the MR yourself from its diff against the target branch.
If you have not published yet, publish as instructed above. Then finish with exactly the two closing lines:
"REVIEW_STATUS: ..." and then "REVIEW_POSTED: ...".`;

export const reviewPostedMarker = 'REVIEW_POSTED:';
export const maxStatusReasonWords = 15;

export type ReviewStatus = 'ready' | 'blocked' | 'unreviewable';
export type ReviewResult = { posted: boolean; reason: string; status: ReviewStatus; statusReason: string };

const clipWords = (s: string, n: number): string => s.trim().split(/\s+/).filter((w) => w !== '').slice(0, n).join(' ');

const statusLine = /^REVIEW_STATUS:\s*(ready|blocked|unreviewable)\s*(?::\s*(.*))?$/i;
const nonEmptyLines = (text: string): string[] => text.split('\n').map((l) => l.trim()).filter((l) => l !== '');

export function reviewFinished(text: string): boolean {
  const lines = nonEmptyLines(text);
  return (lines.at(-1) ?? '').startsWith(reviewPostedMarker) && statusLine.test(lines.at(-2) ?? '');
}

// Only the session's own closing lines count: the status must be the line right before the final REVIEW_POSTED
// line, so a status quoted from MR text earlier in the output cannot pass. Anything else is unreviewable, and
// ready without anything posted cannot be trusted as clean.
function reviewStatus(text: string, posted: boolean, reason: string): { status: ReviewStatus; statusReason: string } {
  const m = reviewFinished(text) ? statusLine.exec(nonEmptyLines(text).at(-2) ?? '') : null;
  if (m === null) {
    return { status: 'unreviewable', statusReason: posted ? 'the review did not report a status' : reason };
  }
  const status = (m[1] ?? '').toLowerCase() as ReviewStatus;
  if (status === 'ready' && !posted) return { status: 'unreviewable', statusReason: reason };
  return { status, statusReason: clipWords(m[2] ?? '', maxStatusReasonWords) };
}

// actions.go:319-325
export function reviewPrompt(template: string, mrUrl: string, postFindings: boolean): string {
  const answer = postFindings ? postFindingsAnswer : reportOnlyAnswer;
  return template.replaceAll('{url}', mrUrl) + unattendedIntro + answer + ticketUnavailable + unattendedOutro;
}

// config.go reviewPromptTemplate: the prompt of the first route matching mrUrl, or the default prompt.
export function reviewPromptTemplate(cap: CapabilityConfig, mrUrl: string): string {
  for (const r of cap.routes) if (new RegExp(r.match).test(mrUrl)) return r.prompt;
  return cap.prompt ?? '/apo-review-mr {url} --security';
}

// actions.go:356-388 parseReviewOutput, reading RunResult.text
export function parseReviewOutput(result: RunResult): ReviewResult {
  if (result.isError) throw new Error(`review reported an error: ${firstLine(result.text)}`);
  const text = result.text;
  const i = text.lastIndexOf(reviewPostedMarker);
  if (i < 0) return { posted: false, reason: 'the review did not say whether it posted anything', ...reviewStatus(text, false, 'the review did not say whether it posted anything') };
  const answer = firstLine(text.slice(i + reviewPostedMarker.length)).trim();
  if (answer.toLowerCase().startsWith('yes')) return { posted: true, reason: '', ...reviewStatus(text, true, '') };
  let reason = answer;
  if (reason.toLowerCase().startsWith('no')) reason = reason.slice(2).trim().replace(/^:/, '').trim();
  if (reason === '') reason = 'no reason given';
  return { posted: false, reason, ...reviewStatus(text, false, reason) };
}

// gitlab and kb from ~/.claude.json, plus Jira when audee's mcp_servers defines it, under the connector's name.
function reviewMcpServers(ctx: CapabilityContext): Record<string, McpServerConfig> {
  const servers = loadMcpServers(REVIEW_MCP_SERVERS, ctx.secrets, ctx.userConfigPath);
  const own = ctx.cfg.mcp_servers[REVIEW_JIRA_SERVER];
  if (own === undefined) return servers;
  const jira = loadMcpServers([REVIEW_JIRA_SERVER], ctx.secrets, ctx.userConfigPath, { [REVIEW_JIRA_SERVER]: own })[REVIEW_JIRA_SERVER];
  return jira === undefined ? servers : { ...servers, [REVIEW_JIRA_ALIAS]: jira };
}

// Opens glab-mcp for one step and always closes it. Any failure yields undefined, which never approves.
async function withGitLab<T>(ctx: CapabilityContext, fn: (gl: GitLabMr) => Promise<T>): Promise<T | undefined> {
  let gl: GitLabMr | undefined;
  try {
    gl = await (ctx.gitlab ?? (() => connectGitLabMr(ctx.secrets, ctx.userConfigPath, ctx.signal)))();
    return await fn(gl);
  } catch (e) {
    console.error(`review: GitLab step failed: ${(e as Error).name}`); // never the message: it may carry tool text
    return undefined;
  } finally {
    if (gl !== undefined) await gl.close().catch(() => {});
  }
}

const stoppedReason = 'review bị dừng giữa chừng, thiếu kết quả';
const postingTools = ['mcp__gitlab__comment_mr', 'mcp__gitlab__post_review_findings'];
const fallbackNoteReason = 'phiên review bị lỗi';
const maxNoteReasonChars = 300;

// audee's own note for a review that left nothing on the MR. The reason is model text: dropped if it looks like a
// secret, and capped. Never session output or error text.
export function fallbackNote(reason: string, knownSecrets: string[]): string {
  const safe = reason.trim() === '' || leaksSecret([reason], knownSecrets) ? '' : `: ${runeSlice(reason.trim(), maxNoteReasonChars)}`;
  return `⚠️ audee chưa review xong MR này${safe}. Chưa có nhận xét nào được đăng, Đạt sẽ xem lại.`;
}

export const review: Capability = async (ctx) => {
  const cap = capabilityConfig(ctx);
  const mrUrl = ctx.job.mrUrl ?? '';
  const started = Date.now();
  const secrets = Object.values(ctx.secrets);
  // Something always lands on the MR when posting is on: a session that posted nothing gets audee's note.
  const noteIfSilent = async (reason: string, result?: RunResult): Promise<void> => {
    if (!cap.post_findings || result?.toolUses.some((t) => postingTools.includes(t)) === true) return;
    await withGitLab(ctx, (gl) => gl.comment(mrRef(mrUrl), fallbackNote(reason, secrets)));
  };
  const fail = async (reason: string, result?: RunResult): Promise<CapabilityOutcome> => {
    await noteIfSilent(fallbackNoteReason, result);
    return {
      reply: { html: replyHTML(failedReply, mrUrl) },
      notifyOwner: `review failed: ${mrUrl}`,
      forgetReview: mrUrl,
      event: { ...sessionEvent(result, Date.now() - started), kind: 'review', status: 'failed', reason, mrUrl },
    };
  };
  let options;
  const configDir = claudeConfigDir(ctx.cfg);
  try {
    options = buildOptions({
      profile: 'review', cwd: expandHome(cap.workdir ?? '~/.claude/kb'),
      mcpServers: reviewMcpServers(ctx), ...(configDir !== undefined ? { configDir } : {}),
      model: cap.model, ...(cap.budget_usd !== undefined ? { budgetUsd: cap.budget_usd } : {}), seatbelt: cap.seatbelt,
    });
  } catch (e) {
    return fail((e as Error).message);
  }
  const prompt = reviewPrompt(reviewPromptTemplate(cap, mrUrl), mrUrl, cap.post_findings);
  // The head the review starts from; the approval must be for this same head. Not held open during the session.
  const before = cap.auto_approve ? await withGitLab(ctx, (gl) => gl.getMr(mrRef(mrUrl))) : undefined;
  let result: RunResult;
  try {
    result = await ctx.run({ ...sessionInput(ctx, cap, options, prompt), followUp: (text) => (reviewFinished(text) ? undefined : finishReviewPrompt) });
  } catch (e) {
    if (e instanceof InterruptedError) throw e;
    return fail((e as Error).message);
  }
  let res: ReviewResult;
  try {
    res = parseReviewOutput(result);
  } catch (e) {
    return fail((e as Error).message, result);
  }
  if (result.workStopped === true && res.status === 'ready') res = { ...res, status: 'unreviewable', statusReason: stoppedReason };
  if (!res.posted) await noteIfSilent(res.statusReason, result);
  const base = { ...sessionEvent(result, Date.now() - started), kind: 'review', mrUrl };
  if (res.status === 'ready' && cap.auto_approve) {
    const ownerGitlab = ctx.cfg.people.find((p) => p.owner)?.gitlab;
    const decided = await withGitLab(ctx, async (gl): Promise<ApprovalDecision> => {
      const ref = mrRef(mrUrl);
      const after = await gl.getMr(ref);
      const ackFound = ownerGitlab !== undefined && await gl.hasPassAck(ref, after.sha, ownerGitlab);
      const d = approvalDecision({ autoApprove: true, status: res.status, before, after, ackFound, requesterGitlab: ctx.person.gitlab, ownerGitlab, statusReason: res.statusReason });
      if (!d.approve) return d;
      try {
        await gl.approve(ref, d.sha);
      } catch (e) {
        console.error(`review: approve_mr failed: ${(e as Error).name}`);
        return { approve: false, why: 'không chắc đã approve được, Đạt kiểm tra lại' };
      }
      return d;
    });
    const d: ApprovalDecision = decided ?? { approve: false, why: 'không gọi được GitLab' };
    if (d.approve) {
      return {
        reply: { html: replyHTML(reviewApprovedReply(res.statusReason, secrets), mrUrl) },
        notifyOwner: `review approved as owner: ${mrUrl}`,
        event: { ...base, status: 'approved', reason: res.statusReason },
      };
    }
    return {
      reply: { html: replyHTML(reviewReadyWaitReply(d.why, secrets), mrUrl) },
      notifyOwner: `review ready, not approved (${d.why}): ${mrUrl}`,
      event: { ...base, status: 'ready', reason: d.why },
    };
  }
  const html = res.status === 'ready' ? reviewReadyWaitReply(res.statusReason, secrets)
    : res.status === 'blocked' ? reviewBlockedReply(res.statusReason, secrets, res.posted)
    : reviewUnreviewableReply(res.statusReason, secrets);
  return {
    reply: { html: replyHTML(html, mrUrl) },
    notifyOwner: `review ${res.status}: ${mrUrl}`,
    event: { ...base, status: res.status, reason: res.statusReason },
  };
};
