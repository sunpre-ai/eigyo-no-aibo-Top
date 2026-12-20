const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const html = require('node:fs').readFileSync('app/index.html','utf8');
const start = html.indexOf("const button=e.target.closest('#content [data-work-mode]");
const listener = html.slice(html.lastIndexOf("document.addEventListener('click'",start),html.indexOf('function nextQuotePlanLabel',start));

function modeFixture(current, code='RESULT_UNKNOWN', stale=false){
  const board={canSetWorkMode:true,workModes:{}};
  const calls=[],messages=[];
  let click,confirms=0,refreshes=0;
  const ctx={
    data:{quoteBoard:board},token:'test',previewSelection:null,busy:false,
    document:{addEventListener:(_,fn)=>{click=fn;}},
    task:fn=>fn(),confirm:()=>{confirms++;return true;},quoteModeConfirmation:()=>'確認',
    render(){},message:s=>messages.push(s),pwaConfirmationSaved(){},
    quoteWorkspace:{workChanged:async()=>{refreshes++;}},
    rpc:async(method,session,id,input)=>{
      assert.equal(method,'setQuoteWorkMode');
      assert.equal(session,'test');
      assert.equal(id,'q');
      calls.push(input);
      if(input.stateOnly||stale)return {saved:false,current};
      if(!input.fingerprint)return {saved:false,fingerprint:'confirmed'};
      throw Object.assign(Error('中断'),{code});
    },
  };
  vm.runInNewContext(listener,ctx);
  const run=()=>click({target:{closest:()=>({dataset:{workCase:'q',workMode:'rough'}})}});
  return {run,calls,messages,board,counts:()=>[confirms,refreshes]};
}
test('概算の確定応答が届かなくても二重保存せず、履歴で完了と再開を区別する',async()=>{
  for(const code of ['CONNECTION','RESULT_UNKNOWN','RESULT_PENDING','RESULT_CONFIRMED','SERVER_ERROR']){
    for(const pending of ['','rough']){
      const current={rough:!pending,rev:pending?0:1,pending};
      const f=modeFixture(current,code);
      await f.run();
      assert.deepEqual(f.calls.map(c=>[!!c.fingerprint,!!c.stateOnly]),[[false,false],[true,false],[false,true]]);
      assert.equal(f.board.workModes.q,current);
      assert.deepEqual(f.counts(),[1,1]);
      assert.match(f.messages[0],pending?/変更を再開/:/概算で保存済み/);
    }
  }
});
test('履歴が更新されていなければ成功扱いにせず、古いボタンの場合は保存せず表示を直す',async()=>{
  const f=modeFixture({rough:false,rev:0});
  await assert.rejects(f.run(),/まだ確認できません/);
  assert.deepEqual(f.counts(),[1,0]);
  assert.equal(f.board.workModes.q,undefined);
  const stale=modeFixture({rough:true,rev:1},'',true);
  await stale.run();
  assert.deepEqual(stale.counts(),[0,1]);
  assert.equal(stale.calls.length,1);
  assert.equal(stale.board.workModes.q.rough,true);
});
