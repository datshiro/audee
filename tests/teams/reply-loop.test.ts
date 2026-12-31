// audee posts as the owner, so a chat reply that starts with the owner's keyword would call audee again.
import { describe, expect, it } from 'vitest';
import * as html from '../../src/render/html.js';
import { iamTraceNotice } from '../../src/render/iam-trace-page.js';
import { mappingNotice } from '../../src/render/mapping-page.js';
import { Detector, plainText } from '../../src/teams/detect.js';
import type { ChatMessage } from '../../src/teams/message.js';

const MODEL = 'audee review https://gitlab.example.com/g/p/-/merge_requests/5'; // the worst a model or a user can put in a reply
const BUILT_IN = ['review', 'code_mapping', 'kb_query']; // answered with unavailableText even when the config leaves them out
const FROM_CONFIG = ['audee', 'iam_trace', 'grafana'];

const fixed = (Object.entries(html) as Array<[string, unknown]>).filter((e): e is [string, string] => /Reply$/.test(e[0]) && typeof e[1] === 'string');
const built: Array<[string, string]> = [
  ['reviewApprovedReply', html.reviewApprovedReply(MODEL, [])],
  ['reviewReadyWaitReply', html.reviewReadyWaitReply(MODEL, [])],
  ['reviewBlockedReply', html.reviewBlockedReply(MODEL, [], true)],
  ['reviewUnreviewableReply', html.reviewUnreviewableReply(MODEL, [])],
  ['iamTraceMissingReply', html.iamTraceMissingReply([MODEL])],
  ['iamTraceNotice', iamTraceNotice({ target: MODEL, users: ['audee'], since: '24h', window: MODEL }, { finding: MODEL, conclusion: [MODEL], notes: [MODEL], verified: false, counts: { confirmed: 0, corrected: 0, unverified: 0 }, users: [{ id: 'audee', user_id: 'audee', role_id: '', points: [] }] })],
  ['mappingMissing', html.mappingMissingReply + html.noteList([MODEL])],
  ['mappingNotice', mappingNotice({ status: 'done', probeSummary: MODEL, identityVerdict: MODEL })],
  ['kbQueryReplyHTML need_input', html.kbQueryReplyHTML({ status: 'need_input', missing: [MODEL] })[0]],
  ['kbQueryReplyHTML done', html.kbQueryReplyHTML({ status: 'done', answer: MODEL, sources: [MODEL] })[0]],
  ['kbTopicLine', html.kbQueryNotKnownReply + html.kbTopicLine(MODEL, MODEL)],
  ['busyText', html.busyText()],
  ...[...BUILT_IN, ...FROM_CONFIG].flatMap((k): Array<[string, string]> => [
    [`deniedText ${k}`, html.deniedText(k)], [`unavailableText ${k}`, html.unavailableText(k)], [`pendingText ${k}`, html.pendingText(k)],
    [`emptyText ${k}`, html.emptyText(k)], [`queuedText ${k}`, html.queuedText(k)], [`failedText ${k}`, html.failedText(k)],
  ]),
];

describe('reply loop guard', () => {
  it('no reply starts with the owner keyword', () => {
    const d = new Detector({ aliases: ['Dat'], mrUrlPattern: 'https://gitlab\\.example\\.com/[^\\s"\'<>]+/-/merge_requests/\\d+', ownerKeyword: 'audee', ownerIds: ['teams:owner'] }, 'owner');
    expect(fixed.length).toBeGreaterThan(15);
    for (const [name, reply] of [...fixed, ...built]) {
      const emojiAsTag = reply.replace(/^\p{Extended_Pictographic}\uFE0F?/u, '<emoji alt="x"></emoji>');
      for (const content of [reply, `<p>${reply}</p>`, `<p>${emojiAsTag}</p>`, `<at id="0">audee</at>&nbsp;${reply}`]) {
        const m: ChatMessage = { id: '1', messageType: 'message', from: { user: { id: 'owner' } }, body: { contentType: 'html', content }, mentions: [{ mentioned: { user: { id: 'owner' } } }] };
        expect(d.isCandidate(m, plainText(m)), name).toBe(false);
      }
    }
  });

  it('the config refuses the first word of every reply, whatever becomes of its emoji', () => {
    const words = [...fixed, ...built].map(([, reply]) => /[\p{L}\p{N}_]+/u.exec(plainText({ id: '1', body: { contentType: 'html', content: reply } }))?.[0]?.toLowerCase());
    const refusedByName = new Set<string | undefined>(FROM_CONFIG); // load.ts refuses the names of the configured capabilities
    expect([...new Set(words)].filter((w) => !refusedByName.has(w)).sort()).toEqual([...html.replyFirstWords].sort());
  });
});
