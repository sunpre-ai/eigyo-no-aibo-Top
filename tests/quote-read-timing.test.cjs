const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const html=fs.readFileSync('app/index.html','utf8');
test('新旧とも同じ再取得条件で計測し、一覧内訳は指定した数値だけを表示する',()=>{
  for(const mode of ['baseline','fresh','']){
    const c=vm.createContext({window:{},location:{search:'?quoteTiming='+mode},URLSearchParams,document:{addEventListener(){}}});
    const start=html.indexOf('const quoteTimingMode=');
    vm.runInContext(html.slice(start,html.indexOf('  let current;',start))+'window.detail=breakdown;}',c);
    if(!mode){assert.equal(c.window.detail,undefined);continue;}
    assert.equal(c.window.aiboQuoteTimingMode,'fresh');
    assert.equal(c.window.aiboQuoteBaseline,mode==='baseline');
    assert.equal(c.window.detail({tabsMs:4,ordersMs:100,secretMs:123,quotesMs:'非表示'}),'\n一覧内訳（ms） 参照 4 ／ 受注 100');
    assert.equal(c.window.detail({readMs:8}),'');
  }
});
const scope={role:'営業',session:'t',scope:'A',lookupVersion:1,permissions:'a'};
function priorityFixture(mode,views=['details','quotes','home','cases','daily','questions']){
  function deferred(){
    const job={};
    job.promise=new Promise((resolve,reject)=>{job.resolve=resolve;job.reject=reject;});
    return job;
  }
  const calls=[],waiting=deferred(),started=deferred();
  const c=vm.createContext({window:{aiboQuoteTimingMode:mode},structuredClone,tab:'quotes',selected:'',
    previewSelection:null,dashboardLoadKey:'view',pwaViewKey:()=>'view',dashboardLoadPromise:waiting.promise,
    pwaLoadedView:{key:'view',liveQuoteSince:200}});
  vm.runInContext(html.slice(html.indexOf('const quotePriority='),html.indexOf('function pwaTargetView(')),c);
  vm.runInContext(fs.readFileSync('app/view-notebook.js','utf8'),c);
  let actor={...scope};
  const book=c.window.aiboViewNotebook.create({context:()=>actor,views:()=>[...views],
    storage:{read:async()=>[],write:async()=>{},remove:async()=>{}},
    fetch:async(current,names)=>{
      calls.push([...names]);
      return {available:true,role:'営業',permissions:'a',revision:'r',syncedAt:100,
        views:Object.fromEntries(names.map(name=>[name,{name}]))};
    },
    beforeGroup:()=>{started.resolve();return c.waitForQuoteDashboard();},
    skipPreparedQuote:c.skipPreparedQuote});
  return {book,calls,c,waiting,started:started.promise,switchUser:()=>{actor={...scope,session:'other'};}};
}
test('一覧の完了後に他画面を再開し、古い見積の分を省いて4画面を詰める',async()=>{
  for(const mode of ['prior','1',undefined]){
    const f=priorityFixture(mode),run=f.book.sync();
    await f.started;
    if(mode!=='prior')assert.deepEqual(f.calls,[[]]);
    f.waiting.resolve();await run;
    assert.deepEqual(f.calls,mode==='prior'?[[],['details'],['quotes','home','cases','daily'],['questions']]:
      [[],['details'],['home','cases','daily','questions']]);
  }
});
test('待機中の担当切替で旧同期を終了し、取得失敗時は見積を省かず再開する',async()=>{
  const f=priorityFixture('1'),run=f.book.sync();
  await f.started;f.switchUser();f.waiting.resolve();await run;
  assert.deepEqual(f.calls,[[]]);
  const g=priorityFixture('1',['quotes']);g.c.pwaLoadedView=null;
  const retry=g.book.sync();await g.started;g.waiting.reject(Error('一覧取得失敗'));await retry;
  assert.deepEqual(g.calls,[[],['quotes']]);
});
test('新しい版・古い控え・別画面・閲覧専用の担当切替を誤って省かない',()=>{
  const {c}=priorityFixture('1');
  assert.equal(c.skipPreparedQuote({syncedAt:201}),false);
  assert.equal(c.skipPreparedQuote({syncedAt:150},120),false);
  c.tab='home';
  assert.equal(c.skipPreparedQuote({syncedAt:150}),false);
  assert.equal(c.skipPreparedQuote({syncedAt:150},160),true);
  c.previewSelection={role:'営業'};
  assert.equal(c.skipPreparedQuote({syncedAt:150},160),false);
});
test('一覧待ちの編集者に担当予定と共有予定を一度ずつ表示し、編集操作は一覧の後に出す',async()=>{
  const jobs=[],preview={querySelector:()=>null},entry={title:'架空の作業',id:'q',start:'2026-12-11T10:00:00+09:00',end:'2026-12-11T11:00:00+09:00'};
  const calendar={canEdit:true,entries:[entry],busy:[],sharedEvents:[{...entry,title:'架空の提出',allDay:true}]};
  const c=vm.createContext({window:{},tab:'quotes',selected:'',role:'CAD',token:'t',previewSelection:null,
    data:{today:'2026-12-11',projects:[]},escape:String,URLSearchParams,visible:()=>[],legacyQuotePage:()=>'',
    document:{getElementById(){},addEventListener(){}},setInterval(){},queueMicrotask:f=>jobs.push(f),
    $:()=>({querySelector:()=>preview}),pwaNotebookRead:async()=>({enabled:false,tabCalendar:calendar})});
  const start=html.indexOf('const quoteWorkspace =');
  vm.runInContext(html.slice(start,html.indexOf('</script>',start)),c);
  vm.runInContext("quoteWorkspace.pendingDashboard('一覧待ち')",c);
  await jobs.shift()();
  assert.match(preview.innerHTML,/架空の作業/);
  assert.match(preview.innerHTML,/架空の提出/);
  assert.equal((preview.innerHTML.match(/class="quote-calendar-chip"/g)||[]).length,2);
  assert.match(preview.innerHTML,/<summary>10:00 架空の作業<\/summary>/);
  assert.match(preview.innerHTML,/<summary>架空の提出<\/summary>/);
  assert.doesNotMatch(preview.innerHTML,/draggable|data-quote-slot|data-q=|<iframe/);
  assert.match(vm.runInContext('quoteWorkspace.view()',c),/data-q="office-edit"/);
  c.token='other';
  assert.doesNotMatch(vm.runInContext("quoteWorkspace.pendingDashboard('一覧待ち')",c),/架空の作業|架空の提出/);
});
test('ホームだけ見積の準備を早め、取得対象や詳細の順番を変えない',()=>{
  const c=vm.createContext({tab:'home',window:{}});
  vm.runInContext(html.slice(html.indexOf('function pwaViewNotebookNames'),html.indexOf('function pwaStartQuoteCalendar')),c);
  for(const role of ['営業','CAD','管理者']){
    c.window.aiboQuoteTimingMode='before';
    const previous=c.pwaViewNotebookNames({role});
    c.window.aiboQuoteTimingMode='1';
    const current=c.pwaViewNotebookNames({role});
    assert.deepEqual(Array.from(current.slice(0,2)),['details','quotes']);
    assert.deepEqual([...current].sort(),[...previous].sort());
    c.tab='cases';assert.deepEqual(c.pwaViewNotebookNames({role}),previous);c.tab='home';
  }
});
function create(){
  const calls=[],book={authorized:()=>({...scope}),record(){},remember(){}};
  const c=vm.createContext({data:{today:'2026-12-11'},tab:'home',role:'営業',token:'t',previewSelection:null,
    pwaListRefresh:null,window:{aiboViewNotebookState:book},document:{hidden:false},
    rpc:(...args)=>new Promise(resolve=>calls.push({args,resolve}))});
  vm.runInContext(html.slice(html.indexOf('function pwaStartQuoteCalendar'),html.indexOf('const pwaRestoredDraftForms')),c);
  return {c,calls,book};
}
test('先読みと見積タブが通信を共有し、保存や権限変更を挟むと共有しない',async()=>{
  const {c,calls,book}=create();
  assert.equal(c.pwaStartQuoteCalendar(scope),true);
  c.tab='quotes';
  const read=()=>c.pwaNotebookRead('getQuoteWorkspace','t','2026-12-01','2027-01-01');
  const a=read();
  assert.equal(calls.length,1);
  book.authorized=()=>({...scope,lookupVersion:2});
  const b=read();
  book.authorized=()=>({...scope,lookupVersion:2,permissions:'b'});
  const d=read();
  assert.equal(calls.length,3);
  calls.forEach((v,i)=>v.resolve(i));
  assert.deepEqual(await Promise.all([a,b,d]),[0,1,2]);
});
test('非表示・担当切替・別セッション・既に見積用の場合は先読みしない',()=>{
  const {c,calls}=create();
  assert.equal(c.pwaStartQuoteCalendar({...scope,session:'old'}),false);
  c.document.hidden=true;assert.equal(c.pwaStartQuoteCalendar(scope),false);
  c.document.hidden=false;c.previewSelection={};assert.equal(c.pwaStartQuoteCalendar(scope),false);
  c.previewSelection=null;c.tab='quotes';assert.equal(c.pwaStartQuoteCalendar(scope),false);
  assert.equal(calls.length,0);
});
test('作業ノートの権限確認の後、他画面の取得前に開始し、後段へ開始済みと渡す',async()=>{
  const c=vm.createContext({window:{},structuredClone,console});
  vm.runInContext(fs.readFileSync('app/view-notebook.js','utf8'),c);
  const log=[];
  const book=c.window.aiboViewNotebook.create({context:()=>({...scope}),views:()=>['details'],
    storage:{read:async()=>[],write:async()=>{},remove:async()=>{}},
    fetch:async(s,views)=>{log.push(views.length?'他画面':'権限');return {available:true,role:'営業',permissions:'a',revision:'r',syncedAt:1,views:{}};},
    beforeViews:()=>{log.push('予定');return true;},prefetch:(_,started)=>log.push(started)});
  await book.sync();
  assert.deepEqual(log,['権限','予定','他画面',true]);
});
