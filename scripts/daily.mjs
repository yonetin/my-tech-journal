import { createHash } from 'node:crypto';
import { execSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rmdir, unlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { collectCandidates, collectFeeds, japanDate } from './collect.mjs';
import { editCandidates } from './edit.mjs';
import { loadArchive, publicationGit, writeEdition } from './publish.mjs';
import { makeEdition } from './validate.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const feeds = JSON.parse(await readFile(new URL('../config/feeds.json', import.meta.url), 'utf8'));
const WEEK = 7 * 24 * 60 * 60 * 1000;

async function lockPublication(dataDir) {
  const name = 'my-tech-journal-' + createHash('sha256').update(dataDir.toLowerCase()).digest('hex');
  const address = process.platform === 'win32' ? '\\\\.\\pipe\\' + name : join(tmpdir(), name);
  const server = createServer(socket => socket.destroy());
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(address, resolve);
  }).catch(error => {
    if (error.code === 'EADDRINUSE') throw new Error('別の更新処理が実行中です');
    throw error;
  });
  return () => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}

export async function runDaily({
  mode, now = Date.now(), repository = root, log = console.error,
  collect = collectFeeds, edit = editCandidates
}) {
  const date = japanDate(now);
  const filename = date + '.json';
  const dataDir = join(repository, 'data');
  const writes = mode === '--write' || mode === '--publish';
  const unlock = writes ? await lockPublication(dataDir) : undefined;
  let workDir;
  try {
    if (mode === '--feeds-only') {
      const articles = await collect(feeds, log);
      log('RSS 合計 ' + articles.length + ' 件');
      return;
    }
    const archive = await loadArchive(dataDir);
    const git = mode === '--publish' ? publicationGit(repository, log) : null;
    const localEdition = archive.files.includes(filename);
    if (localEdition && (!git || git.hasPublished(date))) {
      log(filename + ' は配信済みのためスキップ');
      return;
    }
    if (await git?.prepare(date)) return;
    if (localEdition) {
      log(filename + ' は配信済みのためスキップ');
      return;
    }
    const previous = archive.editions.flatMap(edition => edition.articles);
    const recentHistory = archive.editions
      .filter(edition => edition.date >= japanDate(now - WEEK))
      .flatMap(edition => edition.articles);
    const articles = await collect(feeds, log);
    const candidates = collectCandidates(articles, previous, now);
    const recent = candidates.filter(article => article.recent).length;
    log('候補 ' + recent + ' 件 (直近24時間) / ' + candidates.length + ' 件 (直近7日)');
    if (!candidates.length) {
      log('新規候補がありません');
      return;
    }
    workDir = await mkdtemp(join(tmpdir(), 'my-tech-journal-edit-'));
    const selection = await edit(candidates, recentHistory, workDir, undefined, log);
    const edition = makeEdition(date, selection, candidates, previous);
    if (!edition.articles.length) {
      log('掲載対象がありません');
      return;
    }
    if (!writes) {
      log('dry-run 検証成功 ' + filename + ' (' + edition.articles.length + ' 件)');
      return edition;
    }
    if (await writeEdition(dataDir, edition, candidates)) {
      await git?.submit(date);
      log((git ? '公開用 push 成功 ' : 'ローカル保存成功 ') + filename);
      if (git) log('GitHub Pages の反映はデプロイとキャッシュ更新後');
    }
    return edition;
  } finally {
    try {
      if (workDir) {
        for (const file of ['editor.schema.json', 'selection.json']) {
          await unlink(join(workDir, file)).catch(error => { if (error.code !== 'ENOENT') throw error; });
        }
        await rmdir(workDir);
      }
    } finally {
      await unlock?.();
    }
  }
}

async function runScheduledCheck(log) {
  let version;
  try {
    version = execSync('codex.cmd --version', {
      cwd: root, encoding: 'utf8', timeout: 15000, windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    }).trim().match(/^codex-cli [\w.+-]+$/m)?.[0];
  } catch {
    throw new Error('Codex CLI を起動できません');
  }
  if (!version) throw new Error('Codex CLI のバージョンを確認できません');
  log(version);
  await publicationGit(root, log).verifyAuthentication();
  const repository = await mkdtemp(join(tmpdir(), 'my-tech-journal-scheduled-check-'));
  const dataDir = join(repository, 'data');
  const index = join(dataDir, 'index.json');
  await mkdir(dataDir);
  try {
    await writeFile(index, '[]');
    const edition = await runDaily({ mode: '--dry-run', repository, log });
    if (!edition?.articles.length) throw new Error('公開候補がなく、AI による生成・検証を確認できません');
    log('タスク試験成功: ChatGPT 認証、JSON 生成・検証 (' + edition.articles.length + ' 件)');
  } finally {
    await unlink(index).catch(error => { if (error.code !== 'ENOENT') throw error; });
    await rmdir(dataDir);
    await rmdir(repository);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const mode = process.argv[2] || '--dry-run';
  const log = message => console.error(new Date().toISOString() + ' ' + message);
  try {
    if (process.argv.length > 3 || !['--feeds-only', '--dry-run', '--write', '--publish', '--scheduled-check'].includes(mode)) {
      throw new Error('使用可能なモード: --feeds-only, --dry-run, --write, --publish, --scheduled-check');
    }
    if (mode === '--scheduled-check') await runScheduledCheck(log);
    else await runDaily({ mode, log });
  } catch (error) {
    log('エラー ' + error.message);
    process.exitCode = 1;
  }
}
