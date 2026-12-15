const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
const tick=()=>new Promise(resolve=>setImmediate(resolve));
async function setup(){
 const save=deferred(),refresh=deferred(),calls=[],listeners={};
 const selectors=['[name=pair]','[name=confirmed]','[data-link-save]','[data-link-close]','[data-link-reload]','[data-link-status]','[data-link-preview]','form'];
 const nodes=Object.fromEntries(selectors.map(key=>[key,{value:'',checked:false,disabled:false,style:{},textContent:'',innerHTML:'',addEventListener(){},setAttribute(){}}]));
 const dialog={open:false,style:{},querySelector:key=>nodes[key],querySelectorAll:()=>[nodes['[name=pair]'],nodes['[name=confirmed]'],nodes['[data-link-save]'],nodes['[data-link-close]'],nodes['[data-link-reload]']],addEventListener(){},showModal(){this.open=true;},close(){this.open=false;}};
 const pair={quote:{id:'q1',site:'旧名'},order:{id:'o1',site:'正式名'},revision:'r1'};
 const ctx=vm.createContext({window:{},document:{body:{append(){}},createElement:()=>dialog,addEventListener:(event,fn)=>{listeners[event]=fn;}},data:{user:{alias:'A'}},role:'営業',token:'token',selected:'q1',tab:'quotes',rpc:(method)=>{calls.push(method);return method==='getQuoteOrderLinkOptions'?Promise.resolve({context:{source:'見積'},pairs:[pair]}):save.promise;},load:()=>{calls.push('load');return refresh.promise;}});
 vm.runInContext(fs.readFileSync('app/quote-order-link.js','utf8'),ctx);
 const open=id=>listeners.click({target:{closest:()=>({dataset:{quoteOrderOpen:id}})}});
 open('q1');await tick();nodes['[name=pair]'].value='0';nodes['[name=confirmed]'].checked=true;
 return {save,refresh,calls,dialog,nodes,ctx,open,submit:()=>nodes.form.onsubmit({preventDefault(){}})};
}
test('保存応答までは閉じず、確定後は遅い表示更新を待たずに閉じられ、二重保存できない',async()=>{
 const f=await setup(),done=f.submit();assert.equal(f.nodes['[data-link-close]'].disabled,true);
 f.save.resolve({saved:true,orderId:'o1'});await tick();
 assert.equal(f.nodes['[data-link-close]'].disabled,false);assert.equal(f.nodes['[data-link-save]'].disabled,true);assert.match(f.nodes['[data-link-status]'].textContent,/保存済み/);
 await f.submit();assert.equal(f.calls.filter(x=>x==='saveQuoteOrderLink').length,1);
 f.nodes['[data-link-close]'].onclick();assert.equal(f.dialog.open,false);f.refresh.resolve();await done;
});
test('表示更新だけが失敗した場合は保存済みを維持し、再保存を促さない',async()=>{
 const f=await setup(),done=f.submit();f.save.resolve({saved:true,orderId:'o1'});await tick();f.refresh.reject(Error('読取失敗'));await done;
 assert.match(f.nodes['[data-link-status]'].textContent,/保存済み.*再保存は不要/);assert.equal(f.nodes['[data-link-save]'].disabled,true);assert.equal(f.nodes['[data-link-close]'].disabled,false);
});
test('保存が確認できない場合は保存済みと表示せず、表示更新を始めない',async()=>{
 const f=await setup(),done=f.submit();f.save.resolve({saved:false});await done;
 assert.doesNotMatch(f.nodes['[data-link-status]'].textContent,/保存済み/);assert.equal(f.calls.includes('load'),false);assert.equal(f.nodes['[data-link-save]'].disabled,false);
});
test('旧画面を閉じて再度開いた後に届く表示更新エラーで新しい候補画面を上書きしない',async()=>{
 const f=await setup(),done=f.submit();f.save.resolve({saved:true,orderId:'o1'});await tick();f.nodes['[data-link-close]'].onclick();f.open('q2');await tick();
 const before=f.nodes['[data-link-status]'].textContent;f.refresh.reject(Error('古い読取失敗'));await done;assert.equal(f.nodes['[data-link-status]'].textContent,before);
});
test('シート反映保留の場合は保存確定後も候補の読直しと再反映を可能にする',async()=>{
 const f=await setup(),done=f.submit();f.save.resolve({saved:true,orderId:'o1',sheetPending:true});await tick();assert.equal(f.nodes['[data-link-reload]'].disabled,true);f.refresh.resolve();await done;
 assert.equal(f.nodes['[data-link-reload]'].disabled,false);assert.equal(f.nodes['[name=pair]'].disabled,false);assert.equal(f.nodes['[name=confirmed]'].checked,false);assert.match(f.nodes['[data-link-status]'].textContent,/反映が保留/);
});
