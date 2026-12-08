import { execFileSync } from 'node:child_process';
import { readFile, readdir, link, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { checkEdition, checkIndex } from './validate.mjs';
import { retryNetwork } from './retry.mjs';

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

export function publicationGit(root, log = console.error) {
  function git(args, label) {
    try {
      return execFileSync('git', args, {
        cwd: root, encoding: 'utf8', windowsHide: true, timeout: 120_000,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' },
        stdio: ['ignore', 'pipe', 'pipe']
      }).trim();
    } catch (error) {
      const detail = error.stderr || '';
      const auth = /authentication failed|could not read username|terminal prompts disabled|permission denied|returned error: (401|403)/i.test(detail);
      const failure = new Error('Git の ' + label + ' に失敗しました' + (auth ? ' (認証または権限)' : ''));
      failure.retryable = !auth && (error.code === 'ETIMEDOUT'
        || /could not resolve host|failed to connect|connection reset|timed out|early EOF|returned error: (502|503|504)/i.test(detail));
      throw failure;
    }
  }

  const network = (args, label) => retryNetwork(
    () => git(args, label), attempt => log('Git ' + label + ' を再試行 (' + attempt + '/3)')
  );
  const pathsFor = date => ['data/' + date + '.json', 'data/index.json'];
  const messageFor = date => 'Publish ' + date + ' edition';
  function checkIdentity() {
    try {
      git(['var', 'GIT_AUTHOR_IDENT'], '作者情報確認');
      git(['var', 'GIT_COMMITTER_IDENT'], 'コミッター情報確認');
    } catch {
      throw new Error('Git の作者情報を確認できません。公開前に user.name と user.email を設定してください');
    }
  }
  function push() {
    return network(['push', 'origin', 'HEAD:refs/heads/main'], 'push');
  }

  return {
    hasPublished(date) {
      try {
        const files = JSON.parse(git(['show', 'origin/main:data/index.json'], '公開済み一覧確認'));
        return files.includes(date + '.json');
      } catch {
        return false;
      }
    },
    async verifyAuthentication() {
      checkIdentity();
      log(git(['--version'], 'バージョン確認') + ' / Git 作者・コミッター確認成功');
      await network(['push', '--dry-run', 'origin', 'HEAD:refs/heads/main'], 'dry-run push');
      log('GitHub dry-run push 成功');
    },
    async prepare(date) {
      if (git(['branch', '--show-current'], '現在ブランチ確認') !== 'main'
        || git(['status', '--porcelain'], '作業ツリー確認')) {
        throw new Error('公開には main ブランチとクリーンな作業ツリーが必要です');
      }
      checkIdentity();
      await network(['fetch', 'origin', 'main'], 'origin/main 取得');
      const local = git(['rev-parse', 'HEAD'], 'HEAD 確認');
      const remote = git(['rev-parse', 'FETCH_HEAD'], 'リモート先端確認');
      if (local === remote) return false;
      const paths = pathsFor(date);
      const parent = git(['rev-list', '--parents', '-n', '1', 'HEAD'], '親コミット確認');
      const changes = git(['diff', '--name-status', 'FETCH_HEAD', 'HEAD'], '差分確認').split('\n');
      if (parent === local + ' ' + remote
        && git(['log', '-1', '--format=%s'], '公開コミット確認') === messageFor(date)
        && changes.length === 2 && changes.includes('A\t' + paths[0]) && changes.includes('M\t' + paths[1])) {
        const archive = await loadArchive(join(root, 'data'));
        const before = JSON.parse(git(['show', 'FETCH_HEAD:data/index.json'], '公開済み一覧確認'));
        checkIndex(before);
        if (JSON.stringify([...before, date + '.json'].sort()) !== JSON.stringify(archive.files)) {
          throw new Error('未送信コミットの一覧が公開済み一覧と整合しません');
        }
        const edition = archive.editions.find(item => item.date === date);
        const previous = archive.editions.filter(item => item.date !== date).flatMap(item => item.articles);
        checkEdition(edition, date + '.json', edition.articles, previous);
        await push();
        log('同日号の未送信コミットを公開しました: ' + date);
        return true;
      }
      throw new Error('ローカル main と origin/main の先端が一致しません');
    },
    async submit(date) {
      const paths = pathsFor(date);
      git(['add', '--', ...paths], '対象 JSON のステージ');
      git(['commit', '--only', '-m', messageFor(date), '--', ...paths], 'commit');
      await push();
    }
  };
}
