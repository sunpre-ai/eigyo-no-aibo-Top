const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const html = fs.readFileSync('app/index.html','utf8');
const part = html.slice(html.indexOf('function quoteReceiptCadSettings('),html.indexOf('function renderPage()'));
test('作業進捗は排他的な共有タグとして保存し、他のタグと工程を保持する',async()=>{
  const board={tags:{p:{stage:'進行中',labels:['図面待ち'],rev:4}},canTag:true};
  const saves=[];
  const ctx=vm.createContext({data:{quoteBoard:board},role:'CAD',busy:false,token:'test',
    document:{addEventListener(){},querySelectorAll:()=>[]},message(){},
    rpc:async (method,token,id,next,rev)=>{saves.push([method,id,rev]);return {...next,rev:rev+1};}});
  vm.runInContext(part,ctx);
  ctx.quoteTagRefresh=()=>{};
  for(const v of ['伏図のみ完了','積算完了','']){
    await ctx.quoteApplyTag('p',null,v);
    assert.equal(ctx.quoteWorkLabel('p'),v);
    assert.equal(board.tags.p.stage,'進行中');
    assert.deepEqual([...board.tags.p.labels],['図面待ち',v].filter(Boolean));
  }
  assert.deepEqual(saves,[4,5,6].map(n=>['saveQuoteBoardTags','p',n]));
  ctx.rpc=async()=>{throw Error('競合')};
  await ctx.quoteApplyTag('p',null,'積算完了');
  assert.equal(ctx.quoteWorkLabel('p'),'');
  assert.match(ctx.quoteWorkControls('p'),/data-work-progress/);
  ctx.role='営業';
  assert.equal(ctx.quoteWorkControls('p'),'');
  ctx.role='CAD';ctx.data.adminPreview=true;
  assert.equal(ctx.quoteWorkControls('p'),'');
});
test('作業進捗を保存中に一覧が入れ替わっても同じ利用者の同じ案件にだけ反映する',async()=>{
  const view=rev=>({user:{alias:'担当'},projects:[{id:'p'}],quoteBoard:{canTag:true,
    tags:{p:{labels:[],stage:'',rev}}}});
  let finish;
  const c=vm.createContext({data:view(1),role:'CAD',token:'t',busy:false,
    document:{addEventListener(){},querySelectorAll:()=>[]},message(){},
    rpc:()=>new Promise(resolve=>{finish=resolve;})});
  vm.runInContext(part,c);
  c.quoteTagRefresh=()=>{};
  for(const [session,rev,expected] of [['t',1,'積算完了'],['t',3,''],['other',1,'']]){
    c.data=view(1);
    const job=c.quoteApplyTag('p',null,'積算完了');
    c.data=view(rev);c.token=session;
    finish({labels:['積算完了'],stage:'',rev:2});
    await job;
    assert.equal(c.quoteWorkLabel('p'),expected);
  }
});

