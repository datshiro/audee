import { query, type Options, type SDKMessage, type SDKResultMessage, type SDKUserMessage, type Settings } from '@anthropic-ai/claude-agent-sdk';
import { apiKeyHelperCommand, CLAUDE_COMMAND, sessionEnv } from './env.js';

export type RunInput = {
  options: Options;
  prompt: string;
  timeoutMs: number;
  auth: 'subscription' | 'api_key';
  apiKeyItem?: string;
  baseUrl?: string; // API-key sessions only: an Anthropic-compatible gateway
  configDir?: string; // subscription sessions only: CLAUDE_CONFIG_DIR, when not ~/.claude
  tmpdir?: string;
  signal?: AbortSignal;
  extraEnv?: Record<string, string>; // tests only
  // Asked once, when a turn ends with no background work left: a returned prompt continues the same session.
  followUp?: (text: string) => string | undefined;
  stoppedAfterMs?: number; // tests only
  stalledAfterMs?: number; // tests only
};

// With followUp, how long the session may send nothing. When the CLI stops background work itself (at its budget cap)
// it starts no turn and sends no result, so the runner ends that turn. Anything else silent for longer than the
// 10-minute Bash limit is stuck, and the session is aborted.
const STOPPED_AFTER_MS = 30_000;
const STALLED_AFTER_MS = 15 * 60_000;
const SILENCE_TICK_MS = 500;

export type RunResult = {
  isError: boolean;
  text: string;
  structured?: unknown;
  costUsd?: number;
  turns?: number;
  sessionId?: string;
  denials: string[];
  toolUses: string[];
  // Tools whose call returned an error result, other than the calls already listed in denials. Always set by runAgent.
  toolErrors?: string[];
  // Background work was stopped before it finished, so the text may rest on partial work. Always set by runAgent.
  workStopped?: boolean;
  durationMs: number;
};

export class InterruptedError extends Error {
  constructor() {
    super('interrupted by shutdown');
    this.name = 'InterruptedError';
  }
}

// Returns a copy: the caller's Options (built once by buildOptions) are never mutated.
function withApiKeyHelper(options: Options, item: string | undefined): Options {
  if (item === undefined) throw new Error('api key auth requested but no keychain item is configured');
  const current: Settings = typeof options.settings === 'string' ? (JSON.parse(options.settings) as Settings) : { ...(options.settings ?? {}) };
  return { ...options, settings: { ...current, apiKeyHelper: apiKeyHelperCommand(item) } };
}

// The SDK appends the CLI's stderr to its errors, and the MCP config (tokens included) is on the CLI's command line,
// so every value that could hold a secret is replaced before the message reaches events, files or notifications.
function mcpSecrets(options: Options): string[] {
  const values: string[] = [];
  for (const server of Object.values(options.mcpServers ?? {})) {
    const s = server as { env?: unknown; headers?: unknown; args?: unknown; url?: unknown };
    for (const group of [s.env, s.headers]) {
      if (typeof group === 'object' && group !== null) {
        for (const v of Object.values(group)) {
          if (typeof v !== 'string') continue;
          values.push(v);
          const credential = /^(?:Basic|Bearer)\s+(\S+)$/i.exec(v)?.[1]; // the token alone can appear in an error too
          if (credential !== undefined) values.push(credential);
        }
      }
    }
    if (Array.isArray(s.args)) for (const a of s.args) if (typeof a === 'string') values.push(a);
    if (typeof s.url === 'string') values.push(s.url);
  }
  return values.filter((v) => v.length >= 8).sort((a, b) => b.length - a.length);
}

export function redactMcpSecrets(message: string, options: Options): string {
  let out = message;
  for (const v of mcpSecrets(options)) out = out.replaceAll(v, '[redacted]');
  return out;
}

type ToolCalls = { uses: string[]; names: Map<string, string>; errors: Array<{ id: string; name: string }> };

function collectToolCalls(message: SDKMessage, calls: ToolCalls): void {
  if (message.type === 'assistant') {
    for (const block of message.message.content) {
      if (block.type !== 'tool_use') continue;
      calls.uses.push(block.name);
      calls.names.set(block.id, block.name);
    }
  }
  if (message.type !== 'user' || !Array.isArray(message.message.content)) return;
  for (const block of message.message.content) {
    if (block.type !== 'tool_result' || block.is_error !== true) continue;
    const name = calls.names.get(block.tool_use_id);
    if (name !== undefined) calls.errors.push({ id: block.tool_use_id, name });
  }
}

