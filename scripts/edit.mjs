import { spawn } from 'node:child_process';
import { readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { checkEditor, editorSchema } from './validate.mjs';
import { retryNetwork } from './retry.mjs';

const promptUrl = new URL('../config/editor.md', import.meta.url);
const command = 'codex.cmd -a never exec --sandbox read-only --ephemeral --ignore-user-config'
  + ' -c forced_login_method=chatgpt --skip-git-repo-check'
  + ' --output-schema editor.schema.json --output-last-message selection.json -';

async function invokeCodex(workDir, input) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, {
      cwd: workDir,
      shell: true,
      windowsHide: true,
      timeout: 240_000,
      stdio: ['pipe', 'ignore', 'pipe']
    });
    // Keep subprocess output out of logs. Classify only known error statuses.
    let diagnostics = '';
    child.stderr.setEncoding('utf8').on('data', chunk => {
      diagnostics = (diagnostics + chunk).slice(-8000);
    });
    child.stdin.on('error', error => {
      if (error.code !== 'EPIPE') reject(error);
    });
    child.on('error', reject);
    child.on('close', (code, signal) => {
      if (code === 0) return resolve();
      const status = diagnostics.match(/\b(401|403|429|502|503|504)\b/)?.[0];
      const error = new Error('Codex CLI が失敗しました ('
        + (status ? 'HTTP ' + status : signal || '終了コード ' + code) + ')');
      error.retryable = !['401', '403', '429'].includes(status)
        && (['502', '503', '504'].includes(status) || /dns error|connection reset|connect timeout/i.test(diagnostics));
      reject(error);
    });
    child.stdin.end(input, 'utf8');
  });
}

export async function editCandidates(candidates, previous, workDir, invoke = invokeCodex, log = console.error) {
  const prompt = await readFile(promptUrl, 'utf8');
  await writeFile(join(workDir, 'editor.schema.json'), editorSchema);
  const select = async pool => {
    const outputPath = join(workDir, 'selection.json');
    const input = {
      previous: previous.map(({ source, title, summary }) => ({ source, title, summary })),
      candidates: pool.map(({ id, source, title, published, excerpt, recent }) => ({
        id, source, title, published, excerpt, recent
      }))
    };
    await retryNetwork(async () => {
      await unlink(outputPath).catch(error => { if (error.code !== 'ENOENT') throw error; });
      await invoke(workDir, prompt + '\n\n<external-data>\n' + JSON.stringify(input) + '\n</external-data>\n');
    }, attempt => log('Codex CLI を再試行 (' + attempt + '/3)'));
    let output;
    try {
      output = JSON.parse(await readFile(outputPath, 'utf8'));
    } catch {
      throw new Error('Codex CLI の構造化 JSON を読み込めません');
    }
    checkEditor(output, pool);
    return output;
  };
  const recent = candidates.filter(article => article.recent);
  const hasOlder = recent.length < candidates.length;
  if (recent.length >= 10 && hasOlder) {
    const first = await select(recent);
    if (first.articles.length === 10) return first;
  }
  return select(candidates);
}