test('担当者の画面確認ではカレンダーを移動でき、予定の変更操作は通さない',()=>{
  const source=html.slice(html.indexOf('function quotePreviewNavigation('));
  const context=vm.createContext({});
  vm.runInContext(source.slice(0,source.indexOf('document.addEventListener')),context);
  const button=q=>({dataset:{q},closest:s=>s==='#quote-office-calendar',hasAttribute:()=>false});
  for(const action of ['day','week','month','previous','next','refresh'])
    assert.equal(context.quotePreviewNavigation(button(action)),true);
  for(const action of ['office-new','office-edit','office-delete','apply'])
    assert.equal(context.quotePreviewNavigation(button(action)),false);
});
test('担当英字を持つCAD画面で63期・受付番号を固定し、英字と氏名で選べる',()=>{
  const person={name:'架空担当',alias:'甲'}, codes=[{name:person.name,code:'Z'}];
  const c=vm.createContext({role:'CAD',data:{quoteAssignmentPeople:{receiptCadCodes:codes,cadForLeader:[person]}},escape:String,document:{addEventListener(){}}});
  vm.runInContext(part,c);
  const p={id:'Q-test',outcome:'見積',receiptNumber:'0012',sales:'乙'};
  assert.match(c.quoteReceiptCadPicker(p),/63－<select/);
  assert.match(c.quoteReceiptCadPicker(p),/Z（架空担当）/);
  assert.match(c.quoteReceiptCadPicker(p),/0012/);
  c.role='営業';assert.equal(c.quoteReceiptCadPicker(p),'');assert.equal(c.quoteReceiptCadSettings(),'');
  c.role='CAD';c.data.quoteAssignmentPeople={};assert.equal(c.quoteReceiptCadPicker(p),'');
});
test('振り分け専用の候補は進行中の見積だけに表示し、担当英字の追加は表示しない',()=>{
  const person={name:'架空担当',alias:'甲'};
  const data={quoteAssignmentPeople:{assignmentCadCodes:[{name:person.name,code:'C'}],cadForLeader:[person]}};
  const c=vm.createContext({role:'CAD',data,escape:String,document:{addEventListener(){}}});
  vm.runInContext(part,c);
  const p={id:'Q-test',source:'見積',outcome:'見積',sharedSummary:true};
  assert.match(c.quoteReceiptCadPicker(p),/C（架空担当）/);
  assert.match(c.quoteReceiptCadPicker({...p,cad:'甲'}),/selected>C（架空担当）/);
  assert.equal(c.quoteReceiptCadSettings(),'');
  for(const fields of [{source:'データ'},{outcome:'受注'},{submitted:true},{quoteVersions:[{submitted:true}]},{archived:true},{linkedId:'O'},{cancelled:true}]){
    assert.equal(c.quoteReceiptCadPicker({...p,...fields}),'');
  }
  for(const mode of ['readOnlyReview','adminPreview']){
    data[mode]=true;assert.equal(c.quoteReceiptCadPicker(p),'');delete data[mode];
  }
  c.role='営業';assert.equal(c.quoteReceiptCadPicker(p),'');
});
test('見積の取得を待つ間にカレンダーだけを表示し、予定登録は待つ', () => {
  const jobs = [];
  const data = {today:'2026-12-05', quoteTabStart:{calendarId:'office@example.test'}};
  const context = vm.createContext({data, token:'token', role:'CAD', previewSelection:null,
    document:{getElementById:()=>({}),addEventListener(){}},setInterval(){},
    URLSearchParams,escape:String,queueMicrotask:job=>jobs.push(job)});
  const start = html.indexOf('const quoteWorkspace =');
  vm.runInContext(html.slice(start,html.indexOf('</script>',start)), context);
  const first = vm.runInContext('quoteWorkspace.view()',context);
  assert.match(first,/北川さんのカレンダー/);
  assert.doesNotMatch(first,/<iframe/);
  assert.doesNotMatch(first,/data-q="office-new"/);
  assert.doesNotMatch(first,/この期間に営業の相棒から登録した予定はありません/);
  assert.equal(jobs.length,1);
  delete data.quoteTabStart;
  assert.doesNotMatch(vm.runInContext('quoteWorkspace.view()',context),/<iframe/);
});
test('営業の予定表は共有された見積だけを表示し、日・週・月とも編集ボタンを作らない',()=>{
  const start=html.indexOf('const quoteWorkspace =');
  const source=html.slice(start,html.indexOf('function officeClockOptions',start));
  const ctx=vm.createContext({role:'営業',data:{today:'2026-12-08',projects:[{id:'visible',site:'閲覧できる現場'}]},
    document:{getElementById(){},addEventListener(){}},escape:String,URLSearchParams});
  vm.runInContext(source+`return (mode,calendar)=>{
    calendarMode=mode;range=data.today;loadedWindow=calendarWindow().join();return officeCalendar(calendar);
  };})();`,ctx);
  const calendar={calendarId:'office@example.test',canEdit:false,entries:[],
    caseEntries:['visible','hidden'].map(projectId=>({projectId,start:'2026-12-08T09:00:00+09:00',end:'2026-12-08T12:00:00+09:00',title:'非表示の件名'})),
    intakePlan:{started:true,deadlines:[{id:'visible',day:'2026-12-08'}]},busy:[{start:'2026-12-08T14:00:00+09:00',end:'2026-12-08T15:00:00+09:00'}]};
  ctx.calendar=calendar;
  for (const mode of ['day','week','month']){
    ctx.mode=mode;
    const view=vm.runInContext('quoteWorkspace(mode,calendar)',ctx);
    if(mode==='month'){
      assert.equal((view.match(/class="quote-calendar-chip"/g)||[]).length,1);
      assert.match(view,/<summary>閲覧できる現場<small class="quote-chip-due">提出 12\/8<\/small><\/summary>.*09:00 ～ 12:00.*提出期限.*2026-12-08/);
    }else assert.match(view,/09:00 閲覧できる現場<small class="quote-chip-due">提出 12\/8<\/small>/);
    assert.match(view,/<summary>閲覧できる現場<small class="quote-chip-due">提出 12\/8<\/small><\/summary>.*<strong>提出期限<\/strong>/);
    assert.match(view,/quote-calendar-scroll.*quote-calendar-legend.*薄緑.*灰色.*(詳細|作業時間と提出期限)/);
    assert.match(view,/quote-calendar-occupied/);
    assert.doesNotMatch(view,/<iframe|非表示の件名|data-quote-slot|draggable="true"|data-q="office-(?:edit|new)"/);
  }
});
test('同じ現場名でも案件IDで自分の予定を表示し、版、受付番号、役割に応じた操作を保つ',()=>{
  const sandbox = {document:{addEventListener(){}},escape:s=>String(s).replaceAll('<','&lt;'),
    data:{user:{alias:'A'}},role:'CAD',token:'試験',previewSelection:null,selected:'',caseVisualState:()=>({title:'作図中'})};
  for(const fn of ['caseActivityBadge','receiptDate','caseActivityHint','customerMistakeHistory','customerGuidanceHint','caseDates','quoteOrderDetectionPanel','caseVisualProgress'])
    sandbox[fn]=()=>'';
  vm.createContext(sandbox); vm.runInContext(part,sandbox);
  const base={source:'見積',outcome:'見積',customer:'受注先',site:'同じ現場',cad:'A'};
  const cases=[{...base,id:'1',quoteVersion:2,receiptNumber:'0012'},
    {...base,id:'2',receiptNumber:'0013'},{...base,id:'3',outcome:'受注'}];
  const cal={canEdit:true,caseEntries:[{id:'event-a',projectId:'1',title:'確認',start:'2027-02-01T09:00:00+09:00',end:'2027-02-01T10:00:00+09:00'}]};
  const view=sandbox.legacyQuotePage(cases,cal);
  assert.match(view,/class="quote-tag-bar".*class="quote-card-legend".*id="quote-property-results"/);
  assert.equal((view.match(/class="quote-property"/g)||[]).length,2);
  assert.match(view,/受付番号<\/dt><dd>0012/);
  assert.match(view,/プラン番号<\/dt><dd>2/);
  assert.match(view,/プラン番号<\/dt><dd>1/);
  assert.match(view,/data-q-id="1"[^>]*>予定を変更/);
  assert.match(view,/data-q-id="2">予定を登録/);
  sandbox.data.quoteBoard={canPrioritize:true,priorities:{'1':{level:'高',rev:2}},rows:[{...base,id:'peer',sharedSummary:true,cad:'別'}]};
  sandbox.pastOrder=()=>false;sandbox.showPast=false;
  const shared=sandbox.legacyQuotePage(cases,{...cal,canEdit:false});
  assert.match(shared,/data-quote-priority="1" data-rev="2"/);
  assert.match(shared,/value="高" selected/);
  assert.match(shared,/data-quote-priority="peer"/);
  assert.doesNotMatch(shared,/data-quote-floor/);
  sandbox.data.quoteBoard.floorEdits={'1':'1F',peer:''};
  sandbox.data.quoteBoard.singleStoryIds=['1'];
  const controls=sandbox.legacyQuotePage(cases,cal);
  assert.match(controls,/data-quote-floor="1">平屋を解除/);
  assert.match(controls,/data-quote-floor="peer">平屋にする/);
  assert.doesNotMatch(controls,/data-quote-floor="2"/);
  for(const flag of ['adminPreview','readOnlyReview']){
    sandbox.data[flag]=true;
    assert.equal(sandbox.canSetQuoteFloor(sandbox.data.quoteBoard,'1'),false);
    delete sandbox.data[flag];
  }
  sandbox.previewSelection={alias:'other'};
  assert.equal(sandbox.canSetQuoteFloor(sandbox.data.quoteBoard,'1'),false);
  sandbox.previewSelection=null;
  assert.doesNotMatch(shared,/data-q="office-case"|data-case="peer"/);
  sandbox.data.quoteBoard.trash={'1':{deleted:true,rev:1,canChange:true,site:'削除した棟',number:'0012'},'2':{deleted:false,rev:0,canChange:true}};
  const trash=sandbox.legacyQuotePage(cases,cal);
  assert.match(trash,/data-quote-restore="1"/);
  assert.match(trash,/data-quote-remove="2"/);
  assert.doesNotMatch(trash,/data-case="1"|data-quote-remove="peer"/);
  sandbox.data.quoteBoard.trash['1'].canChange=false;
  assert.doesNotMatch(sandbox.legacyQuotePage(cases,cal),/data-quote-restore|削除した棟/);
  delete sandbox.data.quoteBoard;
  assert.doesNotMatch(sandbox.legacyQuotePage(cases,null),/data-q="office-case"/);
  vm.runInContext("quoteListFilter.search='0013'",sandbox);
  assert.equal(sandbox.renderQuoteListRows(cases,cal).count,1);
  vm.runInContext("quoteListFilter.search='';quoteListFilter.orders=true",sandbox);
  const withOrders=sandbox.renderQuoteListRows(cases,cal);
  assert.equal(withOrders.count,3);
  assert.doesNotMatch(withOrders.html,/data-q-id="3"/);
});

