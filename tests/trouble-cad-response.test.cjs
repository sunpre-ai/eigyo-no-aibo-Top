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
    assert.match(page,/name="response" required.*対応を記録・共有/);
    assert.doesNotMatch(page,/再相談する/);
  }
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
