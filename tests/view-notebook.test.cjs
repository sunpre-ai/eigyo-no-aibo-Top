const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { readFileSync } = require('node:fs');

const window = {};
vm.runInNewContext(readFileSync('app/view-notebook.js', 'utf8'), { window, structuredClone });

function fixture(views,extraViews) {
  const rows = new Map(), calls = [];
  let captured;
  let active = { scope: 'one-CAD', session: 'current-login', role: 'CAD' };
  let permission = 'permission-first';
  let invalid = '';
  let changed = 0;
  let now = 1;
  const store = {
    read: async scope => Array.from(rows.get(scope)?.values() || []),
    write: async row => {
      if (!rows.has(row.scope)) rows.set(row.scope, new Map());
      rows.get(row.scope).set(row.name, structuredClone(row));
    },
    remove: async (scope, matches = () => true) => {
      const records = rows.get(scope);
      if (!records) return;
      for (const name of records.keys()) if (matches(name)) records.delete(name);
      if (!records.size) rows.delete(scope);
    },
  };
  const book = window.aiboViewNotebook.create({
    context: () => active,
    views: () => views || ['details', 'cases', 'daily', 'prevention', 'troubles'],
    async fetch(actor, wanted) {
      calls.push(wanted);
      if (captured) await captured.promise;
      if (invalid==='offline') throw Error('通信不可');
      if (invalid==='partial' && !wanted.length) return { role: actor.role, available: true, permissions: permission };
      return { role: actor.role, available: true, permissions: permission, revision: 'revision-' + permission,
        extraViews, syncedAt: now, today: '2026-12-08',
        views: Object.fromEntries(wanted.map(name => [name, { today: '2026-12-08', name }])) };
    },
    storage: store,
    permissionsChanged: () => changed++,
    now: () => now,
  });
  return {
    book, rows, calls, changed: () => changed,
    switchUser: scope => { active = { ...active, scope, session: 'next-login' }; },
    switchRole: (scope, role = scope.endsWith('CAD') ? 'CAD' : '営業') => { active = { ...active, scope, role }; },
    setInvalid: value => { invalid = value; },
    setPermission: next => { permission = next; now += 60_000; },
    delay() {
      let resume;
      captured = { promise: new Promise(resolve => { resume = resolve; }) };
      return () => { captured = null; resume(); };
    },
  };
}

test('同じ権限・同じ版の再起動でも確認前の端末一覧は再取得し、無関係な画面は再利用する',async()=>{
  const f=fixture(), rows=new Map();
  for(const [name,value] of Object.entries({cases:{projects:[{activity:{unread:1}}]},details:{reports:[['r']]},
    prevention:{prevention:{}},troubles:{troubles:[{id:'x'}]},daily:{name:'再利用'}})){
    const key='dashboard:'+name;
    rows.set(key,{scope:'one-CAD',name:key,permissions:'permission-first',
      record:{value,at:100,revision:'revision-permission-first'}});
  }
  f.rows.set('one-CAD',rows);
  await f.book.sync();
  for(const name of ['cases','details','prevention','troubles'])
    assert.equal(f.book.record('dashboard:'+name).value.name,name);
  assert.equal(f.book.record('dashboard:daily').value.name,'再利用');
});
test('印刷先は同じログイン中の見積一覧だけで使い端末に保存しない', async () => {
  const f=fixture();
  await f.book.sync();
  const name='dashboard:quotes';
  f.book.remember(name,{quoteBoard:{receiptLinks:{alias:'a'}}},50,f.book.authorized());
  assert.equal(f.book.record(name).value.quoteBoard.receiptLinks.alias,'a');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.rows.get('one-CAD').has(name),false);
});