test('水金のCAD一覧に全CAD担当を併記し、検索・件数・操作範囲を保つ',()=>{
  const quote=(id,cad)=>({id,cad,source:'見積',outcome:'見積',site:id});
  const own=quote('水金の現場','水'), peer=quote('北川の現場','北川');
  const projects=[own,peer,quote('別の担当','北'),{...peer,id:'取消',cancelled:true},
    {...peer,id:'過去の受注',outcome:'受注',past:true}];
  const user={alias:'水',cadLeader:true,quoteTeamControl:true};
  const fields={'quote-property-results':{},'quote-property-count':{}};
  let onInput;
  const ctx={role:'CAD',data:{user,projects},token:'test',previewSelection:null,selected:'',
    showPast:false,pastOrder:p=>p.past,sortProjectsForDisplay:ps=>ps,visible:()=>[own],
    escape:String,document:{addEventListener:(_,fn)=>onInput=fn},$:id=>fields[id],
    caseVisualState:()=>({title:'受付済'})};
  for(const fn of ['caseActivityBadge','receiptDate','caseActivityHint','customerMistakeHistory','customerGuidanceHint','caseDates','quoteOrderDetectionPanel','caseVisualProgress'])
    ctx[fn]=()=>'';
  vm.createContext(ctx); vm.runInContext(part,ctx);
  const page=ctx.legacyQuotePage([own],{canEdit:true,caseEntries:[]});
  assert.equal((page.match(/class="quote-property"/g)||[]).length,3);
  assert.match(page,/北川さん担当/);
  assert.match(page,/別の担当/);
  assert.doesNotMatch(page,/閲覧用|取消|過去の受注/);
  assert.match(page,/data-q-id="水金の現場"/);
  assert.equal(ctx.quoteBoardProjects([own,peer]).length,3);
  onInput({target:{dataset:{quoteListFilter:'search'},value:'北川の現場'}});
  assert.equal(fields['quote-property-count'].textContent,'1件');
  const card=fields['quote-property-results'].innerHTML;
  assert.match(card,/北川の現場/);
  assert.doesNotMatch(card,/水金の現場|自分の作業予定/);
  assert.match(card,/data-q-id="北川の現場"/);
  assert.match(card,/data-case="北川の現場"/);
  ctx.showPast=true;
  assert.ok(ctx.quoteBoardProjects([own]).some(p=>p.past));
  for(const [alias,leader,role] of [['水',false,'CAD'],['別',true,'CAD'],['水',true,'営業']]){
    Object.assign(user,{alias,cadLeader:leader});ctx.role=role;
    assert.deepEqual(ctx.quoteBoardProjects([own]),[own]);
  }
});

