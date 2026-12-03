const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync('app/index.html', 'utf8');
const taskSource = html.slice(html.indexOf('async function task('), html.indexOf('async function load(){'));
const refreshSource = html.slice(html.indexOf('async function pwaRefreshDashboard('), html.indexOf('function pwaReadPreparedQuietly('));

function fixture() {
  const nodes = new Map(), timers = new Set(), effects = { loads: 0, overlays: 0, errors: [], messages: [] };
  let resolve, reject, now = 1000;
  const c = vm.createContext({
    token: 'fixture', busy: false, pwaListRefresh: null, tab: 'home', data: {today:'2026-12-03'},
    dailyState:null,dailyPreview:'',dailyViewing:false,
    window: { aiboWorkspace:{ beginTask:()=>()=>{} }, aiboOperations:{restrictEditing(){}}, aiboPersonalCompanion:{hasEdits:()=>false} },
    $: id => { if(!nodes.has(id))nodes.set(id,{hidden:true,inert:false,innerHTML:'前回の一覧'});return nodes.get(id); },
    performance:{now:()=>now}, setInterval:fn=>{timers.add(fn);return fn;}, clearInterval:id=>timers.delete(id),
    pwaDisplayScope:()=> 'fixture-scope',pwaTargetView:()=>({name:'home'}),pwaViewKey:()=> 'home',pwaUpdateListSync(){},
    showLoading:()=>effects.overlays++, hideLoading(){}, applyPreviewReadOnly(){},updateNotificationReadButtons(){},refreshSchedulePriority(){},
    showAppError:e=>effects.errors.push(e),message:s=>effects.messages.push(s),
    load:()=>{effects.loads++;return new Promise((ok,bad)=>{resolve=ok;reject=bad;});},
  });
  vm.runInContext(taskSource+refreshSource,c);
  return {c,nodes,effects,timers,complete:()=>resolve(),fail:()=>reject(Error('fixture通信断')),tick:()=>{now+=3000;for(const fn of timers)fn();}};
}

test('一覧を残して更新時間を表示し、二重更新・取得中の入力を防ぎ、完了後に解除する',async()=>{
  const f=fixture();const pending=f.c.pwaRefreshDashboard();
  assert.equal(f.effects.loads,1);assert.equal(f.effects.overlays,0);
  assert.equal(f.nodes.get('content').innerHTML,'前回の一覧');assert.equal(f.nodes.get('content').inert,true);
  assert.equal(f.nodes.get('pwa-refresh-progress').hidden,false);
  f.tick();assert.match(f.nodes.get('pwa-refresh-progress').textContent,/3秒.*前回の情報/);
  await f.c.pwaRefreshDashboard();assert.equal(f.effects.loads,1);
  f.complete();await pending;
  assert.equal(f.c.busy,false);assert.equal(f.nodes.get('content').inert,false);
  assert.equal(f.nodes.get('pwa-refresh-progress').hidden,true);assert.equal(f.timers.size,0);
  assert.match(f.effects.messages.at(-1),/最新情報を取得しました/);
});

test('入力途中は通信せず、失敗時は一覧を残してエラーを出し、再更新できる',async()=>{
  const f=fixture();f.c.window.aiboPersonalCompanion.hasEdits=()=>true;
  await f.c.pwaRefreshDashboard();assert.equal(f.effects.loads,0);assert.match(f.effects.messages[0],/入力中/);
  f.c.window.aiboPersonalCompanion.hasEdits=()=>false;
  const first=f.c.pwaRefreshDashboard();f.fail();await first;
  assert.equal(f.effects.errors.length,1);assert.equal(f.nodes.get('content').innerHTML,'前回の一覧');
  assert.equal(f.nodes.get('content').inert,false);assert.equal(f.c.pwaListRefresh,null);
  assert.equal(f.effects.messages.filter(s=>s.includes('取得しました')).length,0);
  const second=f.c.pwaRefreshDashboard();f.complete();await second;assert.equal(f.effects.loads,2);
});