test('詳細と見積の優先順を維持し、対応済みGASの後続画面だけ通信をまとめる',async()=>{
  const views=['details','quotes','cases','questions','notifications','home','overview-process',
    'overview-history','overview-plans','overview-metrics','cancellations','prevention','troubles',
    'schedule','daily','performance','prospects'];
  const extras=['cancellations','prevention','troubles','prospects','cad-monthly','performance'];
  for(const allowed of [undefined,extras]){
    const f=fixture(views,allowed);
    await f.book.sync();
    const groups=f.calls.slice(1).map(g=>[...g]);
    assert.deepEqual(groups.slice(0,2),[['details'],views.slice(1,5)]);
    assert.equal(groups.length,allowed?4:5);
    assert.deepEqual(groups.flat().sort(),[...views].sort());
    for(const g of groups){
      assert.ok(g.length<=(allowed?6:4));
      assert.ok(g.filter(n=>!extras.includes(n)).length<=4);
    }
  }
});

test('ログイン後の同期だけで、まだ開いていない画面を一括で準備する', async () => {
  const f = fixture();
  assert.equal(f.book.record('dashboard:prevention'), null);
  await f.book.sync();
  assert.equal(f.book.record('dashboard:prevention').value.name, 'prevention');
  assert.equal(f.book.record('dashboard:details').value.name, 'details');
  assert.deepEqual(f.calls.map(views => [...views]), [[], ['details'], ['cases', 'daily', 'prevention', 'troubles']]);
  await f.book.sync(true);
  assert.equal(f.calls.length, 4);
});

test('以前の控えは権限照合前に出さず、権限が変わったら古い控えを破棄する', async () => {
  const f = fixture();
  f.rows.set('one-CAD', new Map([['dashboard:obsolete', {
    scope: 'one-CAD', name: 'dashboard:obsolete', permissions: 'expired',
    record: { value: { name: '架空の旧担当情報' }, at: 1 },
  }]]));
  assert.equal(f.book.record('dashboard:obsolete'), null);
  await f.book.sync();
  assert.equal(f.changed(), 1);
  assert.equal(f.book.record('dashboard:obsolete'), null);
  const former = f.book.authorized();
  f.setPermission('next');
  await f.book.sync(true);
  assert.equal(f.changed(), 2);
  f.book.remember('obsolete-lookup', { name: '架空' }, 120_000, former);
  assert.equal(f.book.record('obsolete-lookup'), null);
});

const caseDraft = 'draft:' + JSON.stringify(['cases', 'A', '', ['stockConfirmation', 'A']]);

test('別案件の担当変更で表示控えを更新しても、入力中の案件の下書きを消さない', async () => {
  const f = fixture();
  await f.book.sync();
  f.book.remember(caseDraft, { text: '架空の下書き' }, 20, f.book.authorized());
  const oldPermission=f.book.authorized();
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(f.rows.get('one-CAD').has(caseDraft));
  f.setPermission('other-case-assigned');
  await f.book.sync(true);
  assert.equal(f.book.record(caseDraft), null);
  assert.ok(f.rows.get('one-CAD').has(caseDraft), '下書きは編集資格の照合まで保持する');
  assert.equal(f.book.recoverDraft(caseDraft,oldPermission,()=>true),null,'前の照合結果では復元できない');
  const current=f.book.authorized();
  assert.equal(f.book.recoverDraft(caseDraft,current,()=>false),null,'入力欄の版が一致しない場合は復元しない');
  assert.equal(f.book.recoverDraft(caseDraft,current,()=>true).text,'架空の下書き');
});

test('権限がなくなった案件の下書きを消し、別案件の下書きだけ保留する', async () => {
  const f=fixture(),other='draft:' + JSON.stringify(['cases','B','','']);
  await f.book.sync();
  for(const key of [caseDraft,other])f.book.remember(key,{text:'架空'},20,f.book.authorized());
  f.setPermission('revoked-A');
  await f.book.sync(true);
  f.book.discardCaseDrafts('A',f.book.authorized());
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.book.hasHeldCaseDraft('A'),false);
  assert.equal(f.book.hasHeldCaseDraft('B'),true);
  assert.equal(f.rows.get('one-CAD').has(caseDraft),false);
  assert.equal(f.rows.get('one-CAD').has(other),true);
});

