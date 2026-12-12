const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync('app/index.html','utf8'),stage='訂正（変更）図面作成中';
function context(){
 const c=vm.createContext({window:{},role:'営業',data:{user:{alias:'甲'}},canSales:()=>true,canCAD:()=>false,escape:v=>String(v??''),progressText:v=>String(v??'')});
 for(const name of ['progressChoices','sheetChoice','sheetProgressFields','selectedProgressStage','pwaNotebookProgressState','pwaNotebookProgressProject','fileProgressSummary','pwaProgressSummary','sharedProgressPanel']){
  const a=html.indexOf('function '+name+'('),b=html.indexOf('\nfunction ',a+1);vm.runInContext(html.slice(a,b),c);
 }
 return c;
}
test('見積・受注の営業選択肢は打合せ中の次に訂正図面作成中があり、保存済みの選択を維持する',()=>{
 const c=context();for(const source of ['見積','データ']){
  const p={id:'fictional-case',sales:'甲',source,outcome:source==='見積'?'見積':'受注',spec:'済',approval:'承',salesProgress:{stage,by:'架空担当',sheetFields:{spec:'済',approval:'承'}}};
  const choices=c.progressChoices(source,'営業');assert.equal(choices[choices.indexOf('打合せ中')+1],stage);
  assert.equal(c.progressChoices(source,'CAD').includes(stage),false);
  const output=c.sharedProgressPanel(p);assert.match(output,/<option selected>訂正（変更）図面作成中<\/option>/);
  assert.ok(output.indexOf('<option >打合せ中</option>')<output.indexOf('<option selected>'+stage+'</option>'));
 }
});

test('手元のCAD進捗は完了欄にも表示し、台帳を照合する元の値は維持する',()=>{
 const c=context();
 c.role='CAD';
 c.canCAD=()=>true;
 c.window.aiboNotebook={pending:(_caseId,_kind,who)=>who==='CAD'?{
  args:['CAD','加工データ全て完成','','','完','ー',{complete:false}],
 }:undefined};
 const p={id:'fictional-case',source:'データ',outcome:'受注',structural:'作成中',secondary:'ー',complete:false};
 const output=c.sharedProgressPanel(p);
 assert.match(output,/構造材：完 \/ 羽柄合板：ー/);
 assert.match(output,/加工データ全て完成：済/);
 assert.match(output,/"structural":"作成中","secondary":"ー","complete":false/);
 assert.equal(p.complete,false);
});
