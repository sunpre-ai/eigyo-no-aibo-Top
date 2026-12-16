const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync('app/index.html', 'utf8');
function setup(role='営業') {
  const data={today:'2026-12-03',user:{alias:'甲',name:'架空担当'},questions:[],reports:[],salesPeople:[{alias:'甲',name:'架空担当'}]};
  const ui=vm.createContext({role,data,canSales:p=>role==='営業'&&p.sales===data.user.alias,escape:v=>String(v??''),caseProgressBird:()=>'',shipmentProgressState:()=>({items:[]}),summarizeWorkDelays:(_ps,_people,tasks)=>tasks});
  for(const name of ['confirmedErection','inErectionBucket','isRestSalesPlan','todayWorkItems','workEncouragement','salesDelayModel','erectionControl','salesRegistrationReminderHome']) {
    const start=html.indexOf('function '+name+'(');
    vm.runInContext(html.slice(start,html.indexOf('\nfunction ',start+1)),ui);
  }
  const start=html.indexOf('function todayWorkHome(');
  vm.runInContext(html.slice(start,html.indexOf('\ndocument.addEventListener',start)),ui);
  return ui;
}
function order(extra={}) {return {id:'order-test',source:'データ',outcome:'受注',customer:'架空会社',site:'確認用住宅',sales:'甲',cad:'乙',erection:'2026-12-01',shipping:'2026-11-28',shippingConfirmed:true,salesTargets:{shippingDecisionDue:'2026-11-10',approvalDue:'2026-11-07'},salesProgress:{nextAction:'以前の打合せの記録を確認',due:'2026-11-25'},specialMaterials:{status:'未確認'},...extra};}

test('初回出荷日の翌日から出荷前の3項目を外し、延期後は未確認の項目を再表示する',()=>{
 for(const role of ['営業','管理者']){
  const ui=setup(role);
  const p=order({erection:'2026-12-10',erectionConfirmed:true,shipping:'2026-12-03',
    spec:'済',approval:'承',salesProgress:{stage:'売上確認待ち'}});
  const before=JSON.stringify(p);
  const tasks=()=>new Set(ui.todayWorkItems([p]).map(t=>t.id.split('|')[1]));
  assert.deepEqual(tasks(),new Set(['site','special','stock']));
  ui.data.today='2026-12-04';
  assert.equal(tasks().size,0);
  assert.doesNotMatch(ui.todayWorkHome([p]),/確認用住宅/);
  assert.equal(JSON.stringify(p),before);
  p.shipping='2026-12-08';
  assert.deepEqual(tasks(),new Set(['site','special','stock']));
  p.shipping='';
  p.shippingConfirmed=false;
  assert.deepEqual(tasks(),new Set(['schedule','special','stock']));
 }
});

test('出荷後も他案件との引当警告、承認、次の対応は残す',()=>{
 const ui=setup();
 const p=order({erection:'2026-12-10',stockAllocationWarning:{otherCount:1},specialMaterials:{status:'発注済み'}});
 const ids=ui.todayWorkItems([p]).map(t=>t.id);
 for(const key of ['stock-allocation','approval','next-営業'])assert.ok(ids.includes(p.id+'|'+key));
 assert.ok(!ids.some(id=>/\|(site|special|stock)$/.test(id)));
});

