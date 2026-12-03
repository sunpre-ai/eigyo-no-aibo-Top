const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync('app/index.html','utf8');
const source=html.slice(html.indexOf('function negotiatedSalesAmount('),html.indexOf('\nfunction monthlyPerformanceDetails('));

test('売上未入力なら保存済み値決め金額を仮入力し、既存売上・0円・明細変更後は上書きしない',()=>{
  const f=setup(2500000.25),before=JSON.stringify(f.c.data);
  assert.equal(f.c.salesAmountInitialValue(f.project),2500000.25);
  assert.match(f.c.erectionSalesCard(f.project),/value="2500000.25"/);
  assert.match(f.c.salesAmountCopyControl(f.project),/仮入力しています/);
  assert.equal(JSON.stringify(f.c.data),before);assert.equal(f.calls.length,0);
  for(const value of [2000000,0,'0']){f.project.salesAmount=value;assert.equal(f.c.salesAmountInitialValue(f.project),value);}
  f.project.salesAmount='';f.project.salesRecorded=true;assert.equal(f.c.salesAmountInitialValue(f.project),'');
  f.project.salesRecorded=false;f.project.finalStatement={revision:'updated'};
  assert.equal(f.c.salesAmountInitialValue(f.project),'');
  f.project.negotiationAmount.statementVersion='updated';assert.equal(f.c.salesAmountInitialValue(f.project),2500000.25);
  f.c.role='CAD';assert.equal(f.c.salesAmountInitialValue(f.project),'');
  f.c.role='営業';f.c.data.adminPreview=true;assert.equal(f.c.salesAmountInitialValue(f.project),'');
});
function setup(amount=2500000){
  const project={id:'O-fixture',sales:'甲',customer:'架空工務店',site:'架空住宅',erectionDone:true,salesRecorded:false,salesAmount:'',negotiationAmount:{amount}},calls=[],events=[];
  const feedback={textContent:''},field={value:'',disabled:false,focus(){this.focused=true;},dispatchEvent:e=>events.push(e)};
  const form={dataset:{salesRecord:project.id},elements:{amount:field,date:{value:'2026-12-03'},done:{value:'true'},note:{value:'架空の補足'}},querySelector:()=>feedback};
  const button={dataset:{useNegotiatedAmount:project.id},disabled:false,closest:()=>form};
  const c=vm.createContext({data:{user:{alias:'甲'},projects:[project]},role:'営業',selected:project.id,busy:false,Event,
    document:{addEventListener(){}},escape:v=>String(v??''),caseDates:()=>'',
    rpc:async(...args)=>calls.push(args),load:async()=>{},message(){},token:'fixture'});
  vm.runInContext(source,c);
  return {c,project,calls,events,feedback,field,form,button};
}

test('転記は金額欄だけを更新し、売上日・状態・保存済みデータを変えず通信しない',()=>{
  const f=setup(2500000.25),before=JSON.stringify(f.c.data);
  f.field.value='1000000';
  f.c.useNegotiatedSalesAmount(f.button);
  assert.equal(f.field.value,'2500000.25');assert.equal(f.field.focused,true);
  assert.equal(f.form.elements.date.value,'2026-12-03');assert.equal(f.form.elements.done.value,'true');
  assert.equal(JSON.stringify(f.c.data),before);assert.equal(f.calls.length,0);
  assert.deepEqual(f.events.map(e=>[e.type,e.bubbles]),[['input',true],['change',true]]);
  assert.match(f.feedback.textContent,/まだ保存されていません/);
});

test('転記後に修正した金額と確認した日付を、保存操作で初めて既存APIへ送る',async()=>{
  const f=setup();f.c.useNegotiatedSalesAmount(f.button);assert.equal(f.calls.length,0);
  f.field.value='2480000';f.form.elements.date.value='2026-12-02';
  const start=html.indexOf('if(f.dataset.salesRecord){'),end=html.indexOf('}else if(',start);
  vm.runInContext('async function saveFixture(f){const v=f.elements;'+html.slice(start,end+1)+'}',f.c);
  await f.c.saveFixture(f.form);
  assert.deepEqual(f.calls,[['recordSales','fixture','O-fixture',true,'2026-12-02','2480000','架空の補足']]);
});

test('値決め未登録・不正値は転記できず、売上金額の直接入力は残す',()=>{
  for(const amount of [undefined,null,'',0,-1,Infinity,'不正']){
    const f=setup(amount);f.project.negotiationAmount={amount};
    assert.match(f.c.salesAmountCopyControl(f.project),/data-use-negotiated-amount="O-fixture" disabled/);
    f.field.value='1200000';f.c.useNegotiatedSalesAmount(f.button);
    assert.equal(f.field.value,'1200000');assert.equal(f.calls.length,0);
    assert.match(f.c.erectionSalesCard(f.project),/name="amount" type="number"/);
  }
});

test('転記ボタンは送信ボタンではなく、CAD・他営業・閲覧プレビューでは表示も転記もしない',()=>{
  const f=setup();assert.match(f.c.erectionSalesCard(f.project),/type="button" data-use-negotiated-amount/);
  assert.match(f.c.erectionSalesCard(f.project),/売上状況を保存/);
  for(const set of [()=>{f.c.role='CAD';},()=>{f.c.role='管理者';},()=>{f.c.role='営業';f.c.data.adminPreview=true;},()=>{delete f.c.data.adminPreview;f.c.data.readOnlyReview=true;},()=>{delete f.c.data.readOnlyReview;f.project.sales='乙';}]){
    set();assert.equal(f.c.salesAmountCopyControl(f.project),'');f.c.useNegotiatedSalesAmount(f.button);assert.equal(f.field.value,'');
  }
  assert.equal(f.calls.length,0);
});
