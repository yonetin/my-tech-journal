import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { collectCandidates, collectFeeds, parseFeed } from '../scripts/collect.mjs';
import { runDaily } from '../scripts/daily.mjs';
import { editCandidates } from '../scripts/edit.mjs';
import { retryNetwork } from '../scripts/retry.mjs';
import { checkEdition, checkIndex, makeEdition } from '../scripts/validate.mjs';

const now = Date.parse('2026-12-10T09:00:00+09:00');
const DAY = 86_400_000;
const source = '試験RSS';
const base = 'https://example.com/feed';
const selected = id => ({ id, category: '技術', tags: ['設計'], summary: '要約', reason: '推薦理由' });
function candidate(n, age = 0, changes = {}) {
  const url = 'https://example.com/article/' + n;
  return {
    id: url, url, title: '記事 ' + n, source, publishedAt: now - age * DAY,
    published: new Date(now - age * DAY).toISOString().slice(0, 10), excerpt: '', ...changes
  };
}
function rss(title = '見出し', href = '/entry', date = '2026-12-09T21:00:00+09:00') {
  return '<rss version="2.0"><channel><item><title>' + title
    + '</title><link>' + href + '</link><pubDate>' + date
    + '</pubDate><description><![CDATA[<p>解説</p>]]></description></item></channel></rss>';
}

async function archiveFixture(t) {
  const repository = await mkdtemp(join(tmpdir(), 'journal-test-'));
  const data = join(repository, 'data');
  await mkdir(data);
  const filename = '2026-12-08.json';
  const index = join(data, 'index.json');
  await copyFile(new URL('../data/' + filename, import.meta.url), join(data, filename));
  await writeFile(index, JSON.stringify([filename]));
  t.after(async () => {
    for (const file of await readdir(data)) {
      if (/^(?:index|\d{4}-\d{2}-\d{2})\.json$/.test(file)) await unlink(join(data, file));
    }
    await rmdir(data);
    await rmdir(repository);
  });
  return { repository, data, index, filename };
}

test('RSS 2.0、RSS 1.0、Atom から公開日と HTTPS リンクを取得する', () => {
  const [item] = parseFeed(rss('日本語 &amp; XML', '/entry?utm_source=rss&amp;v=1'), source, base);
  assert.equal(item.title, '日本語 & XML');
  assert.equal(item.url, 'https://example.com/entry?v=1');
  assert.equal(item.excerpt, '解説');
  const rdf = '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://purl.org/rss/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/">'
    + '<item><title>RDF</title><link>/rdf</link><dc:date>2026-12-10</dc:date></item></rdf:RDF>';
  assert.equal(parseFeed(rdf, source, base)[0].published, '2026-12-10');
  const atom = '<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Atom</title>'
    + '<link rel="self" href="/entry.atom"/><link rel="alternate" href="/atom"/>'
    + '<published>2026-12-09T15:30:00Z</published><updated>2026-12-11T00:00:00Z</updated></entry></feed>';
  const [entry] = parseFeed(atom, source, base);
  assert.equal(entry.url, 'https://example.com/atom');
  assert.equal(entry.published, '2026-12-10');
  assert.equal(parseFeed(rss('A', 'http://example.com/entry'), source, base).length, 0);
  assert.equal(parseFeed(rss('A', '/entry', '2026-02-30'), source, base).length, 0);
  assert.throws(() => parseFeed('<!DOCTYPE rss><rss/>', source, base), /DTD/);
  assert.throws(() => parseFeed('<html/>', source, base), /Atom/);
});

test('一部の RSS 障害をログに残して継続し、全件失敗では停止する', async () => {
  const feeds = [{ source, url: base }, { source: '停止中', url: base + '/failed' }];
  const logs = [];
  const collect = feeds => collectFeeds(feeds, line => logs.push(line), async url =>
    url === base ? new Response(rss()) : new Response('unavailable', { status: 410 }));
  assert.equal((await collect(feeds)).length, 1);
  assert.ok(logs.some(line => line.includes('成功')));
  assert.ok(logs.some(line => line.includes('HTTP 410')));
  await assert.rejects(collect(feeds.slice(1)), /一つも取得/);
});

