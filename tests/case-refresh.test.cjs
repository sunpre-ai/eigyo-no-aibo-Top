const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('app/index.html','utf8');
const part=(a,b)=>source.slice(source.indexOf(a),source.indexOf(b,source.indexOf(a)));
test('表示中の区分で取得し、見積・失注の控えを受注・上棟済に流用しない',async()=>{
  const calls=[];
  const c=vm.createContext({window:{},previewSelection:null,pwaDisplayScope:()=>'',pwaConfirmationTime:()=>undefined,
    pwaCachedListRecord:()=>c.record,rpc:async(...args)=>{calls.push(args);return {projects:[]}}});
  vm.runInContext(part('async function pwaReadDashboard(','function pwaAcceptDashboard(')+
    part('function pwaCaseRequestBucket(','function pwaConfirmedList('),c);
  const view=caseId=>({caseId,name:'cases'});
  for(const bucket of ['見積','失注','受注','上棟済','']){
    const {snapshot}=await c.pwaReadDashboard(view(bucket),'fixture');
    assert.equal(calls.at(-1)[3],bucket||'受注');
    c.record={value:snapshot,at:1};
    assert.ok(c.pwaListRecord(view('見積')));
    for(const next of ['受注','上棟済',''])
      assert.equal(!!c.pwaListRecord(view(next)),!['見積','失注'].includes(bucket));
  }
});
