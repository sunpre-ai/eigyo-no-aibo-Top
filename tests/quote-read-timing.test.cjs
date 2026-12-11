const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const html=fs.readFileSync('app/index.html','utf8');
const scope={role:'営業',session:'t',scope:'A',lookupVersion:1,permissions:'a'};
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
  const read=()=>c.pwaNotebookRead('getQuoteWorkspace','t','2026-12-11','2026-12-18');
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