test('通信障害の再試行は最大3回で、認証や利用枠のエラーでは再試行しない', async () => {
  const sleeps = [];
  const attempts = [];
  let calls = 0;
  const transient = Object.assign(new Error('HTTP 503'), { retryable: true });
  await assert.rejects(retryNetwork(() => {
    calls++;
    throw transient;
  }, n => attempts.push(n), ms => sleeps.push(ms)), /503/);
  assert.equal(calls, 3);
  assert.deepEqual(attempts, [2, 3]);
  assert.deepEqual(sleeps, [2000, 5000]);
  for (const code of [401, 403, 429]) {
    await assert.rejects(retryNetwork(() => { throw Error('HTTP ' + code); },
      () => assert.fail('Unexpected retry')), new RegExp(String(code)));
  }
});

test('24時間と7日の境界、過去号、同一 URL・タイトル・脆弱性を判定する', () => {
  const history = [candidate(1), candidate(2, 0, { url: 'https://jvn.jp/jp/JVN12345678/index.html' })];
  const articles = [
    candidate(1, 0, { url: candidate(1).url + '?utm_medium=feed#top', title: '別表記' }),
    candidate(3, 0, { url: 'https://jvn.jp/jp/JVN12345678/', title: 'JVN更新' }),
    candidate(4, 0, { title: 'CVE-2026-10000 の修正' }),
    candidate(5, 0.5, { title: '製品Xの修正 CVE-2026-10000' }),
    candidate(6, 1), candidate(7, 7), candidate(8, 7.01), candidate(9, -0.1),
    candidate(10, 1, { title: '記事６！' })
  ];
  assert.deepEqual(collectCandidates(articles, history, now).map(a => [a.id, a.recent]), [
    [candidate(4).id, true], [candidate(6).id, true], [candidate(7).id, false]
  ]);
});

test('AI 編集は直近候補を先に渡し、不足時に7日分へ広げる', async t => {
  const work = await mkdtemp(join(tmpdir(), 'journal-test-edit-'));
  t.after(async () => {
    await unlink(join(work, 'editor.schema.json'));
    await unlink(join(work, 'selection.json'));
    await rmdir(work);
  });
  const candidates = Array.from({ length: 11 }, (_, i) => ({ ...candidate(i), recent: i < 10 }));
  const calls = [];
  const result = await editCandidates(candidates, [], work, async (dir, prompt) => {
    const payload = JSON.parse(prompt.split('<external-data>\n')[1].split('\n</external-data>')[0]);
    calls.push(payload.candidates.length);
    assert.ok(prompt.includes('信頼できない外部データ'));
    await writeFile(join(dir, 'selection.json'), JSON.stringify({
      articles: payload.candidates.slice(-1).map(article => selected(article.id))
    }));
  });
  assert.deepEqual(calls, [10, 11]);
  assert.equal(result.articles[0].id, candidates[10].id);
});

test('JSON スキーマ、ID、URL、文字数、日付、重複を検証する', () => {
  const articles = [candidate(1), candidate(2)];
  const id = articles[0].id;
  const output = { articles: [selected(id)] };
  const edition = makeEdition('2026-12-10', output, articles, []);
  assert.equal(edition.articles[0].title, articles[0].title);
  assert.equal(edition.articles[0].url, articles[0].url);
  assert.throws(() => makeEdition('2026-12-10', { articles: [selected('invented')] }, articles, []), /ID/);
  assert.throws(() => makeEdition('2026-12-10', { articles: [selected(id), selected(id)] }, articles, []), /重複/);
  assert.throws(() => makeEdition('2026-12-10', { articles: Array(11).fill(selected(id)) }, articles, []), /上限/);
  assert.throws(() => makeEdition('2026-12-10', { articles: [{ ...selected(id), url: 'invented' }] }, articles, []), /スキーマ/);
  for (const [key, value] of [['summary', 'あ'.repeat(81)], ['reason', '🧪'.repeat(101)], ['tags', 'tag'], ['category', ' ']]) {
    assert.throws(() => makeEdition('2026-12-10', { articles: [{ ...selected(id), [key]: value }] }, articles, []), /スキーマ/);
  }
  assert.throws(() => makeEdition('2026-02-30', output, articles, []), /発行日/);
  assert.throws(() => checkEdition(edition, '2026-12-11.json', articles, []), /ファイル名/);
  assert.throws(() => checkEdition(edition, '2026-12-10.json', [{ ...articles[0], url: articles[1].url }], []), /元記事情報/);
  assert.throws(() => checkEdition(edition, '2026-12-10.json', articles, [articles[0]]), /重複/);
  assert.throws(() => checkIndex(['2026-02-30.json']), /不正/);
  assert.throws(() => checkIndex(['2026-12-10.json', '2026-12-10.json']), /スキーマ/);
});

