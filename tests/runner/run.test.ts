import { chmod, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { InterruptedError, runAgent, type RunInput } from '../../src/runner/run.js';

const fixture = (name: string): string => fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));
const SLOW = fixture('fake-claude-slow.sh');
const FAILING = fixture('fake-claude.sh');
const ENV_DUMP = fixture('fake-claude-env.sh');
const STDERR_ARGV = fixture('fake-claude-stderr-argv.sh');
const STREAM = fixture('fake-claude-stream.mjs');

async function pidGone(pid: number, withinMs: number): Promise<boolean> {
  const deadline = Date.now() + withinMs;
  while (Date.now() < deadline) {
    try {
      process.kill(pid, 0);
    } catch {
      return true;
    }
    await sleep(250);
  }
  return false;
}

describe('runner', () => {
  const savedKey = process.env['ANTHROPIC_API_KEY'];
  afterEach(() => {
    if (savedKey === undefined) delete process.env['ANTHROPIC_API_KEY'];
    else process.env['ANTHROPIC_API_KEY'] = savedKey;
  });

  it('TestRunnerTimesOut', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'audee-run-'));
    const pidOut = join(dir, 'pid');
    const started = Date.now();
    await expect(runAgent({ options: { pathToClaudeCodeExecutable: SLOW }, prompt: 'x', timeoutMs: 1000, auth: 'subscription', extraEnv: { FAKE_CLAUDE_PID_OUT: pidOut } })).rejects.toThrow('timed out');
    expect(Date.now() - started).toBeLessThan(5000);
    const pid = Number((await readFile(pidOut, 'utf8')).trim());
    expect(pid).toBeGreaterThan(0);
    expect(await pidGone(pid, 10_000)).toBe(true);
  }, 20_000);

  it('TestRunnerInterrupted', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'audee-run-'));
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 500);
    await expect(runAgent({ options: { pathToClaudeCodeExecutable: SLOW }, prompt: 'x', timeoutMs: 10_000, auth: 'subscription', signal: controller.signal, extraEnv: { FAKE_CLAUDE_PID_OUT: join(dir, 'pid') } })).rejects.toBeInstanceOf(InterruptedError);
  }, 20_000);

  it('TestRunnerWrapsFailure', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'audee-run-'));
    await expect(runAgent({ options: { pathToClaudeCodeExecutable: FAILING }, prompt: 'x', timeoutMs: 10_000, auth: 'subscription', extraEnv: { FAKE_CLAUDE_ARGV_OUT: join(dir, 'argv') } })).rejects.toThrow(/^session failed: /);
  }, 20_000);

  it('TestRunnerApiKeyUsesHelper', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'audee-run-'));
    const argvOut = join(dir, 'argv');
    const envOut = join(dir, 'env');
    process.env['ANTHROPIC_API_KEY'] = 'must-not-leak';
    const options = { pathToClaudeCodeExecutable: ENV_DUMP, settings: { permissions: { blockReadsOutsideWorkingDirectories: true } } };
    const before = JSON.stringify(options);
    await expect(runAgent({ options, prompt: 'x', timeoutMs: 10_000, auth: 'api_key', apiKeyItem: 'audee-anthropic', extraEnv: { FAKE_CLAUDE_ARGV_OUT: argvOut, FAKE_CLAUDE_ENV_OUT: envOut } })).rejects.toThrow(/^session failed: /);
    const argv = (await readFile(argvOut, 'utf8')).split('\n');
    const settings = JSON.parse(argv[argv.indexOf('--settings') + 1] ?? '{}') as { apiKeyHelper?: string; permissions?: unknown };
    expect(settings.apiKeyHelper).toMatch(/api-key-helper\.sh audee-anthropic$/);
    expect(settings.permissions).toEqual({ blockReadsOutsideWorkingDirectories: true });
    expect(JSON.stringify(options)).toBe(before);
    const env = (await readFile(envOut, 'utf8')).split('\n');
    expect(env.some((l) => l.startsWith('ANTHROPIC_API_KEY='))).toBe(false);
    expect(env.some((l) => l.startsWith('USER='))).toBe(true);
    expect(env.some((l) => l.startsWith('CLAUDE_CONFIG_DIR='))).toBe(false);
    await expect(runAgent({ options, prompt: 'x', timeoutMs: 1000, auth: 'api_key' })).rejects.toThrow('no keychain item is configured');
  }, 20_000);

  it('TestRunnerRedactsMcpSecretsFromErrors', async () => {
    const token = 'FAKETOKEN-redact-7c2e91';
    const options = {
      pathToClaudeCodeExecutable: STDERR_ARGV,
      mcpServers: {
        grafana: { command: 'grafana-mcp', env: { GRAFANA_SERVICE_ACCOUNT_TOKEN: token } },
        remote: { type: 'http' as const, url: 'https://mcp.example/sse?key=url-secret-91', headers: { Authorization: 'Bearer header-secret-55' } },
      },
    };
    const err = await runAgent({ options, prompt: 'x', timeoutMs: 10_000, auth: 'subscription' }).then(
      () => { throw new Error('the session should have failed'); },
      (e: unknown) => e as Error,
    );
    expect(err.message).toMatch(/^session failed: /);
    expect(err.message).toContain('stderr: fatal: bad args:'); // the CLI's output is kept, only the values go
    expect(err.message).toContain('[redacted]');
    for (const secret of [token, 'url-secret-91', 'header-secret-55']) expect(err.message).not.toContain(secret);
  }, 20_000);

  it('TestRunnerGatewayOnlyForApiKey', async () => {
    const gateway = 'https://gateway.example/litellm';
    const dump = async (auth: 'subscription' | 'api_key'): Promise<string[]> => {
      const dir = await mkdtemp(join(tmpdir(), 'audee-run-'));
      const envOut = join(dir, 'env');
      await runAgent({ options: { pathToClaudeCodeExecutable: ENV_DUMP }, prompt: 'x', timeoutMs: 10_000, auth, apiKeyItem: 'audee-anthropic', baseUrl: gateway, extraEnv: { FAKE_CLAUDE_ARGV_OUT: join(dir, 'argv'), FAKE_CLAUDE_ENV_OUT: envOut } }).catch(() => undefined);
      return (await readFile(envOut, 'utf8')).split('\n');
    };
    expect(await dump('api_key')).toContain(`ANTHROPIC_BASE_URL=${gateway}`);
    expect((await dump('subscription')).some((l) => l.startsWith('ANTHROPIC_BASE_URL='))).toBe(false); // the login never goes to the gateway
  }, 20_000);

  it('TestSubscriptionRunsInstalledClaudeOnDefaultConfig', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'audee-run-'));
    const configOut = join(dir, 'config-dir');
    await writeFile(join(dir, 'claude'), `#!/bin/sh\necho "config=$CLAUDE_CONFIG_DIR" > "${configOut}"\n`);
    await chmod(join(dir, 'claude'), 0o755);
    await runAgent({ options: {}, prompt: 'x', timeoutMs: 10_000, auth: 'subscription', extraEnv: { PATH: `${dir}:${process.env['PATH'] ?? ''}` } }).catch(() => undefined);
    expect((await readFile(configOut, 'utf8')).trim()).toBe('config='); // unset: claude uses ~/.claude
  }, 20_000);

  it('TestSubscriptionConfigDirReachesClaude', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'audee-run-'));
    const configOut = join(dir, 'config-dir');
    await writeFile(join(dir, 'claude'), `#!/bin/sh\necho "config=$CLAUDE_CONFIG_DIR" > "${configOut}"\n`);
    await chmod(join(dir, 'claude'), 0o755);
    await runAgent({ options: {}, prompt: 'x', timeoutMs: 10_000, auth: 'subscription', configDir: '/Users/x/.claude-hack', extraEnv: { PATH: `${dir}:${process.env['PATH'] ?? ''}` } }).catch(() => undefined);
    expect((await readFile(configOut, 'utf8')).trim()).toBe('config=/Users/x/.claude-hack');
  }, 20_000);

  it('TestApiKeyIgnoresConfigDir', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'audee-run-'));
    const envOut = join(dir, 'env');
    await runAgent({ options: { pathToClaudeCodeExecutable: ENV_DUMP }, prompt: 'x', timeoutMs: 10_000, auth: 'api_key', apiKeyItem: 'audee-anthropic', configDir: '/Users/x/.claude-hack', extraEnv: { FAKE_CLAUDE_ARGV_OUT: join(dir, 'argv'), FAKE_CLAUDE_ENV_OUT: envOut } }).catch(() => undefined);
    expect((await readFile(envOut, 'utf8')).split('\n').some((l) => l.startsWith('CLAUDE_CONFIG_DIR='))).toBe(false);
  }, 20_000);

  it('turns the advisor off in every session, on either auth', async () => {
    for (const auth of ['subscription', 'api_key'] as const) {
      const dir = await mkdtemp(join(tmpdir(), 'audee-run-'));
      const envOut = join(dir, 'env');
      await runAgent({ options: { pathToClaudeCodeExecutable: ENV_DUMP }, prompt: 'x', timeoutMs: 10_000, auth, apiKeyItem: 'audee-anthropic', extraEnv: { FAKE_CLAUDE_ARGV_OUT: join(dir, 'argv'), FAKE_CLAUDE_ENV_OUT: envOut } }).catch(() => undefined);
      expect((await readFile(envOut, 'utf8')).split('\n'), auth).toContain('CLAUDE_CODE_DISABLE_ADVISOR_TOOL=1');
    }
  }, 20_000);

  describe('follow-up turn', () => {
    const task = { task_id: 't1', task_type: 'local_workflow', description: 'review' };
    const tasks = (list: unknown[]): unknown => ({ type: 'system', subtype: 'background_tasks_changed', tasks: list });
    const init = { type: 'system', subtype: 'init', session_id: 's', uuid: 'i' };
    async function stream(turns: unknown[][], followUp?: (text: string) => string | undefined, limits: Pick<RunInput, 'stoppedAfterMs' | 'stalledAfterMs'> = {}) {
      const dir = await mkdtemp(join(tmpdir(), 'audee-run-'));
      const log = join(dir, 'inputs');
      await writeFile(log, '');
      const asked: string[] = [];
      const res = await runAgent({
        options: { pathToClaudeCodeExecutable: STREAM }, prompt: 'review it', timeoutMs: 10_000, auth: 'subscription',
        extraEnv: { FAKE_TURNS: JSON.stringify(turns), FAKE_STREAM_LOG: log },
        ...(followUp !== undefined ? { followUp: (t: string) => { asked.push(t); return followUp(t); } } : {}),
        ...limits,
      });
      const inputs = (await readFile(log, 'utf8')).split('\n').filter((l) => l !== '').map((l) => JSON.parse(l) as string);
      return { res, inputs, asked };
    }

    it('continues the session once when the turn ends unfinished', async () => {
      const { res, inputs, asked } = await stream([[{ result: 'started' }], [{ result: 'DONE' }]], (t) => (t.includes('DONE') ? undefined : 'finish it'));
      expect(inputs).toEqual(['review it', 'finish it']);
      expect(asked).toEqual(['started']);
      expect(res.text).toBe('DONE');
    }, 20_000);

    it('asks only once', async () => {
      const { res, inputs } = await stream([[{ result: 'a' }], [{ result: 'b' }]], () => 'again');
      expect(inputs).toEqual(['review it', 'again']);
      expect(res.text).toBe('b');
    }, 20_000);

    it('waits for background work before deciding', async () => {
      const { res, inputs, asked } = await stream([[tasks([task]), { result: 'waiting' }, { delay: 300 }, tasks([]), { result: 'DONE' }]], (t) => (t.includes('DONE') ? undefined : 'finish it'));
      expect(asked).toEqual(['DONE']);
      expect(inputs).toEqual(['review it']);
      expect(res.text).toBe('DONE');
    }, 20_000);

    // What the CLI does at its budget cap: it stops the workflow and starts no turn, so no result follows.
    it('ends the turn itself when background work is stopped without one', async () => {
      const { res, inputs, asked } = await stream([[tasks([task]), { result: 'waiting' }, tasks([])], [{ result: 'DONE' }]], (t) => (t.includes('DONE') ? undefined : 'finish it'), { stoppedAfterMs: 1000 });
      expect(asked).toEqual(['waiting']);
      expect(inputs).toEqual(['review it', 'finish it']);
      expect(res.text).toBe('DONE');
      expect(res.workStopped).toBe(true);
    }, 20_000);

    it('does not take a slow turn after background work for a stop', async () => {
      const { res, inputs } = await stream([[tasks([task]), { result: 'waiting' }, tasks([]), init, { delay: 3000 }, { result: 'DONE' }]], (t) => (t.includes('DONE') ? undefined : 'finish it'), { stoppedAfterMs: 1000 });
      expect(inputs).toEqual(['review it']);
      expect(res.text).toBe('DONE');
      expect(res.workStopped).toBe(false);
    }, 20_000);

    it('gives up on background work that reports no progress', async () => {
      const started = Date.now();
      await expect(stream([[tasks([task]), { result: 'waiting' }, { delay: 9000 }, tasks([]), { result: 'DONE' }]], () => undefined, { stalledAfterMs: 1000 })).rejects.toThrow('no progress for 1000 ms');
      expect(Date.now() - started).toBeLessThan(6000);
    }, 20_000);

    it('ignores ambient tasks', async () => {
      const { inputs } = await stream([[tasks([{ ...task, ambient: true }]), { result: 'a' }], [{ result: 'DONE' }]], (t) => (t.includes('DONE') ? undefined : 'finish it'));
      expect(inputs).toEqual(['review it', 'finish it']);
    }, 20_000);

    it('records the tools whose result was an error, once per call', async () => {
      const use = (id: string, name: string): unknown => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input: {} }] }, parent_tool_use_id: null, session_id: 's', uuid: `a-${id}` });
      const done = (id: string, isError: boolean): unknown => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: isError, content: 'x' }] }, parent_tool_use_id: null, session_id: 's', uuid: `r-${id}` });
      const denied = { result: 'done', denials: [{ tool_name: 'mcp__s__denied', tool_use_id: 't4', tool_input: {} }] };
      const { res } = await stream([[use('t1', 'mcp__s__ok'), done('t1', false), use('t2', 'mcp__s__broken'), done('t2', true), use('t3', 'mcp__s__ok'), done('t3', true), use('t4', 'mcp__s__denied'), done('t4', true), denied]]);
      expect(res.toolUses).toEqual(['mcp__s__ok', 'mcp__s__broken', 'mcp__s__ok', 'mcp__s__denied']);
      expect(res.denials).toEqual(['mcp__s__denied']);
      expect(res.toolErrors).toEqual(['mcp__s__broken', 'mcp__s__ok']); // the denied call is counted in denials only
    }, 20_000);

    it('keeps the plain prompt without a follow-up', async () => {
      const { res, inputs } = await stream([[{ result: 'only' }]]);
      expect(inputs).toEqual(['review it']);
      expect(res.text).toBe('only');
    }, 20_000);
  });
});
