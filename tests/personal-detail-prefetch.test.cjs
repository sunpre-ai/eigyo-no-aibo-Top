const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { readFileSync } = require('node:fs');
const source = readFileSync('app/index.html', 'utf8');

function fixture() {
  const nodes = new Map(), events = new Map(), effects = { loads: 0, renders: 0 };
  const c = vm.createContext({
    token: 'token-a', role: 'CAD', scope: 'own', eligible: true, busy: false,
    data: { user: { alias: 'CAD-A' }, today: '2026-12-03', projects: [], notifications: { items: [], unread: 0 } },
    pwaLists: { scope: 'own' }, pwaLoadedView: { scope: 'own', name: 'home', key: 'home' },
    pwaPendingView: null, pwaOverviewViews: new Set(), pwaOverviewSections: {}, pwaDetailFreshAfter: { token: '', at: 0 },
    pwaListRefresh: null, pwaListAutoAt: 0, performance: { now: () => 1 },
    pwaDisplayScope: () => c.scope, pwaPersonalContext: () => ({ eligible: c.eligible }),
    pwaTargetView: () => ({ name: 'detail', caseId: c.caseId }), caseId: 'A',
    pwaViewKey: view => view ? view.name + ':' + view.caseId : 'detail:' + c.caseId,
    pwaNotificationState: () => ({ ready: true }), mergeNotificationSnapshot: value => value,
    pwaApplyConfirmedReports() {}, mergeSchedulePrioritySnapshot: value => value, nextSchedulePriorityRead: () => 1,
    window: { addEventListener: (name, fn) => events.set(name, fn), aiboOperations: { productionRead: false } },
    $: id => { if (!nodes.has(id)) nodes.set(id, { dataset: {}, removeAttribute() {} }); return nodes.get(id); },
    pwaSyncNotifications() {}, pwaViewStatus() {}, pwaApplySharedNotebook() {},
    render: () => effects.renders++, load: () => { effects.loads++; return Promise.resolve(); },
  });
  for (const [start, end] of [
    ['function pwaAcceptDashboard(', 'function pwaViewStatus('],
    ['function pwaEnsureDashboardView(', 'function pwaNotificationState('],
    ['function pwaListRecord(', 'function pwaUpdateListSync('],
    ['function pwaPrimePersonalViews(', 'async function pwaApplyPersonalBatch('],
  ]) {
    const a = source.indexOf(start), b = source.indexOf(end, a);
    assert.ok(a >= 0 && b > a);
    vm.runInContext(source.slice(a, b), c);
  }
  const reply = (at = 100) => ({ role: 'CAD', canPrime: true, syncedAt: at,
    snapshot: { ...c.data, projects: [{ id: 'A', cad: 'CAD-A' }, { id: 'B', cad: 'CAD-A' }], prevention: {}, siteVisits: [] },
    detailReady: true,
  });
  return { c, effects, events, nodes, reply };
}

test('図面完了後は一括報告した各案件の版を検査し、報告前の見積を復元しない',()=>{
 const {c}=fixture(),tags={A:{rev:2},B:{rev:1}};
 const record={value:{projects:[{id:'A'}],quoteBoard:{tags,rows:[{id:'B'}]}},at:10};
 c.window.aiboViewNotebookState={record:()=>record};
 const get=()=>c.pwaListRecord({name:'quotes'});
 c.pwaConfirmationSaved('reportDrawingsComplete','token-a',20,'日付',
   {saved:true,quoteTagRevisions:[{id:'A',rev:2},{id:'B',rev:3}]});
 assert.equal(get(),null);
 record.at=21;
 assert.equal(get(),null);
 tags.B.rev=3;
 assert.equal(get(),record);
 c.pwaConfirmationSaved('reportDrawingsComplete','token-a',25,'日付',{saved:true});
 assert.equal(get(),null,'旧版の応答でも保存前の控えに戻さない');
 assert.equal(c.pwaListRecord({name:'schedule'}),record);
});

