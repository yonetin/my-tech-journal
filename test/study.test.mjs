import test from 'node:test';
import assert from 'node:assert/strict';
import { COURSE, jstDate, parseProgress, getStudyState, completeArticle } from '../study.mjs';

test('学習キューは承認された4記事を固定順で保持する', () => {
  assert.deepEqual(COURSE.map(x => x.id), ['agent-id-overview','workload-id-overview','workload-id-federation','agent-id-key-concepts']);
  assert.equal(new Set(COURSE.map(x => x.url)).size, 4);
  for (const {url} of COURSE) {
    const parsed = new URL(url);
    assert.equal(parsed.protocol, 'https:');
    assert.equal(parsed.hostname, 'learn.microsoft.com');
  }
});
test('日付はJSTで午前0時に切り替わる', () => {
  assert.equal(jstDate(new Date('2026-12-27T14:59:59.999Z')), '2026-12-27');
  assert.equal(jstDate(new Date('2026-12-27T15:00:00Z')), '2026-12-28');
});
test('未読の間は日付が変わっても最初の一記事だけ', () => {
  assert.deepEqual(parseProgress(null), []);
  for (const day of ['2026-12-27','2026-12-31']) assert.equal(getStudyState([],day).article.id, COURSE[0].id);
});
test('読了は対象IDと当日一回のみ、次の日に一つ進む', () => {
  const day = '2026-12-27';
  assert.equal(completeArticle([],day,COURSE[1].id), null);
  const done = completeArticle([],day,COURSE[0].id);
  assert.deepEqual(parseProgress(JSON.stringify(done)), done);
  assert.equal(getStudyState(done,day).kind, 'wait');
  assert.equal(completeArticle(done,day,COURSE[1].id),null);
  assert.equal(getStudyState(done,'2026-12-30').article.id,COURSE[1].id);
  assert.equal(getStudyState(done,'2026-12-26').kind,'wait');
});
test('4本で完了し以後は進行しない', () => {
  let done = [];
  for(let i=0;i<COURSE.length;i++) done=completeArticle(done,'2026-12-'+(24+i),COURSE[i].id);
  assert.equal(getStudyState(done,'2026-12-31').kind,'complete');
  assert.equal(completeArticle(done,'2026-12-31',COURSE[0].id),null);
});
test('不正または不整合な履歴は未読ゼロ扱いにしない', () => {
  for (const raw of ['{','null','{}','[null]',JSON.stringify([{id:COURSE[1].id,date:'2026-12-27'}]),JSON.stringify([{id:COURSE[0].id,date:'2026-02-30'}]),JSON.stringify(COURSE.slice(0,2).map(a=>({id:a.id,date:'2026-12-27'})))]) {
    assert.equal(parseProgress(raw),null);
    assert.equal(getStudyState(parseProgress(raw),'2026-12-27').kind,'unavailable');
  }
});