// The session's input stays open while background work runs, so its completion notice still gets a turn.
// undefined ends the input, and with it the session.
function turns(first: string): { messages: AsyncIterable<SDKUserMessage>; send: (text: string | undefined) => void } {
  const pending: Array<string | undefined> = [];
  let wake: (() => void) | undefined;
  const user = (text: string): SDKUserMessage => ({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null });
  return {
    messages: (async function* () {
      yield user(first);
      for (;;) {
        while (pending.length === 0) await new Promise<void>((resolve) => { wake = resolve; });
        const text = pending.shift();
        if (text === undefined) return;
        yield user(text);
      }
    })(),
    send: (text) => {
      pending.push(text);
      wake?.();
    },
  };
}

export async function runAgent(input: RunInput): Promise<RunResult> {
  const started = Date.now();
  const options = input.auth === 'api_key' ? withApiKeyHelper(input.options, input.apiKeyItem) : input.options;
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, input.timeoutMs);
  const onAbort = (): void => controller.abort();
  if (input.signal?.aborted === true) controller.abort();
  else input.signal?.addEventListener('abort', onAbort, { once: true });

  const calls: ToolCalls = { uses: [], names: new Map(), errors: [] };
  let result: SDKResultMessage | undefined;
  const turnInput = input.followUp === undefined ? undefined : turns(input.prompt);
  let background = 0;
  let followedUp = false;
  let parked = false; // the last turn ended with background work running, and none has started since
  let workStopped = false;
  let stalled = false;
  const endTurn = (last: SDKResultMessage | undefined): void => {
    const next = followedUp || last?.subtype !== 'success' ? undefined : input.followUp?.(last.result);
    followedUp ||= next !== undefined;
    turnInput?.send(next);
  };
  const stalledAfterMs = input.stalledAfterMs ?? STALLED_AFTER_MS;
  let silentMs = 0; // counted in ticks, so the time a laptop sleeps does not count
  const silence = turnInput === undefined ? undefined : setInterval(() => {
    silentMs += SILENCE_TICK_MS;
    if (parked && background === 0) {
      if (silentMs < (input.stoppedAfterMs ?? STOPPED_AFTER_MS)) return;
      parked = false;
      workStopped = true;
      endTurn(result);
    } else if (silentMs >= stalledAfterMs) {
      stalled = true;
      controller.abort();
    }
  }, SILENCE_TICK_MS);
  try {
    const gateway = input.auth === 'api_key' && input.baseUrl !== undefined ? { ANTHROPIC_BASE_URL: input.baseUrl } : {};
    const configDir = input.auth === 'subscription' && input.configDir !== undefined ? { CLAUDE_CONFIG_DIR: input.configDir } : {};
    const env = { ...sessionEnv({ tmpdir: input.tmpdir }), ...gateway, ...configDir, ...(input.extraEnv ?? {}) };
    const executable = input.auth === 'subscription' ? { pathToClaudeCodeExecutable: CLAUDE_COMMAND } : {};
    for await (const message of query({ prompt: turnInput?.messages ?? input.prompt, options: { ...executable, ...options, env, abortController: controller } })) {
      silentMs = 0;
      collectToolCalls(message, calls);
      if (message.type === 'system' && message.subtype === 'background_tasks_changed') background = message.tasks.filter((t) => t.ambient !== true).length;
      if (message.type === 'system' && message.subtype === 'init') parked = false;
      if (message.type !== 'result') continue;
      result = message;
      parked = background > 0;
      if (!parked) endTurn(message);
    }
  } catch (e) {
    if (input.signal?.aborted === true) throw new InterruptedError();
    if (timedOut) throw new Error(`timed out after ${input.timeoutMs} ms`);
    if (stalled) throw new Error(`no progress for ${stalledAfterMs} ms`);
    throw new Error(`session failed: ${redactMcpSecrets(e instanceof Error ? e.message : String(e), options)}`);
  } finally {
    turnInput?.send(undefined);
    clearTimeout(timer);
    clearInterval(silence);
    input.signal?.removeEventListener('abort', onAbort);
  }
  if (input.signal?.aborted === true) throw new InterruptedError();
  if (timedOut) throw new Error(`timed out after ${input.timeoutMs} ms`);
  if (stalled) throw new Error(`no progress for ${stalledAfterMs} ms`);
  if (result === undefined) throw new Error('session failed: no result message');
  // A denied call also comes back as an error result; it is counted once, as a denial.
  const deniedIds = new Set(result.permission_denials.map((d) => d.tool_use_id));
  return {
    isError: result.is_error,
    text: result.subtype === 'success' ? result.result : result.errors.join('\n'),
    structured: result.subtype === 'success' ? result.structured_output : undefined,
    costUsd: result.total_cost_usd,
    turns: result.num_turns,
    sessionId: result.session_id,
    denials: result.permission_denials.map((d) => d.tool_name),
    toolUses: calls.uses,
    toolErrors: calls.errors.filter((e) => !deniedIds.has(e.id)).map((e) => e.name),
    workStopped,
    durationMs: Date.now() - started,
  };
}
