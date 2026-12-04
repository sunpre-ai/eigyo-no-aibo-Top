const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync('app/index.html','utf8');
function setup(){
 const p={id:'O-fixture',sales:'甲',cad:'乙',customer:'架空工務店',site:'架空住宅',source:'データ',outcome:'受注'},calls=[];
 const c=vm.createContext({data:{user:{alias:'甲'},reports:[],questions:[]},salesMonthCaseControl:()=>'',role:'営業',tab:'cases',escape:v=>String(v??''),
  document:{addEventListener(){}},report:()=>'',question:()=>'',negotiatedSalesAmount:()=>null,salesRecordForm:()=>'<form data-sales-record="O-fixture"></form>',canSales:()=>false,canCommunicate:()=>false,inErectionBucket:p=>!!p.erectionDone,
  todayWorkItems:()=>[{id:'O-fixture|sales',title:'売上を登録する',group:'postErection'},{id:'O-fixture|stock',title:'在庫を確認する',group:'missing'}],
  fullDetail:()=> '従来のCAD・管理者画面'});
 const names=['salesLifecyclePanel','status','caseActivityBadge','receiptDate','caseDates','erectionControl','quoteAssignmentPanel','quoteCadExclusionPanel','statementPanel','erectionSalesHome','sharedProgressPanel','quoteLossPanel','quoteRevisionPanel','siteSurveyInfo','visitPanel','postponeForm','hardwareReminderDetail','shipmentProgressCard','timberPanel','specialMaterialPanel','stockConfirmationPanel','structuralOutsourcePanel','customerGuidancePanel','customerMistakeHistory','preventionCasePanel','erectionReviewPanel','caseActivityPanel','orderCancelForm'];
 for(const name of names)c[name]=()=>{calls.push(name);return '<article>'+name+'</article>';};
 const a=html.indexOf('function salesDetailSection('),b=html.indexOf('\nfunction teamSummary(',a);
 vm.runInContext(html.slice(a,b),c);vm.runInContext(html.match(/^function detail\(p\).*$/m)[0],c);
 return {p,c,calls,names};
}
test('営業詳細は既存の各入力・記録を一度ずつ保ち、目的別の折りたたみへまとめる',()=>{
 const f=setup(),output=f.c.detail(f.p);
 for(const key of ['money','progress','quote','delivery','materials','customer','history','communication'])assert.match(output,new RegExp('id="sales-detail-'+key+'"'));
 for(const name of f.names.filter(n=>n!=='erectionSalesHome'))assert.equal(f.calls.filter(n=>n===name).length,1,name+'を一度だけ表示');
 assert.match(output,/id="sales-detail-progress" open/);assert.doesNotMatch(output,/id="sales-detail-money" open/);
 assert.match(output,/今確認すること/);assert.match(output,/data-sales-detail-open="money"/);
 f.p.erectionDone=true;const after=f.c.detail(f.p);assert.match(after,/id="sales-detail-money" open/);assert.doesNotMatch(after,/id="sales-detail-progress" open/);
});
test('CADの未確認報告・未解決の確認依頼は最初から開き、CAD・管理者の従来画面は維持する',()=>{
 const f=setup();f.c.data.questions=[['q',f.p.id,'件名','','','','','回答待ち']];f.c.question=()=>'<article>確認依頼</article>';
 assert.match(f.c.detail(f.p),/id="sales-detail-communication" open/);
 for(const role of ['CAD','管理者']){f.c.role=role;assert.equal(f.c.detail(f.p),'従来のCAD・管理者画面');}
});
test('日程・現場下見へのリンクは折りたたみの親を開いてからスクロールできる',()=>{
 const parent={tagName:'DETAILS',open:false,parentElement:null},target={tagName:'FORM',parentElement:parent};
 const c=vm.createContext({});const a=html.indexOf('function revealDetailTarget('),b=html.indexOf('function pwaScrollToDetail(',a);
 vm.runInContext(html.slice(a,b),c);assert.equal(c.revealDetailTarget(target),target);assert.equal(parent.open,true);
});
