import { execFileSync } from 'node:child_process';
import { readFile, readdir, link, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { checkEdition, checkIndex } from './validate.mjs';

const json = value => JSON.stringify(value, null, 2) + '\n';

async function readJson(path, label) {
  try {
    return JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
  } catch {
    throw new Error(label + ' を読み込めません');
  }
}

export async function loadArchive(dataDir) {
  const files = await readJson(join(dataDir, 'index.json'), '公開一覧');
  checkIndex(files);
  const dates = (await readdir(dataDir)).filter(name => /^\d{4}-\d{2}-\d{2}\.json$/.test(name));
  if (dates.some(name => !files.includes(name))) {
    throw new Error('一覧にない日付別 JSON があります。公開前に一覧との整合を確認してください');
  }
  const editions = await Promise.all(files.map(async file => {
    const edition = await readJson(join(dataDir, file), file);
    if (!edition || edition.date + '.json' !== file || !Array.isArray(edition.articles)
      || edition.articles.some(article => !article || typeof article !== 'object')) {
      throw new Error(file + ' の既存データ形式が不正です');
    }
    return edition;
  }));
  return { files, editions };
}

export async function writeEdition(dataDir, edition, candidates) {
  const filename = edition.date + '.json';
  const { files, editions } = await loadArchive(dataDir);
  if (files.includes(filename)) return false;
  checkEdition(edition, filename, candidates, editions.flatMap(previous => previous.articles));
  const next = [...files, filename].sort();
  checkIndex(next);
  const token = randomUUID();
  const tempEdition = join(dataDir, '.edition-' + token + '.tmp');
  const tempIndex = join(dataDir, '.index-' + token + '.tmp');
  const target = join(dataDir, filename);
  try {
    await writeFile(tempEdition, json(edition), { flag: 'wx' });
    await writeFile(tempIndex, json(next), { flag: 'wx' });
    // An atomic hard link publishes the new edition without overwriting an existing file.
    await link(tempEdition, target);
    try {
      await rename(tempIndex, join(dataDir, 'index.json'));
    } catch (error) {
      await unlink(target);
      throw error;
    }
  } finally {
    for (const path of [tempEdition, tempIndex]) {
      await unlink(path).catch(error => { if (error.code !== 'ENOENT') throw error; });
    }
  }
  return true;
}

export function publicationGit(root) {
  function git(args, label) {
    try {
      return execFileSync('git', args, {
        cwd: root, encoding: 'utf8', windowsHide: true, timeout: 120_000,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' },
        stdio: ['ignore', 'pipe', 'pipe']
      }).trim();
    } catch {
      throw new Error('Git の ' + label + ' に失敗しました');
    }
  }

  return {
    prepare() {
      if (git(['branch', '--show-current'], '現在ブランチ確認') !== 'main'
        || git(['status', '--porcelain'], '作業ツリー確認')) {
        throw new Error('公開には main ブランチとクリーンな作業ツリーが必要です');
      }
      try {
        git(['var', 'GIT_AUTHOR_IDENT'], '作者情報確認');
        git(['var', 'GIT_COMMITTER_IDENT'], 'コミッター情報確認');
      } catch {
        throw new Error('Git の作者情報を確認できません。公開前に user.name と user.email を設定してください');
      }
      git(['fetch', 'origin', 'main'], 'origin/main 取得');
      if (git(['rev-parse', 'HEAD'], 'HEAD 確認') !== git(['rev-parse', 'FETCH_HEAD'], 'リモート先端確認')) {
        throw new Error('ローカル main と origin/main の先端が一致しません');
      }
    },
    submit(date) {
      const paths = ['data/' + date + '.json', 'data/index.json'];
      git(['add', '--', ...paths], '対象 JSON のステージ');
      git(['commit', '--only', '-m', 'Publish ' + date + ' edition', '--', ...paths], 'commit');
      git(['push', 'origin', 'HEAD:refs/heads/main'], 'push');
    }
  };
}
