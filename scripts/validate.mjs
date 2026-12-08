import Ajv from 'ajv';
import { readFile } from 'node:fs/promises';
import { articleSignals, canonicalUrl } from './collect.mjs';

const ajv = new Ajv();
const editorSchemaUrl = new URL('../config/editor.schema.json', import.meta.url);
export const editorSchema = await readFile(editorSchemaUrl, 'utf8');
const validateEditor = ajv.compile(JSON.parse(editorSchema));
const nonblank = { type: 'string', minLength: 1, pattern: '\\S' };
const date = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' };
const articleProperties = {
  id: nonblank,
  title: nonblank,
  url: nonblank,
  source: nonblank,
  published: date,
  category: nonblank,
  tags: { type: 'array', items: nonblank, uniqueItems: true },
  summary: { ...nonblank, maxLength: 80 },
  reason: { ...nonblank, maxLength: 100 }
};
const validateEdition = ajv.compile({
  type: 'object',
  additionalProperties: false,
  required: ['date', 'articles'],
  properties: {
    date,
    articles: {
      type: 'array',
      minItems: 1,
      maxItems: 10,
      items: {
        type: 'object',
        required: Object.keys(articleProperties),
        additionalProperties: false,
        properties: articleProperties
      }
    }
  }
});
const validateIndex = ajv.compile({
  type: 'array', uniqueItems: true,
  items: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}\\.json$' }
});

function assertSchema(check, value, label) {
  if (!check(value)) throw new Error(label + ' のスキーマ違反: ' + ajv.errorsText(check.errors));
}

export function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const timestamp = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value;
}

export function checkIndex(files) {
  assertSchema(validateIndex, files, '一覧');
  if (files.some(file => !validDate(file.slice(0, -5)))) throw new Error('一覧に不正な日付があります');
}

export function checkEditor(output, candidates) {
  assertSchema(validateEditor, output, 'AI 出力');
  if (output.articles.length > 10) throw new Error('AI 出力の記事数が上限を超過');
  const ids = new Set(candidates.map(article => article.id));
  for (const article of output.articles) {
    if (!ids.delete(article.id)) throw new Error('AI 出力に候補外または重複した ID があります');
  }
}

export function makeEdition(date, output, candidates, previous) {
  checkEditor(output, candidates);
  const byId = new Map(candidates.map(article => [article.id, article]));
  const edition = {
    date,
    articles: output.articles.map(selected => {
      const { id, url, title, source, published } = byId.get(selected.id);
      return {
        id, url, title, source, published,
        category: selected.category.trim(),
        tags: selected.tags.map(tag => tag.trim()),
        summary: selected.summary.trim(),
        reason: selected.reason.trim()
      };
    })
  };
  if (edition.articles.length) checkEdition(edition, date + '.json', candidates, previous);
  return edition;
}

export function checkEdition(edition, filename, candidates, previous) {
  assertSchema(validateEdition, edition, '日付別 JSON');
  if (!validDate(edition.date) || filename !== edition.date + '.json') {
    throw new Error('発行日が不正、またはファイル名と一致しません');
  }
  const byId = new Map(candidates.map(article => [article.id, article]));
  const seen = new Set(previous.flatMap(articleSignals));
  for (const article of edition.articles) {
    const original = byId.get(article.id);
    if (!original || ['url', 'title', 'source', 'published'].some(key => article[key] !== original[key])
      || article.id !== article.url || canonicalUrl(article.url) !== article.url) {
      throw new Error('記事 ID または元記事情報が収集結果と一致しません');
    }
    if (!validDate(article.published) || article.published > edition.date) {
      throw new Error('元記事の公開日が不正です');
    }
    const keys = articleSignals({ ...article, excerpt: original.excerpt });
    if (keys.some(key => seen.has(key))) throw new Error('重複記事があります');
    for (const key of keys) seen.add(key);
  }
}
