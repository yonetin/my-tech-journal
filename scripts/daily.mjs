import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rmdir, unlink } from 'node:fs/promises';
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

export async function runDaily({
  mode, now = Date.now(), repository = root, log = console.error,
  collect = collectFeeds, edit = editCandidates
}) {
  const date = japanDate(now);
  const filename = date + '.json';
  const dataDir = join(repository, 'data');
  const lock = join(tmpdir(), 'my-tech-journal-' + createHash('sha256').update(dataDir.toLowerCase()).digest('hex'));
  const writes = mode === '--write' || mode === '--publish';
  let workDir;
  if (writes) {
    await mkdir(lock).catch(error => {
      if (error.code === 'EEXIST') throw new Error('別の更新処理が実行中、または一時ロックが残っています: ' + lock);
      throw error;
    });
  }
  try {
    if (mode === '--feeds-only') {
      const articles = await collect(feeds, log);
      log('RSS 合計 ' + articles.length + ' 件');
      return;
    }
    const archive = await loadArchive(dataDir);
    if (archive.files.includes(filename)) {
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
    const selection = await edit(candidates, recentHistory, workDir);
    const edition = makeEdition(date, selection, candidates, previous);
    if (!edition.articles.length) {
      log('掲載対象がありません');
      return;
    }
    if (!writes) {
      log('dry-run 検証成功 ' + filename + ' (' + edition.articles.length + ' 件)');
      return edition;
    }
    const git = mode === '--publish' ? publicationGit(repository) : null;
    git?.prepare();
    if (await writeEdition(dataDir, edition, candidates)) {
      git?.submit(date);
      log((git ? '公開用 push 成功 ' : 'ローカル保存成功 ') + filename);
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
      if (writes) await rmdir(lock);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const mode = process.argv[2] || '--dry-run';
  const log = message => console.error(new Date().toISOString() + ' ' + message);
  try {
    if (process.argv.length > 3 || !['--feeds-only', '--dry-run', '--write', '--publish'].includes(mode)) {
      throw new Error('使用可能なモード: --feeds-only, --dry-run, --write, --publish');
    }
    await runDaily({ mode, log });
  } catch (error) {
    log('エラー ' + error.message);
    process.exitCode = 1;
  }
}
