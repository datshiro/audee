import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ccsLogins } from '../../src/admin/claude-logins.js';

function home(yaml: string | undefined, instances: string[] = []): string {
  const dir = mkdtempSync(join(tmpdir(), 'audee-ccs-'));
  mkdirSync(join(dir, '.ccs', 'instances'), { recursive: true });
  for (const name of instances) mkdirSync(join(dir, '.ccs', 'instances', name));
  if (yaml !== undefined) writeFileSync(join(dir, '.ccs', 'config.yaml'), yaml);
  return dir;
}

describe('ccsLogins', () => {
  it('lists each account that has an instance dir, as a ~/ path', () => {
    const h = home('accounts:\n  work:\n    context_mode: isolated\n  personal:\n    context_mode: isolated\n', ['work', 'personal']);
    expect(ccsLogins(h)).toEqual([
      { name: 'work', dir: '~/.ccs/instances/work' },
      { name: 'personal', dir: '~/.ccs/instances/personal' },
    ]);
  });

  it('skips an account whose instance dir is missing', () => {
    expect(ccsLogins(home('accounts:\n  a: {}\n  b: {}\n', ['a']))).toEqual([{ name: 'a', dir: '~/.ccs/instances/a' }]);
  });

  it('is empty when ccs is not set up', () => {
    expect(ccsLogins(mkdtempSync(join(tmpdir(), 'audee-ccs-')))).toEqual([]);
    expect(ccsLogins(home(undefined))).toEqual([]);
  });

  it('is empty for malformed YAML, no accounts, or accounts that is not a map', () => {
    expect(ccsLogins(home('accounts: [unclosed\n  - x: {', ['x']))).toEqual([]);
    expect(ccsLogins(home('accounts: {}\n'))).toEqual([]);
    expect(ccsLogins(home('version: 14\n'))).toEqual([]);
    expect(ccsLogins(home('accounts:\n  - a\n', ['a']))).toEqual([]);
    expect(ccsLogins(home('42\n'))).toEqual([]);
  });

  it('skips names that would not make a safe config dir', () => {
    const h = home('accounts:\n  ".": {}\n  "..": {}\n  "-x": {}\n  "a b": {}\n  "a,b": {}\n  ok.1_-: {}\n', ['-x', 'a b', 'a,b', 'ok.1_-']);
    expect(ccsLogins(h)).toEqual([{ name: 'ok.1_-', dir: '~/.ccs/instances/ok.1_-' }]);
  });

  it('returns only account names and dirs, nothing else from the file', () => {
    const h = home('accounts:\n  a:\n    token: sk-should-not-leak\nprofiles:\n  glm: {}\ncliproxy_server:\n  remote:\n    auth_token: tok-should-not-leak\n', ['a']);
    const out = JSON.stringify(ccsLogins(h));
    expect(out).toBe('[{"name":"a","dir":"~/.ccs/instances/a"}]');
  });
});
