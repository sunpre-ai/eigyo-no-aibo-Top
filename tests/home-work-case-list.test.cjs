const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync('app/index.html','utf8');
const start = html.indexOf('function todayWorkHome(');
const render = html.slice(start, html.indexOf('\ndocument.addEventListener',start));
function home(tasks, role='CAD', previewOnly=false) {
  const ui = vm.createContext({role, data:{today:'2026-12-01', user:{name:'架空担当'}},
    todayWorkItems:()=>tasks, escape:v=>String(v).replaceAll('<','&lt;').replaceAll('"','&quot;'),
    caseProgressBird:()=>'', workEncouragement:text=>text,
    salesRegistrationReminderHome:()=>'<aside>売上登録の案内</aside>',
    erectionControl:()=>'<button data-erection-done>上棟完了</button>'});
  vm.runInContext(render, ui);
  return ui.todayWorkHome([], previewOnly);
}
function task(caseId, group, title, extra={}) {
  return {caseId,id:caseId+'|'+title,customer:'架空工務店',site:'同名邸',group,title,
    owner:'甲',ownerRole:'CAD',due:'',note:'根拠',...extra};
}

test('先行表示は作業と案件への導線を保ち、上棟完了の操作と売上登録の案内を出さない',()=>{
  const items=[task('a','erectionCheck','上棟の確認',{erectionConfirmation:true})];
  const output=home(items,'営業',true);
  assert.match(output,/今日の自分の仕事/);
  assert.match(output,/上棟の確認/);
  assert.match(output,/data-case="a"/);
  assert.doesNotMatch(output,/data-erection-done|売上登録の案内/);
  assert.match(home(items,'営業'),/data-erection-done/);
});

test('区分が異なる作業を物件ID単位で一枠にし、同名別案件・予定は分ける',()=>{
  const items=[task('a','overdue','木取表',{due:'2026-11-20'}),task('a','missing','初期入力'),
    task('b','missing','準備材'),task('','missing','予定１',{target:'schedule'}),task('','missing','予定２',{target:'schedule'})];
  const output=home(items);
  assert.equal((output.match(/class="today-work-card /g)||[]).length,4);
  assert.equal((output.match(/class="work-task"/g)||[]).length,5);
  const first=output.match(/<article[^>]*>[\s\S]*?<\/article>/)[0];
  for(const text of ['木取表','初期入力','2026-11-20','期限未設定','期限・担当の確認'])assert.ok(first.includes(text));
  assert.equal((output.match(/data-case="a"/g)||[]).length,1);
  assert.equal((output.match(/data-tab="schedule"/g)||[]).length,2);
  assert.match(output,/id="work-missing"><h3>期限・担当の確認 <span class="pill">3件/);
});
test('確認依頼と管理者の案件導線、5物件目の展開と空状態',()=>{
  const items=Array.from({length:5},(_,i)=>task(String(i),'today','確認',{target:'questions'}));
  const output=home(items,'管理者');
  assert.match(output,/data-work-case="0"/);
  assert.match(output,/data-tab="questions"/);
  assert.match(output,/<details><summary>ほかの本日まで 1件を見る/);
  assert.match(home([]),/対応が必要な仕事はありません/);
});
