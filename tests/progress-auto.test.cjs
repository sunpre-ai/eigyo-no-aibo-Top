const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync('app/index.html','utf8');
const src=html.slice(html.indexOf('let pwaSharedNotebook='),html.indexOf('function pwaNotebookProgressState'));
function fixture(){
  const view={name:'home'},events={},timers=new Map(),scroll=[];
  const previous={activeRole:'営業',projects:[{id:'A',source:'データ',shipping:'2026-12-20'}]};
  const next={...previous,projects:[{...previous.projects[0],shipping:'2026-12-21'}]};
  let changed=false,rendered=0,now=10000;
  const c=vm.createContext({
    data:previous,token:'x',role:'営業',previewSelection:null,busy:false,pwaPendingView:null,
    dashboardLoadPromise:null,pwaListRefresh:null,pwaDetailFreshAfter:{},pwaLoadedView:{key:'home',scope:'s',at:10},
    pwaLists:{home:{at:10},cases:{at:10}},pwaDisplayScope:()=> 's',pwaViewKey:()=>view.name,pwaTargetView:()=>view,
    document:{addEventListener:(name,f)=>events[name]=f,querySelector:()=>null},
    window:{getSelection:()=>null,aiboOperations:{},aiboPersonalCompanion:{hasEdits:()=>changed,state:()=>({})},
      aiboNotebook:{availableSnapshot:()=>20,usePrepared(){}},scrollY:89,scrollTo:v=>scroll.push(v.top)},
    $:()=>({querySelectorAll:()=>[],querySelector:()=>null}),
    setTimeout:f=>{timers.set(f,f);return f;},clearTimeout:id=>timers.delete(id),Date:{now:()=>now},
    rpc:async()=>({syncedAt:20,home:next,cases:next,role:'営業'}),
    pwaStorePreparedLists:lists=>{c.pwaLists.home={value:lists.home,at:lists.syncedAt};},
    pwaListRecord:()=>c.pwaLists.home,
    pwaRestoreListView:()=>{c.data=c.pwaLists.home.value;return true;},render:()=>rendered++
  });
  vm.runInContext(src,c);
  const tick=()=>{now+=2000;for(const f of [...timers.values()]){timers.delete(f);f();}};
  return {c,events,view,tick,next,scroll,edit:x=>changed=x,count:()=>rendered};
}
test('日程の変更だけでも画面を更新し、同じ控えでは再描画せずスクロール位置を保つ',async()=>{
  const f=fixture();
  await f.c.pwaReadSharedNotebook();f.tick();
  assert.equal(f.c.data.projects[0].shipping,'2026-12-21');
  await f.c.pwaReadSharedNotebook();f.tick();
  assert.equal(f.count(),1);assert.deepEqual(f.scroll,[89]);
});
test('取得中に始まった入力を保護し、閉じてから通信を増やさず反映する',async()=>{
  const f=fixture(),job=f.c.pwaReadSharedNotebook();
  f.edit(true);await job;f.tick();assert.equal(f.count(),0);
  f.events.focusout();f.tick();assert.equal(f.count(),0);
  f.edit(false);f.events.close();f.tick();assert.equal(f.count(),1);
});
test('保存・手動再取得より古い一覧、別の役割、閲覧中の詳細には反映しない',async()=>{
  for(const change of [
    f=>f.c.pwaDetailFreshAfter={token:'x',at:21}, f=>f.c.pwaLoadedView.at=21,
    f=>f.c.role='CAD',f=>f.c.pwaDisplayScope=()=>'other', f=>f.c.busy=true,
    f=>f.c.pwaListRefresh={},f=>f.view.name='detail',f=>f.c.document.hidden=true,
    f=>f.c.document.activeElement={closest:()=>true},f=>f.c.document.querySelector=()=>true,
    f=>f.c.previewSelection={},f=>f.next.projectRowsUnavailable=true,
    f=>f.next.projects[0].shipping='2026-12-20'
  ]){
    const f=fixture();await f.c.pwaReadSharedNotebook();change(f);f.tick();assert.equal(f.count(),0,String(change));
  }
});
test('木取提出・最終明細・工場の各工程だけの変更も検知する',async()=>{
  for(const field of ['timberSubmissionComplete','finalStatementSubmitted','complete','materialInstruction','hardwareOrdered']){
    const f=fixture();
    f.next.projects=[{...f.c.data.projects[0],[field]:true}];
    await f.c.pwaReadSharedNotebook();f.tick();
    assert.equal(f.count(),1,field);
  }
});
test('書き込み受付が停止中でも認証済みの新しい一覧を検知し、利用者が変わると破棄する',async()=>{
  const window={};
  vm.runInNewContext(fs.readFileSync('app/work-notebook.js','utf8'),{window});
  let scope='s';
  const notebook=window.aiboWorkNotebook.create({
    context:()=>({scope}),store:{list:async()=>[]},
    check:async()=>({owner:'own',accepting:false,preparedAt:32,kinds:['caseProgress'],operations:[]})
  });
  await notebook.poll(true);
  assert.equal(notebook.availableSnapshot(),32);
  assert.equal(notebook.supports('caseProgress'),false);
  scope='other';
  assert.equal(notebook.availableSnapshot(),0);
});