test('予定取得の通信失敗でも取得済みの物件を残し、再取得後に予定操作を有効にする',async()=>{
  let getWorkspace;
  const tasks=[];
  const data={today:'2026-12-05',projects:[{id:'fixture'}]};
  const ctx=vm.createContext({data,token:'fixture',role:'CAD',selected:'',tab:'quotes',previewSelection:null,
    $:()=>({querySelector:()=>({})}),document:{getElementById:()=>({}),addEventListener(){}},setInterval(){},
    URLSearchParams,escape:String,queueMicrotask:f=>tasks.push(f),rpc:()=>getWorkspace(),pwaNotebookRead:()=>getWorkspace(),
    visible:()=>data.projects,legacyQuotePage:(ps,calendar)=>ps[0].id+(calendar && !calendar.pending?'予定操作可':'予定操作待ち')});
  const start=html.indexOf('const quoteWorkspace =');
  vm.runInContext(html.slice(start,html.indexOf('</script>',start)),ctx);
  const view=()=>vm.runInContext('quoteWorkspace.view()',ctx);
  assert.match(view(),/fixture予定操作待ち/);
  getWorkspace=async()=>{throw Error('通信できませんでした。接続を確認してください。')};
  await tasks.shift()();
  assert.match(view(),/fixture予定操作待ち/);
  assert.match(view(),/予定を読み直す/);
  getWorkspace=async()=>({enabled:false,tabCalendar:{calendarId:'fixture',caseEntries:[],entries:[],busy:[]}});
  await vm.runInContext('quoteWorkspace.refresh()',ctx);
  assert.match(view(),/fixture予定操作可/);
});

