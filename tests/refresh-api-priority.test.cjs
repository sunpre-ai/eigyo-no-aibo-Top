const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync('app/index.html','utf8');
const source=html.slice(html.indexOf('let pwaQuietReadPending='),html.indexOf('function pwaClearPreparedLists('));
function fixture(){
  const calls=[],timers=new Map(),resolvers=[];let timerId=0;
  const stage=name=>()=>{calls.push(name);return new Promise(resolve=>resolvers.push(resolve));};
  const c=vm.createContext({token:'fixture',data:{},busy:false,pwaListRefresh:null,dashboardLoadPromise:null,
    document:{hidden:false},window:{aiboPersonalCompanion:{poll:stage('personal')},aiboNotebook:{poll:stage('work')},aiboViewNotebookState:{sync:stage('views')}},
    pwaReadSharedNotebook:stage('shared'),pendingQuoteDashboard:()=>null,pwaDisplayScope:()=> 'fixture',
    setTimeout:fn=>{timers.set(++timerId,fn);return timerId;}});
  vm.runInContext(source,c);
  return {c,calls,timers,finish:async()=>{resolvers.shift()();await new Promise(setImmediate);},tick:()=>{const [id,fn]=timers.entries().next().value;timers.delete(id);fn();}};
}
test('手動更新中は裏側のAPIを発行せず、重複した再予約を1件にまとめる',async()=>{
  const f=fixture();f.c.dashboardLoadPromise=Promise.resolve();
  f.c.pwaReadPreparedQuietly();f.c.pwaReadPreparedQuietly();
  assert.deepEqual(f.calls,[]);assert.equal(f.timers.size,1);
  f.c.dashboardLoadPromise=null;f.tick();assert.deepEqual(f.calls,['personal']);
  for(let i=0;i<4;i++)await f.finish();
  assert.deepEqual(f.calls,['personal','work','views','shared']);
});
test('裏側の読取は1件ずつ実行し、途中で画面更新が始まったら残りを延期する',async()=>{
  const f=fixture();const first=f.c.pwaReadPreparedQuietly();
  assert.deepEqual(f.calls,['personal']);
  assert.equal(f.c.pwaReadPreparedQuietly(),first);
  f.c.busy=true;await f.finish();await first;
  assert.deepEqual(f.calls,['personal']);assert.equal(f.timers.size,1);
  f.c.busy=false;f.tick();
  for(let i=0;i<4;i++)await f.finish();
  assert.deepEqual(f.calls,['personal','personal','work','views','shared']);
});
test('ログアウト後は残りを取得せず、非表示時も本人向けお知らせの確認を残す',async()=>{
  const f=fixture();f.c.document.hidden=true;
  const pending=f.c.pwaReadPreparedQuietly();await f.finish();
  assert.deepEqual(f.calls,['personal','work']);
  f.c.token='';await f.finish();await pending;
  assert.deepEqual(f.calls,['personal','work']);
});
