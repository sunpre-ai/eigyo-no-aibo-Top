const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const html = require('node:fs').readFileSync('app/index.html','utf8');
const source = html.slice(html.indexOf('const TROUBLE_CATEGORIES='),html.indexOf('function erectionSalesHome('));
const leader = {name:'水金',alias:'水',roles:['CAD','管理者'],cadLeader:true};
function view({user=leader,role='CAD',previewSelection=null,flags={},own=false,status='未対応'}={}){
  const item={id:'HELP-test',name:'架空担当',category:'その他',urgency:'通常',detail:'試験',own,status,history:[]};
  const ctx=vm.createContext({data:{user,troubles:[item],...flags},role,previewSelection,visible:()=>[],escape:String});
  return vm.runInContext(source+'\ntroublePage()',ctx);
}
test('指定の管理者はCADのまま本人と他の担当者のSOSに対応でき、新規報告も残る',()=>{
  for(const own of [true,false])for(const status of ['未対応','対応中','解決済']){
    const page=view({own,status});
    assert.match(page,/id="trouble-form"/);
    assert.match(page,/CAD画面のまま全員/);
    assert.match(page,/data-trouble-update="HELP-test".*対応状況<select name="status">/);
    assert.ok(page.includes('<option selected>'+status+'</option>'));
    assert.match(page,/今回の対応内容.*name="response" maxlength="500".*対応を記録・共有/);
    assert.equal(page.includes('解決済に変更するときは省略可'),status!=='解決済');
    assert.doesNotMatch(page,/再相談する/);
  }
});
function input(before,status,value,tagName='SELECT'){
  const ctx=vm.createContext({data:{troubles:[{id:'a',status:'解決済'},{id:'b',status:before}]}});
  vm.runInContext(source,ctx);
  let hint='',shown='';
  const field={value,setCustomValidity:s=>hint=s,reportValidity:()=>{shown=hint}};
  const result=ctx.troubleUpdateInput({dataset:{troubleUpdate:'b'},elements:{status:{value:status,tagName},response:field}});
  assert.equal(hint,'');
  return {result,shown};
}
test('未対応・対応中から解決済に変更する際だけ、空欄や空白でも履歴を記録できる',()=>{
  for(const before of ['未対応','対応中']) for(const note of ['', '　 ', '\n']){
    const {result,shown}=input(before,'解決済',note);
    assert.equal(result.status,'解決済');
    assert.equal(result.response,'解決済（補足なし）');
    assert.equal(shown,'');
  }
  assert.match(input('解決済','解決済','').shown,/すでに解決済/);
});
test('入力した内容は保持し、ほかの状態や再相談の空欄は保存前に欄を案内する',()=>{
  for(const status of ['未対応','対応中','解決済']){
    assert.equal(input('未対応',status,' 修正を確認\n済み ').result.response,'修正を確認\n済み');
  }
  for(const status of ['未対応','対応中']){
    const {result,shown}=input('未対応',status,'　 ');
    assert.equal(result,null);assert.match(shown,/今回の対応内容/);
  }
  assert.match(input('解決済','未対応','　','INPUT').shown,/再相談の理由/);
});
test('他のCAD・別の管理者のCAD表示・営業には対応欄を増やさない',()=>{
  for(const user of [{...leader,roles:['CAD']},{...leader,cadLeader:false},{...leader,name:'別担当'},{...leader,alias:'他'}]){
    assert.doesNotMatch(view({user}),/対応を記録・共有/);
  }
  assert.doesNotMatch(view({role:'営業'}),/対応を記録・共有/);
  const user={name:'別担当',roles:['CAD','管理者']};
  assert.match(view({user,role:'管理者'}),/対応を記録・共有/);
  assert.doesNotMatch(view({user,role:'管理者'}),/id="trouble-form"/);
  assert.match(view({user:{roles:['CAD']},status:'解決済',own:true}),/再相談する/);
  assert.doesNotMatch(view({user:{roles:['CAD']},status:'解決済'}),/再相談する/);
});
test('代理表示と閲覧専用は履歴だけを表示し、SOSを記録できない',()=>{
  for(const options of [{flags:{adminPreview:{}}},{previewSelection:{}},{flags:{readOnlyReview:true}},{role:'管理者',flags:{readOnlyReview:true}}]){
    const page=view({...options,own:true,status:'解決済'});
    assert.match(page,/報告・対応の履歴/);
    assert.doesNotMatch(page,/<form|対応を記録・共有|再相談する/);
  }
});

function archiveView(troubles){
  return view({flags:{troubles},role:'管理者'});
}
function solved(id,dates){
  const history=dates.map(([at,status='解決済'])=>({at,status,note:'記録',by:'テスト'}));
  return {id,name:'担当',category:'相談',urgency:'通常',detail:id,status:'解決済',history,updated:history.at(-1)?.at};
}
test('未解決を先頭に残し、解決月と各相談を閉じた状態で新しい月から表示する',()=>{
  const old=solved('old',[['2025-12-20']]), inMonth=solved('recent',[['2026-12-11']]);
  const active={...old,id:'active',status:'対応中',urgency:'急ぎ'};
  const page=archiveView([old,inMonth,active,solved('last',[['2026-12-31']])]);
  assert.match(page,/未解決 1件 \/ 解決済 3件/);
  assert.match(page,/class="late".*data-trouble-update="active".*<details class="sos-month"><summary>2026年12月　解決済 2件.*last.*recent.*2025年12月　解決済 1件/);
  assert.equal((page.match(/<details class="sos-entry"><summary>/g)||[]).length,3);
  assert.doesNotMatch(page,/<details[^>]*\bopen\b/);
  assert.doesNotMatch(archiveView([active]),/sos-month/);
});
test('後日の追記では移動せず、再相談後は再解決の月へ移動し、日付のない履歴も残る',()=>{
  const page=archiveView([solved('append',[['2026-10-15'],['2026-12-16']]),
    solved('again',[['2026-08-16'],['2026-09-11','未対応'],['2026-11-01'],['2027-01-02']]),
    solved('unknown',[]),{...solved('fallback',[]),updated:'2026-03-01'}]);
  assert.match(page,/2026年11月.*again.*2026年10月.*append.*2026年3月.*fallback.*解決日不明.*unknown/);
  assert.doesNotMatch(page,/2026年12月|2027年1月|2026年8月/);
  assert.match(archiveView([]),/未解決 0件 \/ 解決済 0件/);
});
