import { closeSync, mkdirSync, openSync, readdirSync, statSync, unlinkSync, writeSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { delimiter, dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { japanDate } from './collect.mjs';

const [mode, git, codex] = process.argv.slice(2);
if (process.argv.length !== 5 || !['--publish', '--scheduled-check'].includes(mode)
    || !git || !codex || !isAbsolute(git) || !isAbsolute(codex) || !process.env.LOCALAPPDATA) {
  throw new Error('Invalid scheduled-task settings');
}
const root = fileURLToPath(new URL('../', import.meta.url));
const logDir = join(process.env.LOCALAPPDATA, 'MyTechJournal', 'logs');
mkdirSync(logDir, { recursive: true });
const started = Date.now();
const file = join(logDir, japanDate(started) + (mode === '--scheduled-check' ? '-check.log' : '.log'));
const log = openSync(file, 'a');
function record(message) {
  // Write runner messages into the same file as the child process.
  writeSync(log, new Date().toISOString() + ' ' + message + '\n');
}

try {
  record('START ' + mode);
  for (const name of readdirSync(logDir)) {
    if (/^\d{4}-\d{2}-\d{2}(?:-check)?\.log$/.test(name)) {
      const path = join(logDir, name);
      if (statSync(path).mtimeMs < started - 30 * 86_400_000) unlinkSync(path);
    }
  }
  record('Node ' + process.version + ' ' + process.execPath);
  record('Git ' + git + ' / Codex ' + codex);
  record('Working directory ' + root);
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key.toLowerCase() === 'path') delete env[key];
  }
  env.Path = [dirname(process.execPath), dirname(git), dirname(codex), process.env.Path || ''].join(delimiter);
  const startOfToday = Date.parse(japanDate(started) + 'T06:00:00+09:00');
  if (mode === '--publish' && started < startOfToday) {
    record('Skip: before 06:00 JST');
    process.exitCode = 0;
  } else {
    const child = spawn(process.execPath, [join(root, 'scripts', 'daily.mjs'), mode], {
      cwd: root, windowsHide: true, env, stdio: ['ignore', log, log]
    });
    process.exitCode = await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', code => resolve(code ?? 1));
    });
  }
} catch (error) {
  record('Runner error: ' + error.message);
  process.exitCode = 1;
} finally {
  record('END exit=' + (process.exitCode ?? 1));
  closeSync(log);
}
