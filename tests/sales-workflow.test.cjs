const test=require('node:test'),assert=require('node:assert/strict');
const api=require('../app/sales-workflow.js');
const today='2026-12-03';
function project(){return {id:'fictional-order',source:'データ',outcome:'受注',sales:'甲',erection:'2026-12-01',salesAmount:'',negotiationAmount:{amount:1200000,statementVersion:''},specialMaterials:{status:'未確認',note:'架空の仕様メモ'},structuralOutsource:{status:'未依頼',note:'架空の社内計算メモ',version:'v1'}};}
test('後工程の完了や日付経過から、前工程の完了を推測しない',()=>{
 const p=project();p.complete=true;
 let steps=api.stages(p);assert.equal(steps[1].done,true);assert.equal(steps[2].done,false);assert.equal(steps[3].done,false);
 p.salesRecorded=true;steps=api.stages(p);assert.equal(steps[5].done,true);assert.equal(steps[3].done,false);
 p.factory={items:Array.from({length:6},()=>({state:'done'}))};assert.equal(api.stages(p)[2].done,true);
 p.factory.items[5].state='unknown';assert.equal(api.stages(p)[2].done,false);
 p.finalStatement={revision:'changed'};assert.equal(api.stages(p)[4].done,false);assert.equal(api.initialAmount(p),'');
});
test('本人の受注案件だけを対象とし、閲覧用・CAD・別営業を拒否する',()=>{
 const p=project(),c={role:'営業',data:{user:{alias:'甲',roles:['営業']}}};assert.equal(api.eligible(p,c),true);
 for(const field of ['adminPreview','readOnlyReview'])assert.equal(api.eligible(p,{...c,data:{...c.data,[field]:true}}),false);
 assert.equal(api.eligible({...p,sales:'乙'},c),false);assert.equal(api.eligible(p,{...c,role:'CAD'}),false);
 assert.equal(api.eligible({...p,outcome:'失注'},c),false);
});
test('上棟は翌日以降・延期していない案件だけ、売上は日付と金額を検証する',()=>{
 const p=project();assert.equal(api.canErect(p,today),true);
 for(const change of [{erection:today},{erectionPending:true},{erectionPostponed:true},{archived:true}])assert.equal(api.canErect({...p,...change},today),false);
 const op=api.buildOperations(p,{sale:true,date:'2026-12-02',amount:0},today)[0];assert.deepEqual(op.args,[p.id,true,'2026-12-02','0','']);
 for(const date of ['2026-12-04','2026-02-30','', '2026/12/02'])assert.throws(()=>api.buildOperations(p,{sale:true,date,amount:100},today));
 for(const amount of ['',-1,NaN,Infinity])assert.throws(()=>api.buildOperations(p,{sale:true,date:today,amount},today));
 assert.equal(api.initialAmount(p),1200000);p.salesAmount=0;assert.equal(api.initialAmount(p),0);
});
test('なし登録は共有メモと外注の版を保つ。手配中・依頼済みや在庫なしは省略扱いにしない',()=>{
 const p=project(),input={special:'不要',outsource:true,requestId:'fictional-request'};
 const ops=api.buildOperations(p,input,today);assert.equal(ops.length,2);
 assert.deepEqual(ops[0].args,[p.id,'不要','架空の仕様メモ','']);
 assert.equal(ops[1].args[1].note,'架空の社内計算メモ');assert.equal(ops[1].args[2],'v1');assert.equal(ops[1].args[1].requestId,input.requestId);
 assert.throws(()=>api.buildOperations({...p,specialMaterials:{status:'発注済み'}},input,today));
 assert.throws(()=>api.buildOperations({...p,structuralOutsource:{status:'依頼済み'}},{outsource:true},today));
 assert.equal(api.noneAllowed({status:'在庫なし'}),false);assert.equal(api.buildOperations(p,{},today).length,0);
 assert.equal(api.stages({...p,specialMaterials:{status:'不要'}})[2].done,false);
});
test('部分失敗時も後の案件を保存し、再試行は未保存分だけ送る',async()=>{
 const ops=[{id:'a|sale',method:'recordSales',args:[]},{id:'b|special',method:'saveSpecialMaterials',args:[]}],done=new Set(),calls=[],results=[];
 await api.execute(ops,async method=>{calls.push(method);if(method==='recordSales')throw Error('架空の通信断');},done,(op,error)=>results.push([op.id,!!error]));
 assert.deepEqual(results,[['a|sale',true],['b|special',false]]);assert.equal(done.size,1);
 await api.execute(ops,async method=>calls.push(method),done,()=>{});
 assert.deepEqual(calls,['recordSales','saveSpecialMaterials','recordSales']);assert.equal(done.size,2);
});
