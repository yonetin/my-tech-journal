// Stable, editorially curated learning sequence; independent of daily editions.
export const COURSE = Object.freeze([
  { id: 'agent-id-overview', title: 'エージェント ID とは', url: 'https://learn.microsoft.com/ja-jp/entra/agent-id/what-are-agent-identities', focus: '従来のサービスプリンシパルとの違い、自律アクセスとユーザー委任を理解する。' },
  { id: 'workload-id-overview', title: 'ワークロード ID とは', url: 'https://learn.microsoft.com/ja-jp/entra/workload-id/workload-identities-overview', focus: 'アプリ登録・サービスプリンシパル・マネージド ID の関係を整理する。' },
  { id: 'workload-id-federation', title: 'ワークロード ID フェデレーション', url: 'https://learn.microsoft.com/ja-jp/entra/workload-id/workload-identity-federation', focus: '外部 IdP の JWT を信頼して、長期シークレットなしでトークンを取得する流れを追う。' },
  { id: 'agent-id-key-concepts', title: 'エージェント ID の基本概念', url: 'https://learn.microsoft.com/ja-jp/entra/agent-id/key-concepts', focus: 'Blueprint と個々の Agent ID、クライアント ID とオブジェクト ID の関係を整理する。' }
].map(Object.freeze));
export const STORAGE_KEY = 'my-tech-journal.study.entra-nhi-v1';
export function jstDate(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const get = type => parts.find(p => p.type === type).value;
  return [get('year'), get('month'), get('day')].join('-');
}
function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(value + 'T00:00:00Z');
  return Number.isFinite(+d) && d.toISOString().slice(0,10) === value;
}
// null means absent; malformed data is never silently replaced.
export function parseProgress(raw) {
  if (raw === null) return [];
  let done;
  try { done = JSON.parse(raw); } catch { return null; }
  if (!Array.isArray(done) || done.length > COURSE.length) return null;
  return done.every((r,i) => r && r.id === COURSE[i].id && validDate(r.date)
    && (!i || r.date > done[i-1].date)) ? done : null;
}
export function getStudyState(done, today) {
  if (done === null || !validDate(today)) return { kind: 'unavailable' };
  if (done.length === COURSE.length) return { kind: 'complete', count: done.length };
  if (done.length && done.at(-1).date >= today) return { kind: 'wait', count: done.length, last: COURSE[done.length-1] };
  return { kind: 'ready', count: done.length, article: COURSE[done.length] };
}
export function completeArticle(done, today, id) {
  const state = getStudyState(done, today);
  if (state.kind !== 'ready' || state.article.id !== id) return null;
  return [...done, {id, date: today}];
}
export function mountStudy(root, storageProvider = () => window.localStorage, now = () => new Date()) {
  const progress = root.querySelector('[data-study-progress]');
  const title = root.querySelector('[data-study-title]');
  const focus = root.querySelector('[data-study-focus]');
  const link = root.querySelector('[data-study-link]');
  const mark = root.querySelector('[data-study-mark]');
  let expectedId = null;
  let shownDate = '';
  function read() {
    try { return parseProgress(storageProvider().getItem(STORAGE_KEY)); } catch { return null; }
  }
  function render() {
    shownDate = jstDate(now());
    const state = getStudyState(read(), shownDate);
    expectedId = state.kind === 'ready' ? state.article.id : null;
    progress.textContent = state.kind === 'unavailable' ? '進捗取得不能' : state.count + ' / ' + COURSE.length + ' 読了';
    link.hidden = state.kind !== 'ready';
    mark.hidden = state.kind !== 'ready';
    if (state.kind === 'ready') {
      title.textContent = state.article.title;
      focus.textContent = state.article.focus;
      link.href = state.article.url;
    } else {
      link.removeAttribute('href');
      if (state.kind === 'wait') {
        title.textContent = '今日の学習は完了';
        focus.textContent = '読了：' + state.last.title + '。次の記事は翌日以降に表示されます。';
      } else if (state.kind === 'complete') {
        title.textContent = 'Entra 非人間 ID・AI エージェント編 完了';
        focus.textContent = '全4本の読了を記録しました。追加記事は自動で増えません。';
      } else {
        title.textContent = '読了記録を読み込めません';
        focus.textContent = 'ブラウザーの保存設定を確認してください。記録は自動リセットしません。';
      }
    }
    root.hidden = false;
  }
  mark.addEventListener('click', () => {
    const id = expectedId;
    const today = jstDate(now());
    const next = completeArticle(read(), today, id);
    if (!next) { render(); return; }
    try { storageProvider().setItem(STORAGE_KEY, JSON.stringify(next)); }
    catch { progress.textContent = '保存できませんでした'; return; }
    render();
  });
  window.addEventListener('pageshow', render);
  window.addEventListener('storage', e => { if (e.key === STORAGE_KEY || e.key === null) render(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) render(); });
  window.addEventListener('focus', render);
  window.setInterval(() => { if (jstDate(now()) !== shownDate) render(); }, 60000);
  render();
}
if (typeof document !== 'undefined') {
  const root = document.getElementById('study-queue');
  if (root) mountStudy(root);
}