test('通信失敗と不完全な権限応答は下書きを保留し、以前の照合も失効させる', async () => {
  for(const failure of ['offline','partial']){
    const f=fixture();
    await f.book.sync();
    const old=f.book.authorized();
    f.book.remember(caseDraft,{text:'架空'},20,old);
    f.setInvalid(failure);
    await f.book.sync(true);
    assert.equal(f.book.draftAuthorized(old),false);
    assert.equal(f.book.record(caseDraft),null);
    assert.equal(f.book.recoverDraft(caseDraft,f.book.authorized(),()=>true),null);
    assert.equal(f.book.hasHeldCaseDraft('A'),true);
    f.setInvalid('');
    await f.book.sync(true);
    assert.equal(f.book.recoverDraft(caseDraft,old,()=>true),null);
    assert.equal(f.book.recoverDraft(caseDraft,f.book.authorized(),()=>true).text,'架空');
  }
});

test('同一セッションの役割往復やログアウト後は、遅い照合結果を使えない', async () => {
  const f=fixture();
  await f.book.sync();
  const old=f.book.authorized();
  f.book.remember(caseDraft,{text:'架空'},20,old);
  const resume=f.delay();
  const pending=f.book.sync(true);
  f.switchRole('one-営業');
  assert.equal(f.book.record(caseDraft),null);
  f.switchRole('one-CAD');
  resume();
  await pending;
  await f.book.sync(true);
  assert.equal(f.book.record(caseDraft),null);
  assert.equal(f.book.recoverDraft(caseDraft,old,()=>true),null);
  assert.equal(f.book.hasHeldCaseDraft('A'),true);
  await f.book.forget();
  assert.equal(f.rows.has('one-CAD'),false);
  assert.equal(f.book.hasHeldCaseDraft('A'),false);
});

test('アカウント切替後に届いた同期を破棄し、ログアウトでは使用した控えを消す', async () => {
  const f = fixture();
  const resume = f.delay();
  const pending = f.book.sync();
  f.switchUser('two-CAD');
  resume();
  await pending;
  assert.equal(f.book.record('dashboard:details'), null);
  assert.equal(f.rows.has('one-CAD'), false);
  await f.book.sync();
  assert.equal(f.book.record('dashboard:details').value.name, 'details');
  await f.book.forget();
  assert.equal(f.rows.has('two-CAD'), false);
  assert.equal(f.book.record('dashboard:details'), null);
});

test('保存後に遅れて届いた読み取りで、最新情報や下書きが消えない', async () => {
  const f = fixture();
  await f.book.sync();
  const beforeSave = f.book.authorized();
  f.book.remember('lookup:report', { name: '保存前' }, 20, beforeSave);
  f.book.remember('draft:form', { name: '入力中' }, 20, beforeSave);
  f.book.discardLookups();
  f.book.remember('lookup:report', { name: '遅れて到着' }, 30, beforeSave);
  assert.equal(f.book.record('lookup:report'), null);
  assert.equal(f.book.record('draft:form').value.name, '入力中');
  f.book.remember('lookup:report', { name: '保存後' }, 31, f.book.authorized());
  assert.equal(f.book.record('lookup:report').value.name, '保存後');
});