test('本日受付の有効な見積だけを先頭に表示し、絞り込みと手動の並べ替えを尊重する',()=>{
  const today='2026-12-10';
  const base={source:'見積',outcome:'見積',customer:'架空',cad:'甲',receivedDate:today};
  const rows=[{...base,id:'old',site:'既存',receivedDate:'2026-12-09',quoteDeadline:today},
    {...base,id:'fresh',site:'新規',quoteDeadline:'2026-12-15',cad:''},
    {...base,id:'hidden',site:'削除済み'},{...base,id:'done',site:'受注済み',outcome:'受注'}];
  const ctx=vm.createContext({data:{today,user:{alias:'甲'},quoteBoard:{trash:{hidden:{deleted:true}}}},
    role:'CAD',rows,document:{addEventListener(){}},escape:String,caseActivityBadge:()=>'',caseVisualState:()=>({title:'受付'})});
  vm.runInContext(part,ctx);
  const result=()=>ctx.renderQuoteListRows(rows,null);
  const first=result();
  assert.equal(first.count,2);
  assert.match(first.html,/NEW<\/span>本日受付 1件/);
  assert.ok(first.html.indexOf('新規')<first.html.indexOf('既存'));
  assert.doesNotMatch(first.html,/削除済み/);
  vm.runInContext("quoteListFilter.sort='deadline';quoteListFilter.orders=true",ctx);
  const sorted=result();
  assert.ok(sorted.html.indexOf('既存')<sorted.html.indexOf('新規'));
  assert.match(sorted.html,/本日受付 1件/);
  vm.runInContext("quoteListFilter.cad='甲'",ctx);
  assert.doesNotMatch(result().html,/NEW/);
  vm.runInContext("quoteListFilter.cad='';data.today='2026-12-11'",ctx);
  assert.doesNotMatch(result().html,/NEW/);
});

test('見積の担当2条件と検索を併用し、期限・優先度・受付日で並べ替える',()=>{
  const base={source:'見積',outcome:'見積',customer:'対象',cad:'北',sales:'佐'};
  const quote=(id,deadline,date,extra={})=>({...base,id,quoteDeadline:deadline,receivedDate:date,...extra});
  const rows=[quote('a','2026-12-01','2026-12-03',{submitted:true}),
    quote('b','2026-12-03','2026-12-01'),quote('c','',''),quote('d','2026-12-02','2026-12-02'),
    quote('e','2026-12-04','2026-12-04',{outcome:'受注'}),quote('f','','',{cad:'水'}),quote('g','','',{sales:'三'})];
  const ctx=vm.createContext({data:{quoteBoard:{priorities:{a:{level:"高"},e:{level:"中"},d:{level:"高"},c:{level:"低"}}}},document:{addEventListener(){}},escape:String,rows,caseVisualState:p=>({key:p.submitted?'submitted':'drawing'})});
  vm.runInContext(part,ctx);
  vm.runInContext("Object.assign(quoteListFilter,{cad:'北',sales:'佐',orders:true,search:'対象'})",ctx);
  function ordered(sort){
    const ids=vm.runInContext("quoteListFilter.sort='"+sort+"';filteredQuoteCards(rows).map(p=>p.id)",ctx);
    return Array.from(ids).join('');
  }
  assert.equal(ordered('deadline'),'adbec');
  assert.equal(ordered('priority'),'adecb');
  assert.equal(ordered('newest'),'eadbc');
  assert.equal(ordered('oldest'),'bdaec');
  assert.deepEqual(rows.map(p=>p.id),['a','b','c','d','e','f','g']);
  assert.match(ctx.quoteOwnerSelect(rows,'cad','CAD担当',[{alias:'北',name:'北浦'}]),/value="北" selected>北浦/);
  ctx.data.quoteBoard.cadFilterPeople=[{alias:'北',name:'試験担当者'}];
  assert.match(ctx.quoteOwnerSelect(rows,'cad','CAD担当',[]),/value="北" selected>試験担当者/);
  assert.equal(ordered('deadline'),'adbec');
  vm.runInContext("quoteListFilter.sales='不在'",ctx);
  assert.equal(ordered('deadline'),'');
});

