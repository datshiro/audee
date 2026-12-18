import { readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import type { ClaudeLogin } from './api-types.js';

// Leading alphanumeric rules out . and ..; the rest keeps the dir valid for auth.claude_config_dir.
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u;

// The ccs accounts that have an instance dir. ~/.ccs/config.yaml also holds provider settings and tokens: only
// account names leave this function, and any failure gives [] without the error, whose text can quote the file.
export function ccsLogins(home: string = homedir()): ClaudeLogin[] {
  let accounts: unknown;
  try {
    accounts = (parse(readFileSync(join(home, '.ccs', 'config.yaml'), 'utf8')) as Record<string, unknown> | null)?.['accounts'];
  } catch {
    return [];
  }
  if (accounts === null || typeof accounts !== 'object' || Array.isArray(accounts)) return [];
  return Object.keys(accounts)
    .filter((name) => NAME_RE.test(name) && isDir(join(home, '.ccs', 'instances', name)))
    .map((name) => ({ name, dir: `~/.ccs/instances/${name}` }));
}

function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}