test('案件の入力欄は本人の完全な編集画面の照合後だけ復元し、権限不明なら提出を止める', async () => {
  const f=fixture();
  await f.book.sync();
  const field={name:'note',tagName:'TEXTAREA',type:'textarea',value:'',matches:()=>false};
  const version={name:'version',tagName:'INPUT',type:'hidden',value:'original'};
  const submit={type:'submit',matches:()=>false};
  const form={id:'',dataset:{stockConfirmation:'A'},elements:[field,version,submit],
    hasAttribute:()=>false,closest:()=>true,matches:()=>false};
  const root={querySelectorAll:()=>[form]};
  let shown='';
  const c=vm.createContext({
    window:{aiboViewNotebookState:f.book},tab:'cases',selected:'A',previewSelection:null,
    pwaLoadedView:null,pwaViewKey:()=>'detail:A',$:()=>root,message:value=>{shown=value;},
  });
  const html=readFileSync('app/index.html','utf8');
  vm.runInContext(html.slice(html.indexOf('const pwaRestoredDraftForms='),
    html.indexOf('function pwaDraftRecheckNotice(')),c);
  field.value='架空入力';
  c.pwaRememberFormDraft(form);
  f.setPermission('other-case-change');
  await f.book.sync(true);
  field.value='';
  // 別画面を経由して同じ案件へ戻ったときの新しいフォーム。
  const newField={...field},newForm={...form,elements:[newField,version,submit]};
  root.querySelectorAll=()=>[newForm];
  const view={name:'detail',caseId:'A'}, current=f.book.authorized();
  const snapshot={user:{alias:'担当A',roles:['CAD']},activeRole:'CAD',projectRowsUnavailable:false,
    projects:[{ id:'A',source:'データ',outcome:'受注',sales:'別担当',cad:'担当A' }],
    questions:[],reports:[],customerMistakeHistory:[],siteVisits:[]};
  assert.equal(c.pwaCaseDraftProof({...snapshot,projects:undefined},view,current),null);
  assert.equal(c.pwaCaseDraftProof({...snapshot,siteVisits:undefined},view,current),null);
  assert.equal(c.pwaCaseDraftProof({...snapshot,projects:[]},view,current).denied,true);
  assert.equal(c.pwaCaseDraftProof({...snapshot,projects:[{...snapshot.projects[0],cad:'異動先'}]},view,current).denied,true);
  const submitted={target:newForm,blocked:false,preventDefault(){this.blocked=true;},stopImmediatePropagation(){}};
  c.pwaRestoreFormDrafts();
  c.pwaDraftSubmitGuard(submitted);
  assert.equal(newField.value,'');
  assert.equal(submitted.blocked,true);
  assert.match(shown,/編集権限/);
  c.pwaLoadedView={key:'detail:A',draftProof:c.pwaCaseDraftProof(snapshot,view,current)};
  c.pwaRestoreFormDrafts();
  assert.equal(newField.value,'架空入力');
  f.setInvalid('offline');
  await f.book.sync(true);
  c.pwaHideRestoredDrafts();
  assert.equal(newField.value,'');
  assert.equal(c.pwaCaseDraftProof(snapshot,view,current),null);
});

