const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');
const {MessageChannel} = require('node:worker_threads');
const html = readFileSync('app/update.html', 'utf8');
const expected = html.match(/name="aibo-screen-version" content="([^"]+)"/)[1];

function run(registration, controller) {
  const status = {textContent:'', removeAttribute(){}, setAttribute(){this.error=true;}};
  const retry = {hidden:true, addEventListener(){}};
  const container = {controller, register: async () => registration};
  let destination;
  vm.runInNewContext(readFileSync('app/screen-update.js','utf8'), {
    document:{querySelector:selector=>selector.startsWith('meta')?{content:expected}:selector==='#status'?status:retry},
    navigator:{serviceWorker:container}, location:{replace:value=>{destination=value;}},
    MessageChannel, setTimeout, clearTimeout,
  });
  return {status,retry,container,destination:()=>destination};
}
const worker = onActivate => ({postMessage(message,ports){
  if(message==='aibo-screen-version') ports[0].postMessage(expected);
  if(message==='activate') onActivate?.();
}});
async function until(predicate) {
  for(let n=0;n<100;n++) {if(predicate())return;await new Promise(resolve=>setTimeout(resolve,10));}
  assert.fail('画面更新が完了しません');
}
test('更新ページと画面とワーカーの版を一致させ、更新ページを旧画面キャッシュへ入れない',()=>{
  assert.ok(readFileSync('app/index.html','utf8').includes('name="aibo-screen-version" content="'+expected+'"'));
  const sw=readFileSync('app/service-worker.js','utf8');
  assert.ok(sw.includes('const screenVersion = "'+expected+'"'));
  assert.doesNotMatch(sw,/"\.\/update.html"|"\.\/screen-update.js"/);
  assert.doesNotMatch(readFileSync('app/operations.js','utf8'),/controllerchange.*location.reload/);
});
test('インストール完了後のワーカーを起動し、このタブの版を確認してからアプリを開く',async()=>{
  let state;
  const waiting=worker(()=>{state.container.controller=waiting;});
  state=run({waiting,update:async()=>{}},null);
  await until(()=>state.destination());
  assert.equal(state.destination(),'./');
});
test('すでに最新版の端末でもアプリを開く',async()=>{
  const state=run({update:async()=>{}},worker());
  await until(()=>state.destination());
  assert.equal(state.destination(),'./');
});
test('取得に失敗した場合は旧画面へ進まず、エラーと再試行を表示する',async()=>{
  const state=run({update:async()=>{throw new Error('通信エラー');}},null);
  await until(()=>state.status.error);
  assert.equal(state.destination(),undefined);
  assert.equal(state.retry.hidden,false);
  assert.match(state.status.textContent,/元の入力画面はそのまま/);
});
