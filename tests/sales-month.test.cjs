const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const month=require('../app/sales-month.js'),flow=require('../app/sales-workflow.js'),html=fs.readFileSync('app/index.html','utf8');
test('対象月の免除は指定した2026年9〜11月だけで、上棟日から推定しない',()=>{
 for(const m of ['2026-09','2026-10','2026-11'])assert.equal(month.trial(m),true);
 for(const m of ['', '2026-08','2026-12','2027-09'])assert.equal(month.trial(m),false);
 const p={salesInputExempt:true,salesRecorded:false,erectionDone:true,salesTargetMonth:'2026-10'};
 assert.equal(flow.canSell(p,'2026-12-04'),false);assert.equal(flow.stages(p)[5].exempt,true);assert.equal(flow.stages(p)[5].done,false);
 const complete={...p,source:'データ',outcome:'受注',complete:true,factory:{items:Array.from({length:6},()=>({state:'done'}))},negotiationAmount:{amount:100}};
 assert.match(flow.flowHtml(complete),/売上入力免除あり/);assert.doesNotMatch(flow.flowHtml(complete),/すべて登録済み/);
});
test('管理者は全体、営業は自分の未売上受注だけ。閲覧モード・CAD・確定済みを拒否する',()=>{
 const p={id:'fictional-order',source:'データ',outcome:'受注',sales:'甲'},c={role:'営業',data:{user:{alias:'甲',roles:['営業']}}};
 assert.equal(month.eligible(p,c),true);assert.equal(month.eligible({...p,sales:'乙'},c),false);
 assert.equal(month.eligible(p,{role:'管理者',data:{user:{alias:'管',roles:['管理者']}}}),true);
 assert.equal(month.eligible({...p,salesRecorded:true},c),false);
 for(const key of ['adminPreview','readOnlyReview'])assert.equal(month.eligible(p,{...c,data:{...c.data,[key]:true}}),false);
 assert.equal(month.eligible(p,{...c,role:'CAD'}),false);
});
test('まとめて設定する計画には選んだ案件と対象月だけを含め、金額や完了を付けない',()=>{
 assert.deepEqual(month.plan([{id:'a',month:'2026-10',checked:true},{id:'b',month:'',checked:false}]),[{id:'a',month:'2026-10'}]);
 assert.throws(()=>month.plan([{id:'a',month:'',checked:true}]));
 assert.throws(()=>month.plan([{id:'a',month:'2026-13',checked:true}]));
});
test('免除の案件は売上入力フォームを表示せず、売上済の件数に加算しない',()=>{
 const c=vm.createContext({data:{today:'2026-12-04',user:{alias:'甲'},salesPeople:[]},role:'営業',escape:v=>String(v??''),salesAmountInitialValue:()=>'',salesAmountCopyControl:()=>'',sortOrdersByDates:v=>v,salesDisplayName:v=>v,erectionSalesCard:()=>''});
 for(const name of ['salesMonthCaseControl','salesRecordForm','erectionSalesGroups']){const a=html.indexOf('function '+name+'('),b=html.indexOf('\nfunction ',a+1);vm.runInContext(html.slice(a,b),c);}
 const p={id:'fictional-order',source:'データ',outcome:'受注',sales:'甲',salesInputExempt:true,salesTargetMonth:'2026-10'};
 assert.doesNotMatch(c.salesRecordForm(p),/<form data-sales-record/);assert.match(c.salesRecordForm(p),/免除/);
 const grouped=c.erectionSalesGroups([p]);assert.match(grouped,/売上未確認 0件/);assert.match(grouped,/売上済 0件/);assert.match(grouped,/入力免除 1件/);
});