async function heldTrouble(){
  const f=fixture();
  await f.book.sync();
  const select=(name,value)=>({name,value,tagName:'SELECT',options:[{value}],matches:()=>false});
  const detail={name:'detail',tagName:'TEXTAREA',maxLength:500,value:'相談メモ',matches:()=>false};
  const linked=select('caseId','');
  const form={id:'trouble-form',dataset:{},elements:[select('category','その他'),select('urgency','急ぎ'),linked,detail,
    {type:'submit',matches:()=>false}],matches:()=>false,hasAttribute:()=>false,closest:()=>true};
  const root={querySelectorAll:()=>[form]};
  const c=vm.createContext({
    window:{aiboViewNotebookState:f.book},tab:'troubles',role:'CAD',selected:'',previewSelection:null,
    data:{user:{roles:['CAD']},troubles:[],activeRole:'CAD'},pwaLoadedView:{name:'troubles',key:'current'},
    pwaViewKey:()=>'current',$:()=>root,message(){},
  });
  const html=readFileSync('app/index.html','utf8');
  vm.runInContext(html.slice(html.indexOf('const pwaRestoredDraftForms='),
    html.indexOf('function pwaDraftRecheckNotice(')),c);
  c.pwaRememberFormDraft({...form});
  f.setPermission('changed');await f.book.sync(true);
  detail.value='';
  const guard=()=>{
    const event={target:form,blocked:false,preventDefault(){this.blocked=true},stopImmediatePropagation(){}};
    c.pwaDraftSubmitGuard(event);
    return event.blocked;
  };
  assert.equal(guard(),true);
  return {f,c,detail,linked,form,guard};
}
test('保留した新規SOSは本人の投稿画面で復元でき、再入力済みの本文は上書きしない',async()=>{
  for(const editing of [false,true]){
    const {c,detail,form,guard}=await heldTrouble();
    if(editing){detail.value='新しい本文';c.pwaRememberFormDraft(form)}
    c.pwaRestoreFormDrafts();
    assert.equal(detail.value,editing?'新しい本文':'相談メモ');
    assert.equal(guard(),false);
  }
});
test('SOSの役割・画面・選択肢・編集可否を確認できないときは保留を維持する',async()=>{
  for(const change of [x=>x.c.data.readOnlyReview=true,x=>x.c.previewSelection={},
    x=>x.c.data.adminPreview={},x=>x.c.data.user.roles=[],x=>x.c.role='営業',
    x=>x.c.pwaLoadedView.key='prev',x=>x.linked.options=[],x=>x.detail.matches=()=>true,
    x=>x.form.elements.at(-1).matches=()=>true]){
    const x=await heldTrouble();change(x);
    x.c.pwaRestoreFormDrafts();
    assert.equal(x.detail.value,'');
    assert.equal(x.guard(),true);
  }
});
test('通信断中はSOSの復元を保留し、再確認後にだけ本人の下書きを戻す',async()=>{
  const {f,c,guard,detail}=await heldTrouble();
  f.setInvalid('offline');await f.book.sync(true);c.pwaRestoreFormDrafts();
  assert.equal(guard(),true);
  assert.equal(detail.value,'');
  f.setInvalid('');await f.book.sync(true);c.pwaRestoreFormDrafts();
  assert.equal(detail.value,'相談メモ');
  assert.equal(guard(),false);
  f.switchUser('two-CAD');await f.book.sync(true);
  assert.equal(f.book.record('draft:["troubles","","trouble-form",null]'),null);
});

