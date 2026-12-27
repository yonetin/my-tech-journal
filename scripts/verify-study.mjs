import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { COURSE, STORAGE_KEY } from '../study.mjs';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = new URL('../', import.meta.url);
const files = JSON.parse(await readFile(new URL('data/index.json', root), 'utf8'));
const names = files.filter(f => typeof f === 'string' && /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().reverse();
const edition = JSON.parse(await readFile(new URL('data/'+names[0],root),'utf8'));
const routes = new Map([['/','index.html'],['/index.html','index.html'],['/study.mjs','study.mjs'],['/apple-touch-icon.png','apple-touch-icon.png'],['/data/index.json','data/index.json'],...names.map(n=>['/data/'+n,'data/'+n])]);
const server = createServer(async (req,res)=>{
  const path = routes.get(new URL(req.url,'http://localhost').pathname);
  if(!path){res.writeHead(404);res.end();return;}
  try {
    const mime = path.endsWith('.json')?'application/json':path.endsWith('.mjs')?'text/javascript':path.endsWith('.png')?'image/png':'text/html;charset=utf-8';
    res.writeHead(200,{'Content-Type':mime,'Cache-Control':'no-store'});
    res.end(await readFile(new URL(path,root)));
  } catch { res.end(); }
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const url='http://127.0.0.1:'+server.address().port+'/';
let browser;
try {
  browser=await chromium.launch({headless:true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE}:{})});
  for(const width of [320,390,1280]){
    const context=await browser.newContext({viewport:{width,height:900}});
    await context.route('**/*',route=>route.request().url().startsWith(url)?route.continue():route.abort());
    try {
      const page=await context.newPage();
      const errors=[];page.on('pageerror', e=>errors.push(e.message));
      await page.clock.install({time:new Date('2026-12-27T14:59:00Z')});
      await page.goto(url);
      const study=page.locator('#study-queue'),title=study.locator('[data-study-title]'),progress=study.locator('[data-study-progress]'),mark=study.locator('[data-study-mark]'),link=study.locator('[data-study-link]');
      await study.waitFor({state:'visible'});
      await page.locator('#content article').first().waitFor();
      assert.equal(await page.locator('#content article').count(),edition.articles.length);
      assert.equal(await page.locator('#content article h3').first().innerText(),edition.articles[0].title);
      assert.equal(await page.locator('#total').innerText(),edition.articles.length+'記事');
      assert.equal(await title.innerText(),COURSE[0].title);
      assert.equal(await link.getAttribute('href'),COURSE[0].url);
      assert.equal(await progress.innerText(),'0 / 4 読了');
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'no horizontal overflow');
      await page.locator('#date').selectOption(names.at(-1).slice(0,-5));
      assert.equal(await title.innerText(),COURSE[0].title,'archive independent');
      await page.locator('#latest').click();
      assert.equal(await page.locator('#content article').count(),edition.articles.length);
      await mark.click();
      assert.equal(await title.innerText(),'今日の学習は完了');
      assert.equal(await progress.innerText(),'1 / 4 読了');
      assert.equal(await mark.isVisible(),false);
      await page.reload();
      await study.waitFor({state:'visible'});
      assert.equal(await title.innerText(),'今日の学習は完了');
      for (let i=1;i<COURSE.length;i++){
        await page.clock.setSystemTime(new Date(Date.UTC(2026,11,27+i-1,15,0,0)));
        await page.reload();
        await study.waitFor({state:'visible'});
        assert.equal(await title.innerText(),COURSE[i].title);
        assert.equal(await link.getAttribute('href'),COURSE[i].url);
        await mark.click();
        assert.equal(await progress.innerText(),(i+1)+' / 4 読了');
      }
      assert.match(await title.innerText(),/完了$/);
      assert.equal(await mark.isVisible(),false);
      await page.reload(); await study.waitFor({state:'visible'});
      assert.equal(await progress.innerText(),'4 / 4 読了');
      await page.evaluate(key=>localStorage.setItem(key,'{'),STORAGE_KEY);
      await page.reload(); await study.waitFor({state:'visible'});
      assert.equal(await progress.innerText(),'進捗取得不能');
      assert.equal(await page.evaluate(key=>localStorage.getItem(key),STORAGE_KEY),'{');
      assert.equal(await mark.isVisible(),false);
      assert.deepEqual(errors,[]);
      console.log('PASS width='+width+' existing articles='+edition.articles.length+' JST queue/archive/reload/completion/corrupt state');
    } finally {await context.close();}
  }
} finally { if(browser) await browser.close(); await new Promise(resolve=>server.close(resolve)); }
