const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const html=require('node:fs').readFileSync('app/index.html','utf8');
for(const role of ['営業','CAD','管理者']){
  test(role+'は見積一覧を軽量取得してから、選択した案件の詳細だけを要求する',async()=>{
    const requests=[];
    const c=vm.createContext({role,window:{aiboOperations:{}},selected:'',tab:'quotes',previewSelection:null,
      pwaListOpenPending:false,token:'t',pwaListRefresh:null,pwaDisplayScope:()=>role,
      rpc:async(...args)=>{requests.push(args);return {};}});
    vm.runInContext(html.slice(html.indexOf('function pwaTargetView('),html.indexOf('function pwaAcceptDashboard(')),c);
    await c.pwaReadDashboard(c.pwaTargetView(),c.token);
    c.selected='Q1';
    await c.pwaReadDashboard(c.pwaTargetView(),c.token);
    assert.deepEqual(requests.map(r=>r.slice(2,4)),[['quotes','quote-cards-v2'],['detail','Q1']]);
    c.selected=''; c.window.aiboQuotePreviousCards=true;
    await c.pwaReadDashboard(c.pwaTargetView(),c.token);
    assert.equal(requests[2][3],'quote-cards-v1');
  });
}