test('見積追加は水金の通常CAD画面で営業を選べ、他のCADには表示しない',()=>{
  const env={crypto:require('node:crypto'),role:'CAD',token:'確認用',data:{user:{name:'水金',alias:'水',quoteTeamControl:true},quoteEntrySalesPeople:[{name:'営業A',alias:'A'}],today:'2026-12-05'},
    escape:String,document:{addEventListener(){}},quoteBoardProjects:()=>[],visible:()=>[]};
  vm.createContext(env);
  const start=html.indexOf('let salesQuoteDraft'),end=html.indexOf("document.addEventListener('click'",start);
  vm.runInContext(html.slice(start,end),env);
  assert.match(env.salesQuoteEntryPanel(),/備考（任意）<textarea name="note"/);
  vm.runInContext("salesQuoteEntryOpen=true;salesQuoteDraft={receivedDate:data.today}",env);
  const form=env.salesQuoteEntryPanel();
  assert.match(form,/name="salesAlias" required/);
  assert.match(form,/見積専用スプレッドシート/);
  assert.doesNotMatch(form,/name="(?:amount|cad)"/);
  env.data.user.name='北川';assert.equal(env.salesQuoteEntryPanel(),'');
  env.data.user.name='水金';env.data.adminPreview={};assert.equal(env.salesQuoteEntryPanel(),'');
});

test('営業の画面確認は担当別に受付を試せて、通常の登録と下書きが混ざらない',()=>{
  const handlers={};
  const env=vm.createContext({role:'営業',token:'test',crypto:require('node:crypto'),escape:String,
    canSales:()=>true,document:{addEventListener(k,fn){handlers[k]=fn;}},
    data:{user:{alias:'営',name:'架空営業'},today:'2026-12-08'}});
  const start=html.indexOf('let salesQuoteDraft'),end=html.indexOf('</script>',start);
  vm.runInContext(html.slice(start,end),env);
  for(const name of ['担当甲','担当乙','担当丙']){
    env.data.adminPreview={role:'営業',name,alias:name};
    const form=env.salesQuoteEntryPanel();
    assert.ok(form.includes('担当営業：<strong>'+name));
    assert.match(form,/data-entry-preview/);
    assert.match(form,/type="submit" disabled/);
    assert.doesNotMatch(form,/前の入力/);
    vm.runInContext("salesQuoteDraft.site='前の入力'",env);
    handlers.submit({target:{id:'sales-quote-entry-form',hasAttribute:()=>true},preventDefault(){},stopImmediatePropagation(){}});
    assert.equal(env.canCreateQuoteEntry(),false);
  }
  delete env.data.adminPreview;
  assert.equal(env.canCreateQuoteEntry(),true);
  assert.doesNotMatch(env.salesQuoteEntryPanel(),/受付時のタグ|data-quote-draft-tag/);
  assert.doesNotMatch(env.salesQuoteEntryPanel(),/前の入力|data-entry-preview|type="submit" disabled/);
});

