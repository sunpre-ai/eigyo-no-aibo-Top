const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync('app/index.html','utf8'),stage='訂正（変更）図面作成中';
function context(){
 const c=vm.createContext({window:{},role:'営業',data:{user:{alias:'甲'}},canSales:()=>true,canCAD:()=>false,escape:v=>String(v??''),progressText:v=>String(v??'')});
 for(const name of ['progressChoices','sheetChoice','sheetProgressFields','selectedProgressStage','pwaNotebookProgressState','pwaNotebookProgressProject','sharedProgressPanel']){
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