test('見積の作業進捗保存後は案件を更新して戻っても古い見積の控えを使わない',()=>{
  const {c}=fixture();
  const tags={A:{labels:[],rev:1}};
  const record={value:{projects:[{id:'A'}],quoteBoard:{tags}},at:10};
  const get=name=>c.pwaListRecord({name});
  c.window.aiboViewNotebookState={record:()=>record};
  assert.equal(get('quotes'),record);
  c.pwaConfirmationSaved('saveQuoteBoardTags','token-a',20,'A',{rev:2,labels:['積算完了']});
  c.pwaListRefresh={};
  c.pwaAcceptDashboard({projects:[],activeRole:'CAD'},{name:'cases'},null,0);
  assert.equal(get('quotes'),null);
  assert.equal(get('schedule'),record);
  record.at=30;
  assert.equal(get('quotes'),null,'時刻が後でも保存前の版は使わない');
  tags.A={rev:3,labels:[]};
  assert.equal(get('quotes'),record,'他の人による新しい解除は尊重する');
  c.token='other';record.at=10;
  assert.equal(get('quotes'),record);
});

test('確認後は関係する一覧だけ古い控えを使わず、別の利用者と確認後の新着は妨げない',()=>{
  const {c}=fixture();
  const record={value:{projects:[]},at:20};
  c.window.aiboViewNotebookState={record:()=>record};
  const get=name=>c.pwaListRecord({name});
  assert.equal(get('cases'),record);
  c.pwaConfirmationSaved('markCaseActivityRead','token-a',21);
  for(const name of ['home','cases','overview','quotes'])assert.equal(get(name),null);
  assert.equal(get('schedule'),record);
  c.pwaConfirmationSaved('confirmSalesEveningPlans','other',22);
  assert.equal(get('schedule'),record);
  c.pwaConfirmationSaved('confirmSalesEveningPlans','token-a',22);
  assert.equal(get('schedule'),null);
  c.pwaLists.cases=record;
  assert.equal(get('cases'),null);
  c.token='token-b';
  assert.equal(get('cases'),record);
  c.token='token-a';
  record.at=23;
  assert.equal(get('cases'),record);
  assert.equal(get('schedule'),record);
});
test('確認対象を含まない一覧は再利用し、新しい変更の可能性がある一覧だけを読み直す',()=>{
  const {c}=fixture();
  const record={value:{projects:[{id:'A',activity:{unread:1}},{id:'B'}]},at:20};
  c.window.aiboViewNotebookState={record:()=>record};
  const get=name=>c.pwaListRecord({name});
  c.pwaConfirmationSaved('markCaseActivityRead','token-a',21,'B',{unreadTokens:[]});
  assert.equal(get('quotes'),record);
  assert.equal(get('cases'),record);
  c.pwaConfirmationSaved('markCaseActivityRead','token-a',22,'A',{unreadTokens:[]});
  assert.equal(get('cases'),null);
  record.at=23;
  assert.equal(get('cases').value.projects[0].activity.unread,1);
  record.at=20;
  record.value.quoteBoard={rows:[{id:'A',activity:{unread:1}}]};
  record.value.projects=[];
  assert.equal(get('quotes'),null);
});
test('確認依頼・図面は保存できたIDだけ差し替え、集計・別の本人・失敗・遅い控えを区別する',()=>{
  const {c}=fixture();
  const record={value:{user:{name:'架空営業'},reports:[['r'],['another']],questions:[['q']]},at:10};
  c.window.aiboViewNotebookState={record:()=>record};
  const get=name=>c.pwaListRecord({name});
  c.pwaConfirmationSaved('acknowledgeReport','token-a',11,'r',true);
  c.pwaConfirmationSaved('resolveQuestion','token-a',12,'q',true);
  for(const name of ['cases','questions','quotes','cad-team','overview-process']){
    const v=get(name).value;
    assert.equal(v.reports[0][7],'営業確認済み');
    assert.equal(v.reports[1][7],undefined);
    assert.equal(v.questions[0][7],'解決済');
  }
  assert.equal(get('overview-plans'),null);
  assert.equal(get('home'),null);
  assert.equal(record.value.reports[0][7],undefined);
  c.token='other';
  assert.equal(get('cases'),record);
  c.token='token-a';
  c.pwaConfirmationSaved('resolveQuestion','token-a',13,'other',false);
  c.pwaConfirmationSaved('acknowledgeReport','token-a',14,'r',true);
  assert.equal(get('cases'),null,'別の更新に必要な再取得を打ち消さない');
});
test('本人の準備済み詳細は初回・別案件・開き直しも通信せず描画に進む', () => {
  const f = fixture(); f.c.pwaPrimePersonalViews(f.reply());
  for (const id of ['A', 'B', 'A']) {
    f.c.caseId = id;
    assert.equal(f.c.pwaEnsureDashboardView(), true);
    assert.equal(f.nodes.get('content').dataset.pwaViewMs, '0');
    assert.equal(f.c.pwaLoadedView.preparedDetail, true);
  }
  assert.equal(f.effects.loads, 0);
});

