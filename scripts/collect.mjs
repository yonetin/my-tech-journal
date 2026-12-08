import { SaxesParser } from 'saxes';
import { retryNetwork } from './retry.mjs';

const HOUR = 60 * 60 * 1000;
const MAX_FEED_BYTES = 8 * 1024 * 1024;
const atom = 'http://www.w3.org/2005/Atom';
const rdf = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#';

export function canonicalUrl(value, base) {
  try {
    const url = new URL(value, base);
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    url.hash = '';
    for (const key of [...url.searchParams.keys()]) {
      if (/^(utm_.+|fbclid|gclid)$/i.test(key)) url.searchParams.delete(key);
    }
    return url.href;
  } catch {
    return null;
  }
}

function articleKey(url) {
  // Older JVN links use index.html and some publishers vary the final slash.
  const key = new URL(url);
  key.pathname = key.pathname.replace(/\/index\.html$/, '/').replace(/\/$/, '');
  key.searchParams.sort();
  return key.href;
}

export function japanDate(timestamp) {
  return new Date(Number(timestamp) + 9 * HOUR).toISOString().slice(0, 10);
}

function plainText(value = '') {
  return value.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

export function articleSignals(article) {
  const title = (article.title || '').normalize('NFKC').toLowerCase()
    .replace(/[\p{P}\p{Z}\s]/gu, '');
  const text = [article.title, article.excerpt, article.summary, article.url].join(' ');
  const identifiers = [...text.matchAll(/(?:CVE-\d{4}-\d{4,}|JVN(?:VU)?#?\d{8})(?![a-z0-9])/gi)]
    .map(match => match[0].toUpperCase().replace('#', ''));
  const keys = [];
  const url = article.url && canonicalUrl(article.url);
  if (url) keys.push('url:' + articleKey(url));
  if (title) keys.push('title:' + title);
  return keys.concat([...new Set(identifiers)].map(id => 'advisory:' + id));
}

export function parseFeed(xml, source, base) {
  const parser = new SaxesParser({ xmlns: true });
  const stack = [];
  const articles = [];
  let kind;
  let entry;

  parser.on('doctype', () => { throw new Error('DTD は受け付けません'); });
  parser.on('opentag', tag => {
    stack.push({ tag, text: '' });
    if (stack.length === 1) {
      if (tag.local === 'feed' && tag.uri === atom) kind = 'atom';
      else if (tag.local === 'RDF' && tag.uri === rdf) kind = 'rdf';
      else if (tag.local === 'rss' && !tag.uri) kind = 'rss';
      else throw new Error('RSS / Atom 形式ではありません');
    }
    const parent = stack.at(-2)?.tag;
    if ((stack.length === 2 && ((kind === 'rdf' && tag.local === 'item')
      || (kind === 'atom' && tag.local === 'entry' && tag.uri === atom)))
      || (stack.length === 3 && kind === 'rss' && parent?.local === 'channel' && tag.local === 'item')) {
      entry = { depth: stack.length, fields: new Map() };
    }
  });

  function addText(value) {
    if (entry && stack.length > entry.depth) stack[entry.depth].text += value;
  }

  parser.on('text', addText);
  parser.on('cdata', addText);
  parser.on('closetag', () => {
    const { tag, text } = stack.pop();
    if (!entry) return;
    if (stack.length === entry.depth) {
      const field = tag.local;
      if (kind === 'atom' && field === 'link') {
        const attrs = tag.attributes;
        if (!attrs.rel || attrs.rel.value === 'alternate') {
          const href = attrs.href?.value;
          if (href && !entry.fields.has(field)) entry.fields.set(field, href);
        }
      } else if (!entry.fields.has(field)) {
        entry.fields.set(field, text.trim());
      }
    }
    if (stack.length === entry.depth - 1) {
      const get = key => entry.fields.get(key);
      const link = get('link');
      const url = link && canonicalUrl(link, base);
      const title = plainText(get('title'));
      const rawDate = kind === 'atom' ? get('published') : get('pubDate') || get('date');
      // Date-only values refer to the publisher's calendar day in Japan.
      const publishedAt = /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
        ? Date.parse(rawDate + 'T00:00:00+09:00')
        : Date.parse(rawDate);
      const validDay = !/^\d{4}-\d{2}-\d{2}$/.test(rawDate)
        || (Number.isFinite(publishedAt) && japanDate(publishedAt) === rawDate);
      if (url && title && Number.isFinite(publishedAt) && validDay) {
        const excerpt = [...plainText(get('summary') || get('description') || get('content') || get('encoded'))]
          .slice(0, 420).join('');
        articles.push({ id: url, url, title, source, publishedAt, published: japanDate(publishedAt), excerpt });
      }
      entry = undefined;
    }
  });
  parser.write(xml).close();
  if (!kind) throw new Error('空の XML');
  return articles;
}

async function fetchFeed(url, fetcher) {
  const response = await fetcher(url, {
    signal: AbortSignal.timeout(15_000),
    headers: { accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml' }
  });
  if (!response.ok) {
    await response.body?.cancel();
    const failure = new Error('HTTP ' + response.status);
    failure.retryable = [408, 502, 503, 504].includes(response.status);
    throw failure;
  }
  if (response.url && !canonicalUrl(response.url)) {
    await response.body?.cancel();
    throw new Error('HTTPS 以外のフィード応答');
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of response.body) {
    total += chunk.length;
    if (total > MAX_FEED_BYTES) throw new Error('フィードのサイズ上限を超過');
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  const header = response.headers.get('content-type')?.match(/charset\s*=\s*["']?([\w-]+)/i)?.[1];
  const declaration = bytes.subarray(0, 250).toString('ascii').match(/encoding=["']([\w-]+)["']/i)?.[1];
  return { xml: new TextDecoder(declaration || header || 'utf-8', { fatal: true }).decode(bytes), base: response.url || url };
}

export async function collectFeeds(feeds, log, fetcher = fetch) {
  const results = await Promise.all(feeds.map(async ({ source, url, unavailable }) => {
    if (!url) {
      log('RSS 取得不可 ' + source + ' (' + unavailable + ')');
      return null;
    }
    try {
      const { xml, base } = await retryNetwork(async () => {
        try {
          return await fetchFeed(url, fetcher);
        } catch (error) {
          if (error.name === 'TimeoutError' || /^(?:UND_ERR_(?:CONNECT_TIMEOUT|SOCKET)|EAI_AGAIN|ECONNRESET|ETIMEDOUT)$/.test(error.cause?.code || '')) {
            error.retryable = true;
          }
          throw error;
        }
      }, attempt => log('RSS 再試行 ' + source + ' (' + attempt + '/3)'));
      const articles = parseFeed(xml, source, base);
      log('RSS 成功 ' + source + ' (' + articles.length + ' 件)');
      return articles;
    } catch (error) {
      const detail = error.cause?.code || error.name;
      const reason = /^HTTP \d+$/.test(error.message) ? error.message : detail;
      log('RSS 失敗 ' + source + ' (' + reason + ')');
      return null;
    }
  }));
  const successes = results.filter(result => result !== null);
  if (!successes.length) throw new Error('利用可能な RSS フィードを一つも取得できませんでした');
  return successes.flat();
}

export function collectCandidates(articles, previous, now) {
  const seen = new Set(previous.flatMap(articleSignals));
  return articles
    .filter(article => article.publishedAt <= now && article.publishedAt >= now - 7 * 24 * HOUR)
    .sort((a, b) => b.publishedAt - a.publishedAt)
    .filter(article => {
      const keys = articleSignals(article);
      if (keys.some(key => seen.has(key))) return false;
      for (const key of keys) seen.add(key);
      return true;
    })
    .map(article => ({ ...article, recent: article.publishedAt >= now - 24 * HOUR }));
}
