const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const html=require('node:fs').readFileSync('app/index.html','utf8');
const section=(from,to)=>html.slice(html.indexOf(from),html.indexOf(to,html.indexOf(from)));
function setup(){
  const stored=new Map(), warnings=[];
  const ctx=vm.createContext({data:{user:{alias:'甲'},quoteBoard:{rows:[{id:'Q-sample',site:'仮の現場'}]}},
    esc:String,message:m=>warnings.push(m),localStorage:{getItem:k=>stored.get(k),setItem:(k,v)=>stored.set(k,v),removeItem:k=>stored.delete(k)}});
  vm.runInContext(section('const quoteDisplayMemory','const quoteListDefaults')+
    section('function intakePlanNotice','function officeCalendar('),ctx);
  return {ctx,stored,warnings};
}
test('依頼の伏図のみは備考を消さずに追加でき、進捗の伏図のみ完了とは別',()=>{
  const ctx=vm.createContext({});
  vm.runInContext(section('const quoteDrawingLine','function quoteFlatFloor'),ctx);
  const mark=ctx.quoteDrawingNote;
  assert.equal(mark('',true),'【伏図のみ】');
  const note='伏図のみ完了\n元の引き継ぎ';
  assert.equal(mark(mark(note,true),true),'【伏図のみ】\n'+note);
  assert.equal(mark(note,false),note);
  assert.equal(mark('【伏図のみ】ではありません',false),'【伏図のみ】ではありません');
});
test('伏図のみは備考を後から入力しても再表示で保持し、次の担当には持ち越さない',()=>{
  const ctx=vm.createContext({role:'営業',token:'fixture',canSales:()=>true,escape:String,
    crypto:require('node:crypto'),document:{addEventListener(){}},
    data:{today:'2026-12-16',user:{name:'担当甲',alias:'甲'}}});
  vm.runInContext(section('let salesQuoteDraft','</script>'),ctx);
  ctx.salesQuoteEntryPanel();
  for(const input of [{dataset:{quoteDrawingOnly:''},checked:true},{name:'note',value:'別途連絡'}])
    ctx.updateSalesQuoteDraft({type:'input',target:{...input,closest:()=>({})}});
  assert.match(ctx.salesQuoteEntryPanel(),/data-quote-drawing-only checked.*別途連絡/);
  ctx.data.user={name:'担当乙',alias:'乙'};
  assert.doesNotMatch(ctx.salesQuoteEntryPanel(),/data-quote-drawing-only checked|別途連絡/);
});
test('並べ替え固定は本人の有効な設定だけを使い、解除・保存不可・閲覧用に対応する',()=>{
  const {ctx,stored,warnings}=setup();
  ctx.quoteDisplayOption('sort','priority');
  assert.equal(ctx.quotePinnedSort(),'priority');
  ctx.data.user.alias='乙';
  assert.equal(ctx.quotePinnedSort(),'');
  ctx.data.user.alias='甲';
  ctx.data.adminPreview={};
  assert.equal(ctx.quotePinnedSort(),'');
  delete ctx.data.adminPreview;
  assert.equal(ctx.quotePinnedSort(),'priority');
  ctx.quoteDisplayOption('sort','');
  assert.equal(stored.size,0);
  ctx.quoteDisplayOption('sort','invalid');
  assert.equal(ctx.quotePinnedSort(),'');
  ctx.localStorage=null;
  ctx.quoteDisplayOption('sort','newest');
  assert.equal(ctx.quotePinnedSort(),'newest');
  assert.equal(warnings.length,1);
});
test('3件の確認は本人・日付・物件ごと。期限と別の警告は残し、案件IDを保存しない',()=>{
  const {ctx,stored}=setup();
  const item={id:'Q-sample',day:'2026-12-20',third:true};
  const render=v=>ctx.intakePlanNotice({started:true,items:[v,{id:item.id,reason:'空き枠不足'}],deadlines:[item]});
  assert.match(render(item),/確認しました/);
  ctx.quoteDisplayOption('third',ctx.thirdNoticeKey(item));
  assert.doesNotMatch(render(item),/3件になりました/);
  assert.match(render(item),/空き枠不足.*この期間の提出期限/);
  assert.match(render({...item,day:'2026-12-21'}),/確認しました/);
  assert.doesNotMatch(JSON.stringify([...stored]),/Q-sample|仮の現場|甲/);
  ctx.data.user.alias='乙';
  assert.match(render(item),/確認しました/);
});
test('初期表示と先読みが月初から翌月初までの同じ範囲になる',()=>{
  const ctx=vm.createContext({});
  vm.runInContext(section('function pwaQuoteMonth','async function pwaPrepareNotebookLookups'),ctx);
  assert.deepEqual([...ctx.pwaQuoteMonth('2028-02-29')],['2028-02-01','2028-03-01']);
  assert.deepEqual([...ctx.pwaQuoteMonth('2026-12-31')],['2026-12-01','2027-01-01']);
  assert.match(html,/range = data.today;\s*calendarMode = 'month';/);
});