async function heldForm(tab,role,id,dataset={},extra=[]){
  const f=fixture();
  if(role!=='CAD')f.switchRole('one-'+role,role);
  await f.book.sync();
  const field={name:'note',tagName:'TEXTAREA',value:'本人の入力',maxLength:500,matches:()=>false};
  const submit={type:'submit',matches:()=>false};
  const form={id,dataset,elements:[field,...extra,submit],matches:()=>false,hasAttribute:()=>false,closest:()=>true};
  const root={querySelectorAll:()=>[form]};
  const c=vm.createContext({window:{aiboViewNotebookState:f.book},tab,role,selected:'',previewSelection:null,
    data:{user:{alias:'担',roles:[role]},activeRole:role,projects:[]},dailyState:{draft:{date:'2026-12-15',revision:1}},
    dailyEditIndex:-1,pwaLoadedView:{name:tab,key:'current'},pwaViewKey:()=>'current',$:()=>root,message(){}});
  const html=readFileSync('app/index.html','utf8');
  vm.runInContext(html.slice(html.indexOf('const pwaRestoredDraftForms='),html.indexOf('function pwaDraftRecheckNotice(')),c);
  c.pwaRememberFormDraft({...form});
  f.setPermission('changed');await f.book.sync(true);
  field.value='';
  const blocked=()=>{
    const e={target:form,preventDefault(){this.blocked=true},stopImmediatePropagation(){}};
    c.pwaDraftSubmitGuard(e);
    return !!e.blocked;
  };
  assert.equal(blocked(),true);
  return {f,c,field,form,blocked};
}
test('案件以外の各画面は本人の権限の再照合後だけ下書きから送信を再開する',async()=>{
  for(const args of [['prospects','営業','prospect-form'],['daily','営業','daily-summary-form'],
    ['questions','営業','',{answer:'Q'}],['cad-monthly','CAD','cad-effort-form'],
    ['schedule','管理者','team-event-form'],['prevention','管理者','',{preventionPublish:'M'}]]){
    const {c,field,blocked}=await heldForm(...args);
    c.pwaRestoreFormDrafts();
    assert.equal(field.value,'本人の入力',args.join('/'));
    assert.equal(blocked(),false);
  }
});
test('SOSの再相談は本人の解決済の相談だけを復元する',async()=>{
  for(const own of [true,false]){
    const {c,form,field,blocked}=await heldForm('troubles','CAD','',{troubleUpdate:'T'});
    form.elements.status={type:'hidden'};
    c.data.troubles=[{id:'T',status:'解決済',own}];
    c.pwaRestoreFormDrafts();
    assert.equal(field.value,own?'本人の入力':'');
    assert.equal(blocked(),!own);
  }
});
test('別の日報、違う宛先、古い版、古い画面、通信断では下書きを転記しない',async()=>{
  for(const change of ['date','recipient','version','view','offline']){
    const recipient={name:'recipient',tagName:'INPUT',type:'checkbox',value:'A',checked:true,matches:()=>false};
    const version={name:'version',type:'hidden',value:'1'};
    const {f,c,field,blocked}=await heldForm('daily','営業','daily-send-form',{},[recipient,version]);
    if(change==='date')c.dailyState.draft.date='2026-12-16';
    if(change==='recipient')recipient.value='B';
    if(change==='version')version.value='2';
    if(change==='view')c.pwaLoadedView.key='previous';
    if(change==='offline'){f.setInvalid('offline');await f.book.sync(true)}
    c.pwaRestoreFormDrafts();
    assert.equal(field.value,'');
    assert.equal(blocked(),true);
  }
});
test('案件タブの進行中の見積も最新の担当と編集画面の確認が必要',async()=>{
  const {f,c}=await heldForm('cases','CAD','question-form');
  const view={name:'detail',caseId:'Q'};
  const p={id:'Q',source:'見積',outcome:'見積',sales:'営',cad:'担'};
  const proof=project=>c.pwaCaseDraftProof({...c.data,projects:[project],projectRowsUnavailable:false,
    questions:[],reports:[],customerMistakeHistory:[],siteVisits:[]},view,f.book.authorized());
  assert.equal(proof(p).denied,false);
  assert.equal(proof({...p,cad:'別'}).denied,true);
  assert.equal(proof({...p,linkedId:'別件'}),null);
  assert.equal(proof({...p,archived:true}),null);
});
test('idという名前の入力欄があっても個人予定と共通予定の下書きを分け、旧版から一致した欄だけを復元する',async()=>{
  const {c,f,form,field}=await heldForm('schedule','営業',{});
  c.planTravelToggle=()=>{};
  form.getAttribute=()=> 'plan-form';
  const plan=c.pwaFormDraft(form);
  const team=c.pwaFormDraft({...form,getAttribute:()=> 'team-event-form'});
  assert.notEqual(plan.key,team.key);
  assert.equal(plan.legacyKey,team.legacyKey);
  assert.equal(f.book.hasHeldDraft(plan.legacyKey),true);
  field.name='title';
  c.pwaRestoreFormDrafts();
  assert.equal(field.value,'');
  assert.equal(f.book.hasHeldDraft(plan.legacyKey),true);
  field.name='note';
  c.pwaRestoreFormDrafts();
  assert.equal(field.value,'本人の入力');
  assert.equal(f.book.record(plan.key).value.values[0][1],'本人の入力');
  assert.equal(f.book.record(team.key),null);
});
test('権限を再確認する間に別の入力を始めた場合は、新しい入力を残す',async()=>{
  const {c,field,form,blocked}=await heldForm('questions','営業','',{answer:'Q'});
  field.value='再入力した回答';
  c.pwaRememberFormDraft(form);
  c.pwaRestoreFormDrafts();
  assert.equal(field.value,'再入力した回答');
  assert.equal(blocked(),false);
});