test('上棟済だけを期限超過から除き、古い次の対応・未解決の確認依頼は残作業に残す',()=>{
 const ui=setup(),p=order({erectionDone:true});
 ui.data.questions=[['question-test',p.id,'確認内容','確認詳細','','','2026-11-20','回答待ち']];
 const before=JSON.stringify(p),tasks=ui.todayWorkItems([p]);
 assert.ok(tasks.length>=4);
 assert.ok(tasks.every(t=>t.group==='postErection'));
 assert.ok(!tasks.some(t=>/\|(stock|stock-allocation|schedule|approval|special|site|spec-sales)$/.test(t.id)));
 assert.ok(tasks.some(t=>t.id.endsWith('|next-営業')&&t.due==='2026-11-25'));
 assert.ok(tasks.some(t=>t.id.endsWith('|question-question-test')));
 assert.ok(tasks.some(t=>t.id.endsWith('|sales')));
 assert.ok(tasks.some(t=>t.id.endsWith('|negotiation')));
 assert.equal(JSON.stringify(p),before);
 const output=ui.todayWorkHome([p]);
 assert.match(output,/id="work-postErection"><h3>上棟後の残作業 <span class="pill">1件/);
 assert.match(output,/以前の対応期限：2026-11-25/);
 assert.doesNotMatch(output,/id="work-overdue"/);
 assert.match(output,/data-case="order-test"/);
});

test('予定日経過だけ・本日予定・延期・実施未確認は自動完了にしない',()=>{
 const ui=setup();
 for(const extra of [{},{erection:'2026-12-03'},{erectionPostponed:true},{erectionPending:true}]) {
   const p=order(extra),tasks=ui.todayWorkItems([p]);
   assert.ok(tasks.some(t=>t.group==='overdue'));
   assert.ok(!tasks.some(t=>t.group==='postErection'));
 }
 assert.ok(ui.todayWorkItems([order()]).some(t=>t.id.endsWith('|erection-confirm')));
});

test('上棟完了の確認ボタンは翌日から出し、延期と取消も既存の操作へつなぐ',()=>{
 const ui=setup(),p=order({erection:'2026-12-03'});
 assert.doesNotMatch(ui.erectionControl(p),/data-done="true"/);
 assert.match(ui.erectionControl(p),/翌日以降/);
 assert.ok(!ui.todayWorkItems([p]).some(t=>t.erectionConfirmation));
 ui.data.today='2026-12-04';
 const output=ui.todayWorkHome([p]);
 assert.match(output,/上棟翌日の完了確認/);
 assert.match(output,/id="work-overdue"/,'完了確認を押すまでは以前の期限超過も残す');
 assert.match(output,/data-erection-done="order-test" data-done="true">🔨 上棟完了を確認/);
 assert.match(output,/data-postpone="order-test"/);
 assert.match(ui.erectionControl({...p,erectionDone:true}),/data-done="false"/);
});

test('売上登録後は値決め・売上の催促を消し、未解決の質問は消さない',()=>{
 const ui=setup(),p=order({erectionDone:true,salesRecorded:true});
 ui.data.questions=[['q',p.id,'追加確認','詳細','','','2026-12-02','回答待ち']];
 const tasks=ui.todayWorkItems([p]);
 assert.equal(tasks.length,1);
 assert.equal(tasks[0].group,'postErection');
 assert.match(tasks[0].id,/question-q$/);
 ui.data.questions=[];
 assert.equal(ui.todayWorkItems([p]).length,0);
});

test('最新明細に対する値決め登録済なら再催促せず、版が変われば再確認する',()=>{
 const ui=setup();
 const p=order({erectionDone:true,negotiationAmount:{amount:123,statementVersion:'r1'},finalStatement:{status:'提出済',revision:'r1'}});
 assert.ok(!ui.todayWorkItems([p]).some(t=>t.id.endsWith('|negotiation')));
 p.finalStatement.revision='r2';
 assert.ok(ui.todayWorkItems([p]).some(t=>t.id.endsWith('|negotiation')));
});

test('管理者の営業遅延集計も除外し、担当外・CAD本人には営業残作業を追加しない',()=>{
 const p=order({erectionDone:true}),admin=setup('管理者');
 assert.equal(admin.salesDelayModel([p]).length,0);
 assert.match(admin.todayWorkHome([p]),/上棟後の残作業/);
 const sales=setup();
 assert.equal(sales.todayWorkItems([order({...p,sales:'別'})]).length,0);
 const cad=setup('CAD');cad.data.user.alias='乙';
 assert.ok(!cad.todayWorkItems([p]).some(t=>t.group==='postErection'));
});