test('控えの詳細は閲覧だけを有効にし、入力開始の押下で最新取得へ進む', async () => {
  const controls = [
    { selector: '#pwa-edit-detail' }, { selector: '[data-back]' },
    { selector: '[data-case-history]' }, { selector: 'input' },
    { selector: 'button[data-write]' }, { selector: '[data-edit-prepared-detail]' },
  ].map(control => ({ ...control, disabled: false, matches: selector => selector.split(',').includes(control.selector) }));
  const form = { insertAdjacentHTML(_at, html) { this.html = html; }, querySelector: () => controls[5] };
  const content = { insertAdjacentHTML(_at, html) { this.html = html; }, querySelector:()=>null, querySelectorAll: selector => selector === 'form[data-negotiation]' ? [form] : controls };
  let reads = 0, opened = '';
  const c = vm.createContext({
    pwaLoadedView: { preparedDetail: true }, data: {}, previewSelection: null, selected:'fixture-case',
    $: id => id === 'content' ? content : controls[0], pwaRefreshDashboard: () => {reads++;c.pwaLoadedView.preparedDetail=false;},openSalesDetailSection:key=>opened=key,
  });
  const start = source.indexOf('function pwaProtectPreparedDetail('), end = source.indexOf('function revealDetailTarget(', start);
  vm.runInContext(source.slice(start, end), c); c.pwaProtectPreparedDetail();
  assert.match(content.html, /入力・変更する/);
  assert.deepEqual(controls.map(control => control.disabled), [false, false, false, true, true, false]);
  assert.match(form.html, /最新情報を確認して金額の入力を開始する/);
  assert.equal(reads, 0); controls[0].onclick(); assert.equal(reads, 1);
  await controls[5].onclick(); assert.equal(reads, 2); assert.equal(opened,'money');
  c.pwaLoadedView.preparedDetail = false; content.html = '';
  c.pwaProtectPreparedDetail(); assert.equal(content.html, '');
});

function quoteMoneyFixture(overrides={}) {
  let focused=0;
  const details={tagName:'DETAILS',open:false};
  const amount={parentElement:details,focus(){focused++;},scrollIntoView(){}};
  const button={disabled:false};
  const prepared={dataset:{quoteSubmit:'q1'},previousElementSibling:{querySelector:()=>button},
    insertAdjacentHTML(_pos,html){this.html=html;}};
  const fresh={dataset:{quoteSubmit:'q1'},elements:{amount}};
  let form=prepared;
  const content={insertAdjacentHTML(){},querySelector:()=>form,querySelectorAll:()=>[]};
  const c=vm.createContext({
    pwaLoadedView:{preparedDetail:true,key:'q1'},selected:'q1',pwaViewKey:()=>c.selected,
    data:overrides,previewSelection:null,$:id=>id==='content'?content:{},
    pwaRefreshDashboard:async()=>{form=fresh;c.pwaLoadedView={key:'q1'};},
  });
  vm.runInContext(source.slice(source.indexOf('function pwaProtectPreparedDetail('),source.indexOf('function pwaScrollToDetail(')),c);
  c.pwaProtectPreparedDetail();
  return {c,prepared,fresh,amount,button,details,focused:()=>focused};
}

test('先行表示の見積では最新の同じ案件を取得してから提出欄を開き金額へ移動する',async()=>{
  const f=quoteMoneyFixture();
  assert.equal(f.prepared.hidden,true);
  assert.match(f.prepared.html,/type="button".*見積金額を入力する/);
  const first=f.button.onclick();
  await f.button.onclick();
  await first;
  assert.equal(f.focused(),1);assert.equal(f.details.open,true);
});

