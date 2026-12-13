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

async function boot({event, busy=false, version='次', stored, edits=false, elapsed=200, offline=false}={}) {
  const source=readFileSync('app/operations.js','utf8');
  const start=source.indexOf('  function startScreenUpdates()');
  const listeners=new Map(), button={hidden:true};
  let reloads=0, checks=0, opened='';
  const controller={postMessage(name,ports){
    assert.equal(name,'aibo-screen-version');
    ports[0].postMessage(version);
  }};
  const window={
    addEventListener:(n,fn)=>listeners.set(n,fn), removeEventListener:n=>listeners.delete(n),
    open:url=>{opened=url;}, navigator:{}, aiboPersonalCompanion:{hasEdits:()=>edits},
  };
  const workers={
    controller,addEventListener:(n,fn)=>listeners.set(n,fn),
    register:async()=>({update:async()=>{checks++;if(offline)throw Error('オフライン');}}),
  };
  vm.runInNewContext(source.slice(start,source.lastIndexOf('})();'))+'\nstartScreenUpdates();',{
    window,navigator:{serviceWorker:workers},busy,performance:{now:()=>elapsed},
    document:{readyState:'complete',querySelector:s=>s.startsWith('meta')?{content:'今'}:button},
    sessionStorage:{getItem:()=>stored,setItem:(_,v)=>{stored=v;},removeItem:()=>{stored=null;}},
    location:{reload:()=>reloads++},MessageChannel,clearTimeout,
    setTimeout:(fn,ms)=>setTimeout(fn,ms).unref(),
  });
  if(event)listeners.get(event)();
  listeners.get('controllerchange')();
  await until(()=>reloads>0 || !button.hidden || stored===null);
  if(!button.hidden)button.onclick();
  return {reloads,stored,checks,opened};
}

test('新しい版だけを起動時に一度適用し、同じ版のときは通信に失敗しても再読み込みしない',async()=>{
  assert.deepEqual(await boot(),{reloads:1,stored:'次',checks:1,opened:''});
  assert.deepEqual(await boot({version:'今',offline:true,stored:'今'}),{reloads:0,stored:null,checks:1,opened:''});
});
test('操作中・保存中・起動後・再読込済みの場合は手動更新のみ残す',async()=>{
  for(const guard of [{event:'input'},{event:'pointerdown'},{event:'keydown'},{event:'submit'},{busy:true},{edits:true},{stored:'次'},{elapsed:20000}]){
    const result=await boot(guard);
    assert.equal(result.reloads,0);
    assert.equal(result.opened,'./update.html');
  }
});