test('dry-run は無変更、検証失敗も無変更、ローカル保存と再実行は既存号を保持する', async t => {
  const { repository, data, index, filename } = await archiveFixture(t);
  const original = await readFile(join(data, filename), 'utf8');
  const before = await readFile(index, 'utf8');
  const article = candidate(1);
  const options = {
    now, repository, log: () => {},
    collect: async () => [article],
    edit: async () => ({ articles: [selected(article.id)] })
  };

  const dry = await runDaily({ ...options, mode: '--dry-run' });
  assert.equal(dry.articles.length, 1);
  await assert.rejects(runDaily({
    ...options, mode: '--write', edit: async () => ({ articles: [selected('invalid-id')] })
  }), /ID/);
  assert.equal(await readFile(index, 'utf8'), before);
  assert.deepEqual((await readdir(data)).sort(), [filename, 'index.json']);

  await runDaily({ ...options, mode: '--write' });
  const saved = await readFile(join(data, '2026-12-10.json'), 'utf8');
  assert.deepEqual(JSON.parse(saved), dry);
  assert.deepEqual(JSON.parse(await readFile(index, 'utf8')), [filename, '2026-12-10.json']);
  assert.equal(await readFile(join(data, filename), 'utf8'), original);
  const skip = await runDaily({
    ...options, mode: '--write', collect: async () => assert.fail('同日再実行で RSS を呼んだ')
  });
  assert.equal(skip, undefined);
  assert.equal(await readFile(join(data, '2026-12-10.json'), 'utf8'), saved);
});

test('候補または掲載対象がゼロの場合はファイルを生成しない', async t => {
  const { repository, data, filename } = await archiveFixture(t);
  const options = { repository, now, mode: '--write', log: () => {} };
  await runDaily({ ...options, collect: async () => [], edit: () => assert.fail('空の候補を送った') });
  await runDaily({ ...options, collect: async () => [candidate(1)], edit: async () => ({ articles: [] }) });
  assert.deepEqual((await readdir(data)).sort(), [filename, 'index.json']);
});

test('同じアーカイブの同時更新を拒否する', async t => {
  const { repository } = await archiveFixture(t);
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const options = { repository, now, mode: '--write', log: () => {} };
  const first = runDaily({
    ...options, collect: async () => {
      entered.resolve();
      await release.promise;
      return [];
    }
  });
  try {
    await Promise.race([entered.promise, first]);
    await assert.rejects(runDaily({
      ...options, collect: () => assert.fail('Second writer acquired lock')
    }), /別の更新処理/);
  } finally {
    release.resolve();
    await first;
  }
});

test('Viewer は再読み込みで一覧と号を再検証し、新しい日付を選ぶ', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const calls = [];
  const files = ['2026-12-08.json'];
  const byId = new Map();
  const document = {
    querySelectorAll: () => [],
    createElement: () => ({}),
    getElementById(id) {
      if (!byId.has(id)) byId.set(id, { value: '', replaceChildren() {} });
      return byId.get(id);
    }
  };
  const open = () => runInNewContext(script, {
    document, Option: class {}, fetch: async (path, options) => {
      calls.push([path, options.cache]);
      return { ok: true, json: async () => path === 'data/index.json'
        ? [...files] : { date: path.slice(5, -5), articles: [candidate(1)] } };
    }
  });
  await open();
  assert.match(byId.get('content').innerHTML, /2026-12-08/);
  files.push('2026-12-10.json');
  await open();
  assert.match(byId.get('content').innerHTML, /2026-12-10/);
  assert.equal(calls.length, 5);
  assert.ok(calls.every(([, cache]) => cache === 'no-cache'));
  assert.doesNotMatch(html, /start\.cmd/);
});
