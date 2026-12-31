// Port of ciel/detect.go and the kb_query trigger from ciel/kbquery.go:21-49.
import type { Config } from '../config/schema.js';
import { buildOptions } from '../fence/profiles.js';
import { firstLine } from '../render/html.js';
import type { RunInput, runAgent } from '../runner/run.js';
import { type ChatMessage, principalOf, sender } from './message.js';

const TAG_RE = /<[^>]*>/gu;
const SPACE_RE = /[\s\p{Zs}]+/gu;
const HREF_RE = /href="([^"]+)"/gu;
const MENTION_RE = /<at\b[^>]*>.*?<\/at>/gisu;
const LINE_BREAK_RE = /<br\s*\/?>|<\/(?:p|div|pre|li)>/giu;
const NAMED_ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'", nbsp: ' ' };

// Go html.UnescapeString for the entities Teams emits: numeric ones and the common named ones.
export function unescapeHTML(s: string): string {
  return s.replace(/&(#[xX][0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/gu, (whole, body: string) => {
    try {
      if (body.startsWith('#x') || body.startsWith('#X')) return String.fromCodePoint(parseInt(body.slice(2), 16));
      if (body.startsWith('#')) return String.fromCodePoint(parseInt(body.slice(1), 10));
    } catch {
      return whole;
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? whole;
  });
}

// detect.go:24-35: flattens Teams HTML while keeping link targets, which may differ from the link text.
export function plainText(m: ChatMessage): string {
  let content = m.body.content ?? '';
  if (m.body.contentType === 'html') {
    const links = [...content.matchAll(HREF_RE)].map((x) => unescapeHTML(x[1] ?? ''));
    content = content.replaceAll('<br>', '\n').replace(TAG_RE, ' ');
    content = unescapeHTML(content) + ' ' + links.join(' ');
  }
  return content.replace(SPACE_RE, ' ').trim();
}

// detect.go:41-47: the message as the sender laid it out; unlike plainText it keeps newlines and tabs.
export function requestText(m: ChatMessage): string {
  let content = m.body.content ?? '';
  if (m.body.contentType === 'html') content = unescapeHTML(content.replace(LINE_BREAK_RE, '\n').replace(TAG_RE, ''));
  return content.replaceAll(' ', ' ').trim();
}

export type Decision = { addressedToMe: boolean; intent: string; mrUrls: string[]; summary: string };

// detect.go:109-118 decisionSchema
export const decisionSchema: Record<string, unknown> = {
  type: 'object',
  properties: {
    addressed_to_me: { type: 'boolean' },
    intent: { type: 'string', enum: ['review_mr', 'code_mapping', 'question', 'other'] },
    mr_urls: { type: 'array', items: { type: 'string' } },
    summary: { type: 'string' },
  },
  required: ['addressed_to_me', 'intent', 'mr_urls', 'summary'],
  additionalProperties: false,
};

// What the message trail may keep of a classify failure (ciel/watcher.go classifyFailure): never the model's text.
export class ClassifyError extends Error {
  constructor(message: string, readonly reason: 'classify timed out' | 'claude session failed' | 'classify returned no decision') {
    super(message);
    this.name = 'ClassifyError';
  }
}

export type ClassifySession = {
  run: typeof runAgent;
  model: string;
  effort: 'low' | 'medium' | 'high';
  timeoutMs: number;
  cwd: string;
  auth: 'subscription' | 'api_key';
  apiKeyItem?: string;
  baseUrl?: string;
  configDir?: string;
  signal: AbortSignal;
};

export type DetectorConfig = { aliases: string[]; mrUrlPattern: string; ownerKeyword: string; ownerIds: string[] };

const WORD_EDGE = '[^\\p{L}\\p{N}_]';
const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ciel/kbquery.go:21-24 wordEdge: an alias inside "update" or a token inside "kb_queryx" does not count.
export function tokenRe(token: string): RegExp {
  return new RegExp(`(?:^|${WORD_EDGE})${escapeRegExp(token)}(?:${WORD_EDGE}|$)`, 'iu');
}

// whole: the request is the whole message without @mention names, wherever the word stands; it counts as empty without a
// digit, since every id it could carry has one.
export type Trigger = { capability: string; token: string; whole?: boolean };

// kb_query, the fixed iam_trace word and every mcp_read capability's trigger word.
export function triggersOf(cfg: Config): Trigger[] {
  const out: Trigger[] = [{ capability: 'kb_query', token: 'kb_query' }];
  for (const [name, cap] of Object.entries(cfg.capabilities)) {
    if (cap.profile === 'mcp_read' && cap.trigger !== undefined) out.push({ capability: name, token: cap.trigger });
    if (cap.profile === 'iam_trace') out.push({ capability: name, token: 'iam_trace', whole: true });
  }
  return out;
}

export class Detector {
  readonly aliases: string[];
  private readonly mrRe: RegExp;
  private readonly ownerCallRe: RegExp | undefined;
  private readonly ownerIds: string[];
  meId: string;

  constructor(cfg: DetectorConfig, meId = '') {
    this.aliases = cfg.aliases;
    this.mrRe = new RegExp(cfg.mrUrlPattern, 'u');
    this.ownerIds = cfg.ownerIds;
    // Spaces and tags may come first, but not a tag that shows something: an @mention or emoji opens audee's own replies,
    // and a quote holds someone else's words.
    if (cfg.ownerKeyword !== '') this.ownerCallRe = new RegExp(`^((?:\\s|&nbsp;|<(?!(?:at|emoji|customemoji|img|blockquote)\\b)[^>]*>)*)${escapeRegExp(cfg.ownerKeyword)}(?=[\\s:,<]|&nbsp;|$)[:,]?`, 'iu');
    this.meId = meId;
  }

  static fromConfig(cfg: Config, meId = ''): Detector {
    return new Detector({ aliases: cfg.channels.teams.aliases, mrUrlPattern: cfg.channels.teams.mr_url_pattern, ownerKeyword: cfg.channels.teams.owner_keyword, ownerIds: cfg.people.find((p) => p.owner)?.ids ?? [] }, meId);
  }

  mentionsMe(m: ChatMessage): boolean {
    return (m.mentions ?? []).some((x) => x.mentioned?.user?.id === this.meId);
  }

  // The owner's message that starts with the keyword, as a teammate's @mention of the owner: keyword out, mention in.
  // Any other message gives undefined; audee posts as the owner, so its own replies must never match.
  ownerCall(m: ChatMessage): ChatMessage | undefined {
    const content = m.body.content ?? '';
    if (sender(m)?.id !== this.meId || !this.ownerIds.includes(principalOf(m) ?? '') || this.ownerCallRe?.test(content) !== true) return undefined;
    return { ...m, body: { ...m.body, content: content.replace(this.ownerCallRe, '$1') }, mentions: [...(m.mentions ?? []), { mentioned: { user: { id: this.meId } } }] };
  }

  // The message as the rest of audee reads it. From the owner's account only a call keeps a mention of the owner: a reply
  // of audee to the owner mentions them too, and must not pass for an earlier call.
  asRequest(m: ChatMessage): ChatMessage {
    return this.ownerCall(m) ?? (sender(m)?.id === this.meId ? { ...m, mentions: [] } : m);
  }

  // detect.go:67-81: the cheap filter that decides whether a message is worth a model call.
  isCandidate(m: ChatMessage, text: string): boolean {
    if (m.messageType !== 'message') return false;
    const s = sender(m);
    if (s === undefined) return false;
    if (s.id === this.meId) return this.ownerCall(m) !== undefined;
    if (this.mentionsMe(m) || this.mrRe.test(text)) return true;
    const lower = text.toLowerCase();
    return this.aliases.some((a) => a !== '' && lower.includes(a.toLowerCase()));
  }

  // kbquery.go:40-49: an alias as a whole word.
  namesAlias(text: string): boolean {
    return this.aliases.some((a) => a !== '' && tokenRe(a).test(text));
  }

  // kbquery.go:28-38, generalised: the first trigger word found, when the message addresses the user.
  capabilityToken(triggers: Trigger[], m: ChatMessage): { capability: string; question: string } | undefined {
    const text = requestText(m);
    for (const t of triggers) {
      const match = tokenRe(t.token).exec(text);
      if (match === null) continue;
      if (!(this.mentionsMe(m) || this.namesAlias(text))) return undefined;
      if (t.whole === true) {
        const request = requestText({ ...m, body: { ...m.body, content: (m.body.content ?? '').replace(MENTION_RE, '') } });
        return { capability: t.capability, question: /\d/u.test(request) ? request : '' };
      }
      const question = text.slice(match.index + match[0].length).trim().replace(/^[:\-– ]+/u, '');
      return { capability: t.capability, question };
    }
    return undefined;
  }

  kbQueryQuestion(m: ChatMessage): [string, boolean] {
    const hit = this.capabilityToken([{ capability: 'kb_query', token: 'kb_query' }], m);
    return hit === undefined ? ['', false] : [hit.question, true];
  }

  // detect.go:171-179
  prompt(history: ChatMessage[], msg: ChatMessage): string {
    let out = 'Earlier messages, oldest first:\n';
    for (const m of history) out += this.line(m) + '\n';
    return out + '\nNEW message:\n' + this.line(msg);
  }

  // detect.go:182-195: speakers are "the user" or a stable pseudonym, so no colleague names reach the model. An owner call
  // gets a pseudonym too: the classifier looks for requests made to the user, not by the user.
  line(m: ChatMessage): string {
    let who = 'someone';
    const s = sender(m);
    if (s !== undefined) who = s.id === this.meId && !this.mentionsMe(m) ? 'the user' : 'person-' + shortId(s.id);
    let text = plainText(m);
    if (this.mentionsMe(m)) text += ' [this message @mentions the user]';
    return `[${who}] ${text}`;
  }

  // detect.go:205-218: only URLs that match the pattern and appear verbatim in the conversation.
  validMRURLs(urls: string[], history: ChatMessage[], msg: ChatMessage): string[] {
    const corpus = [...history, msg].map((m) => plainText(m) + ' ').join('');
    const out: string[] = [];
    for (let u of urls) {
      u = u.replace(/[.,);]+$/u, '');
      const found = this.mrRe.exec(u)?.[0];
      if (found === u && corpus.includes(u) && !out.includes(u)) out.push(u);
    }
    return out;
  }

  // detect.go:123-169 Classify, on the classifier profile through the injected run.
  async classify(history: ChatMessage[], msg: ChatMessage, session: ClassifySession): Promise<Decision> {
    const options = buildOptions({ profile: 'classifier', cwd: session.cwd, mcpServers: {}, model: session.model, effort: session.effort, schema: decisionSchema, seatbelt: false });
    const input: RunInput = {
      options, prompt: this.prompt(history, msg), timeoutMs: session.timeoutMs, auth: session.auth,
      ...(session.apiKeyItem !== undefined ? { apiKeyItem: session.apiKeyItem } : {}),
      ...(session.baseUrl !== undefined ? { baseUrl: session.baseUrl } : {}),
      ...(session.configDir !== undefined ? { configDir: session.configDir } : {}), signal: session.signal,
    };
    let result;
    try {
      result = await session.run(input);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (/^timed out after /u.test(message)) throw new ClassifyError(`claude classify: ${message}`, 'classify timed out');
      throw new ClassifyError(`claude classify: ${message}`, 'claude session failed');
    }
    if (result.isError || result.structured === undefined || result.structured === null) {
      throw new ClassifyError(`claude classify returned no decision: ${firstLine(result.text)}`, 'classify returned no decision');
    }
    const s = result.structured as Record<string, unknown>;
    if (typeof s !== 'object' || typeof s['addressed_to_me'] !== 'boolean' || typeof s['intent'] !== 'string') {
      throw new ClassifyError('decode decision: not a decision object', 'classify returned no decision');
    }
    const urls = Array.isArray(s['mr_urls']) ? s['mr_urls'].filter((x): x is string => typeof x === 'string') : [];
    // An owner message only gets here through ownerCall, and the keyword addresses audee whatever the model says.
    return { addressedToMe: s['addressed_to_me'] || sender(msg)?.id === this.meId, intent: s['intent'], mrUrls: this.validMRURLs(urls, history, msg), summary: typeof s['summary'] === 'string' ? s['summary'] : '' };
  }
}

export function shortId(id: string): string {
  return id.length > 6 ? id.slice(0, 6) : id;
}
