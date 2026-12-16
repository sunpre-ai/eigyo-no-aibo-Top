const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const html=require('node:fs').readFileSync('app/index.html','utf8');
function setup(){
 const p={source:'見積',id:'a',customer:'㈱架空社',site:'山田 太郎邸',receiptNumber:'9021',receivedDate:'2026-07-02',sales:'代',cad:'図',quoteVersion:2,outcome:'見積'};
 const d={customer:'株式会社架空社',site:'山田　太郎邸'};
 const data={user:{alias:'代',roles:['営業']},quoteBoard:{autoReceiptNumbers:true,rows:[p]},projects:[p,{...p,id:'b',outcome:'失注',receiptNumber:'9022'}]};
 const c=vm.createContext({data,role:'営業',escape:String});
 vm.runInContext(html.slice(html.indexOf('function intakePlanMatches('),html.indexOf('function salesQuoteEntryPanel(')),c);
 return {p,d,c,data};
}
test('月をまたいだ表記違い・同名の別ID・失注を区別し、本人が選ぶまでは切り替えない',()=>{
 const {p,d,c}=setup(),input={...d};
 const view=c.intakePlanPanel(d);
 for(const t of ['9021','2026-07-02','この続きでプラン③','9022','失注・終了','別物件として新規受付'])assert.ok(view.includes(t),t);
 assert.equal(c.intakePlanMatches(d).length,2);
 assert.equal(c.applyIntakePlan(input,d),false);assert.equal(input.intakePlan,undefined);
 d.planChoice='new';assert.equal(c.applyIntakePlan(input,d),true);assert.equal(input.intakePlan,undefined);
 d.planChoice='prev:a';d.planNext=3;assert.ok(c.applyIntakePlan(input,d));assert.equal(input.intakePlan.previousId,'a');assert.equal(input.intakePlan.number,3);
 p.quoteVersion=3;assert.equal(c.applyIntakePlan({...d},d),false);
});
test('元が台帳にない場合、初回と任意の途中プランから開始できる',()=>{
 const {c,d}=setup();d.site='別邸';const input={...d};
 assert.ok(c.applyIntakePlan(input,d));assert.equal(input.intakePlan,undefined);
 d.planChoice='manual';d.manualNumber='5';assert.ok(c.applyIntakePlan(input,d));assert.equal(input.intakePlan.number,5);assert.equal(input.intakePlan.previousId,undefined);
 for(const v of ['','1','0','2.5','-1','10000'])assert.equal(c.applyIntakePlan({}, {...d,manualNumber:v}),false);
});
test('別営業・削除・受注・別現場から誤って引き継がない',()=>{
 for(const extra of [{linkedId:'D'},{outcome:'受注'},{sales:'他'},{archived:true},{site:'山田太郎邸2'},{customer:'別会社'}]){
  const {p,d,c}=setup();Object.assign(p,extra);assert.equal(c.applyIntakePlan({...d},{...d,planChoice:'prev:a',planNext:3}),false);
 }
 const {d,c,data}=setup();data.quoteBoard.trash={a:{deleted:true}};assert.doesNotMatch(c.intakePlanPanel(d),/9021/);
});