test('閲覧専用・画面確認・読込失敗・別案件・担当変更では見積金額へ移動しない',async()=>{
  for(const flags of [{readOnlyReview:true},{adminPreview:{}}])
    assert.equal(quoteMoneyFixture(flags).button.onclick,undefined);
  for(const change of [f=>{f.c.pwaRefreshDashboard=async()=>{};},f=>{f.fresh.dataset.quoteSubmit='q2';},f=>{f.amount.disabled=true;},f=>{f.c.pwaRefreshDashboard=async()=>{f.c.selected='other';};}]){
    const f=quoteMoneyFixture();change(f);
    await f.button.onclick();
    assert.equal(f.focused(),0);assert.equal(f.details.open,false);
    assert.equal(f.button.disabled,false);
  }
});

test('別の本人・役割・未取得案件と古いAPIの応答には詳細キャッシュを使わない', () => {
  const f = fixture(); f.c.pwaPrimePersonalViews(f.reply());
  f.c.scope = 'other'; assert.equal(f.c.pwaListRecord({ name: 'detail', caseId: 'A' }), null);
  f.c.scope = 'own'; assert.equal(f.c.pwaListRecord({ name: 'detail', caseId: 'OTHER' }), null);
  f.c.pwaLists = { scope: 'own' };
  const reply = f.reply(); delete reply.detailReady;
  f.c.pwaPrimePersonalViews(reply);
  assert.equal(f.c.pwaListRecord({ name: 'detail', caseId: 'A' }), null);
  f.c.pwaPrimePersonalViews({ ...f.reply(), role: '営業' });
  assert.equal(f.c.pwaListRecord({ name: 'detail', caseId: 'A' }), null);
});

test('更新候補では詳細を差し替えず、明示反映後は担当から外れた案件を残さない', () => {
  const f = fixture(); f.c.pwaPrimePersonalViews(f.reply());
  const next = f.reply(200); next.snapshot.projects = [{ id: 'B', cad: 'CAD-A' }];
  f.c.pwaPrimePersonalViews(next);
  assert.ok(f.c.pwaListRecord({ name: 'detail', caseId: 'A' }));
  f.c.pwaPrimePersonalViews(next, true);
  assert.equal(f.c.pwaListRecord({ name: 'detail', caseId: 'A' }), null);
});

test('保存後は古い控えと保存前に取得した詳細を破棄し、次の同期分から先読みを再開する', () => {
  const f = fixture(); f.c.pwaPrimePersonalViews(f.reply());
  f.c.pwaLists['detail:A'] = { at: 200, value: f.reply().snapshot };
  f.events.get('aibo-business-saved')();
  assert.equal(f.c.pwaListRecord({ name: 'detail', caseId: 'A' }), null);
  f.c.pwaPrimePersonalViews(f.reply(200), true);
  assert.equal(f.c.pwaListRecord({ name: 'detail', caseId: 'A' }), null);
  f.c.pwaPrimePersonalViews(f.reply(Date.now() + 1), true);
  assert.ok(f.c.pwaListRecord({ name: 'detail', caseId: 'A' }));
});

test('別案件の最新取得では取得済み詳細を残し、保存のイベントでは全件を破棄する', () => {
  const f = fixture(); f.c.pwaPrimePersonalViews(f.reply());
  f.c.pwaLists['detail:A'] = { at: 200, value: f.reply().snapshot };
  f.c.pwaInvalidateDetailViews(true);
  assert.ok(f.c.pwaListRecord({ name: 'detail', caseId: 'A' }));
  f.events.get('aibo-business-saved')({ type: 'aibo-business-saved' });
  assert.equal(f.c.pwaListRecord({ name: 'detail', caseId: 'A' }), null);
});

test('通常の画面取得で先読みを失効させず、明示的な最新取得で古い詳細を破棄する', () => {
  const f = fixture(); f.c.pwaPrimePersonalViews(f.reply());
  const common = f.c.pwaLists.detail;
  f.c.pwaAcceptDashboard(f.reply().snapshot, { name: 'detail', caseId: 'A' }, null, 0);
  assert.equal(f.c.pwaLists.detail, common);
  assert.equal(f.c.pwaDetailFreshAfter.at, 0);
  assert.ok(f.c.pwaListRecord({ name: 'detail', caseId: 'B' }));
  f.c.pwaListRefresh = { scope: 'own' };
  f.c.pwaAcceptDashboard(f.reply().snapshot, { name: 'detail', caseId: 'A' }, null, 0);
  assert.equal(f.c.pwaLists.detail, undefined);
  assert.ok(f.c.pwaDetailFreshAfter.at > 0);
  assert.ok(f.c.pwaListRecord({ name: 'detail', caseId: 'A' }));
});