test('本人の未確認受付だけを先頭表示し、件数・検索・更新印と区別する',()=>{
  const today='2026-12-16', base={source:'見積',outcome:'見積',customer:'架空',cad:'甲',receivedDate:today};
  const rows=[{...base,id:'seen',site:'本日確認済',quoteDeadline:today},
    {...base,id:'new',site:'前日分',receivedDate:'2026-12-15',quoteDeadline:'2026-12-18'}];
  const ctx=vm.createContext({data:{today,user:{alias:'甲'},quoteBoard:{unreadReceiptIds:['new']}},
    role:'CAD',rows,document:{addEventListener(){}},escape:String,caseActivityBadge:()=>'変更あり',caseVisualState:()=>({title:'受付'})});
  vm.runInContext(part,ctx);
  const view=()=>ctx.renderQuoteListRows(rows,null).html;
  assert.match(ctx.quoteCardLegend(),/自分がまだ確認していない受付/);
  assert.match(view(),/自分の未確認 1件.*2026-12-15受付.*data-quote-read="new".*前日分.*本日確認済/);
  assert.doesNotMatch(view(),/data-quote-read="seen"/);
  vm.runInContext("quoteListFilter.search='本日'",ctx);
  assert.doesNotMatch(view(),/NEW/);
  vm.runInContext("quoteListFilter.search=''",ctx);
  ctx.data.adminPreview=true;
  assert.doesNotMatch(view(),/data-quote-read/);
  ctx.data.adminPreview=false;
  ctx.data.quoteBoard.unreadReceiptIds=[];
  assert.doesNotMatch(view(),/NEW/);
  assert.match(view(),/変更あり/);
});
test('受付確認は成功時だけ対象のNEWを外し、失敗と利用者切替では新しい一覧を変更しない',async()=>{
  const clicks=[], refresh=[];
  const ctx=vm.createContext({data:{quoteBoard:{unreadReceiptIds:['a','b']}},busy:false,token:'session',
    document:{querySelectorAll:()=>[],addEventListener(type,fn){if(type==='click')clicks.push(fn)}},task:fn=>fn(),message:()=>{}});
  vm.runInContext(part,ctx);
  ctx.quoteTagRefresh=()=>refresh.push(true);
  const click=clicks.find(fn=>String(fn).includes('[data-quote-read]'));
  const removed=[];
  ctx.document.querySelectorAll=()=>['a','a','b'].map(workId=>({
    closest:()=>({dataset:{workId}}),remove:()=>removed.push(workId)
  }));
  const button={dataset:{quoteRead:'a'}},event={target:{closest:selector=>selector.includes('#quote-office-calendar')?button:null}};
  ctx.rpc=async()=>({read:true,id:'b'});
  await assert.rejects(click(event),/保存できません/);
  assert.equal(button.disabled,false);
  assert.deepEqual(removed,[]);
  assert.deepEqual(ctx.data.quoteBoard.unreadReceiptIds,['a','b']);
  ctx.rpc=async(...args)=>{assert.deepEqual(args,['markQuoteReceiptRead','session','a']);return {id:'a',read:true}};
  await click(event);
  assert.deepEqual(removed,['a','a']);
  assert.deepEqual([...ctx.data.quoteBoard.unreadReceiptIds],['b']);
  ctx.data.quoteBoard={unreadReceiptIds:['a']};
  ctx.rpc=async()=>{ctx.token='other';ctx.data.quoteBoard={unreadReceiptIds:['a']};return {id:'a',read:true}};
  await click(event);
  assert.deepEqual(ctx.data.quoteBoard.unreadReceiptIds,['a']);
  assert.equal(refresh.length,1);
});
test('確認内容は本人の古い一覧にも反映し、別人・別ログインには引き継がない',async()=>{
  const clicks=[],board=()=>({unreadReceiptIds:['a','b']});
  const ctx=vm.createContext({data:{user:{alias:'甲'},quoteBoard:board()},busy:false,token:'s',
    document:{querySelectorAll:()=>[],addEventListener(type,fn){if(type==='click')clicks.push(fn)}},task:fn=>fn(),message:()=>{}});
  vm.runInContext(part,ctx);
  ctx.quoteTagRefresh=()=>{};
  const click=clicks.find(fn=>String(fn).includes('[data-quote-read]'));
  const rows=[{id:'a'},{id:'b'}],notice=()=>ctx.quoteListNotice(rows);
  const event={target:{closest:()=>({dataset:{quoteRead:'a'}})}};
  let saves=0;
  ctx.rpc=async()=>{saves++;ctx.data.quoteBoard=board();return {id:'a',read:true}};
  await click(event);
  assert.match(notice(),/未確認 1件/);
  ctx.data.quoteBoard=board();
  assert.match(notice(),/未確認 1件/);
  await click(event);
  assert.equal(saves,1);
  ctx.data.user.alias='乙';
  assert.match(notice(),/未確認 2件/);
  ctx.data.user.alias='甲';
  ctx.token='new';
  assert.match(notice(),/未確認 2件/);
});
test('見積一覧の凡例はカードと同じ3段階を使い、本日受付と未確認の更新を区別する',()=>{
  const ctx=vm.createContext({data:{},escape:String,document:{addEventListener(){}}});
  vm.runInContext(part,ctx);
  const legend=ctx.quoteCardLegend();
  assert.deepEqual([...legend.matchAll(/data-stage="([^"]+)"/g)].map(m=>m[1]),['進行中','積算待ち','見積もり完了']);
  assert.match(legend,/NEW.*本日受付.*変更あり.*自分がまだ確認していない更新/);
  assert.doesNotMatch(legend,/button|data-quote-filter-tag|data-case=/);
});
test('営業は既存タグで絞り込み、編集モードを引き継いでも付け替え操作を表示しない',()=>{
  const board={canPrioritize:true,canTag:false,tags:{}};
  const ctx=vm.createContext({role:'営業',data:{quoteBoard:board},escape:String,document:{addEventListener(){}}});
  vm.runInContext(part,ctx);
  vm.runInContext("quoteTagMode='apply'",ctx);
  assert.match(ctx.quoteTagBar(),/data-quote-filter-tag="積算待ち"/);
  assert.doesNotMatch(ctx.quoteTagBar(),/タグを付ける|data-quote-brush|data-quote-custom-add/);
  board.canTag=true;assert.equal(ctx.quoteCanTag(),false);
  ctx.role='CAD';assert.equal(ctx.quoteCanTag(),true);
});
test('進捗・任意タグは物件IDに結び付き、同時にCAD・営業で絞れる',()=>{
  const ctx=vm.createContext({document:{addEventListener(){}},escape:String,
    data:{today:'2026-12-08',user:{},quoteBoard:{tags:{a:{stage:'積算待ち',labels:['図面待ち'],rev:1}}}}});
  vm.runInContext(part,ctx);
  const a={id:'a',source:'見積',outcome:'見積',site:'同じ現場',sales:'営',quoteDeadline:'2026-12-10',quoteVersion:2};
  const b={...a,id:'b',cad:'別',submitted:true};
  assert.deepEqual(Array.from(ctx.quoteCardTags(a)),['積算待ち','図面待ち','CAD未定','再見積','期限間近']);
  vm.runInContext("quoteListFilter.tag='図面待ち';quoteListFilter.sales='営'",ctx);
  assert.deepEqual(Array.from(ctx.filteredQuoteCards([a,b]),v=>v.id),['a']);
  vm.runInContext("quoteListFilter.tag='見積もり完了'",ctx);
  assert.deepEqual(Array.from(ctx.filteredQuoteCards([a,b]),v=>v.id),['b']);
});

test('営業の新規受付は端末の履歴が空でも一文字から受注先を選べる',()=>{
  const c=vm.createContext({role:'営業',data:{quoteCustomerNames:['架空工務店','架空ホーム','別会社']},escape:String});
  const start=html.indexOf('function quoteCustomerCompareKey(');
  vm.runInContext(html.slice(start,html.indexOf('function similarQuoteCustomers(',start)),c);
  const options=c.quoteEntrySuggestions('架');
  assert.match(options,/data-sales-quote-customer-choice="架空ホーム"/);
  assert.match(options,/架空工務店/);
  assert.doesNotMatch(options,/別会社/);
  assert.equal(c.quoteEntrySuggestions(''),'');
});

test('ホームに接続先のヒントがなくても一覧取得中に予定取得を開始し、二重起動しない',()=>{
  const tasks=[];
  const c=vm.createContext({role:'営業',token:'session',data:{today:'2026-12-09'},previewSelection:null,
    document:{getElementById(){},addEventListener(){}},setInterval(){},queueMicrotask:fn=>tasks.push(fn),escape:String});
  const start=html.indexOf('const quoteWorkspace =');
  vm.runInContext(html.slice(start,html.indexOf('</script>',start)),c);
  const pending=vm.runInContext("quoteWorkspace.pendingDashboard('一覧取得中')",c);
  assert.ok(pending.indexOf('一覧取得中')<pending.indexOf('北川さんのカレンダー'));
  assert.doesNotMatch(pending,/<iframe|<form/);
  vm.runInContext('quoteWorkspace.view()',c);
  assert.equal(tasks.length,1);
});
test('同じ社員・期間のカレンダー先読みとタブの取得を1通信にまとめる',async()=>{
  const book={authorized:()=>({session:'t',scope:'営業甲',role:'営業'}),record(){},remember(){}};
  let calls=0,release;
  const c=vm.createContext({role:'営業',previewSelection:null,pwaListRefresh:null,window:{aiboViewNotebookState:book},
    rpc:()=>{calls++;return new Promise(resolve=>{release=resolve;});}});
  const start=html.indexOf('const pwaQuoteLookupPending=');
  vm.runInContext(html.slice(start,html.indexOf('const pwaRestoredDraftForms',start)),c);
  const read=()=>c.pwaNotebookRead('getQuoteWorkspace','t','2026-12-09','2026-12-16');
  const readers=[read(),read()];
  assert.equal(calls,1);
  release('予定');assert.deepEqual(await Promise.all(readers),['予定','予定']);
  const next=read();assert.equal(calls,2);release('最新');assert.equal(await next,'最新');
});
