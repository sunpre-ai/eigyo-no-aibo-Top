const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync('app/index.html', 'utf8');
const source = html.slice(html.indexOf('    function overlaps(calendar'), html.indexOf("    document.addEventListener('drop'", html.indexOf('    function overlaps(calendar')));
const times = { start: '2026-12-09T10:00', end: '2026-12-09T11:00' };

test('月表示は日本時間の日曜から前週を折りたたみ、展開状態と予定を保持する', () => {
  const day = ms => new Date(ms + 9 * 3600000).toISOString().slice(0, 10);
  let now = Date.parse('2026-12-12T23:59:59+09:00');
  class Clock extends Date { static now() { return now; } }
  const c = vm.createContext({ Date: Clock, localDate: day, esc: String, weekdays: '日月火水木金土'.split(''),
    calendarMode: 'month', document: { addEventListener() {} }, localTime: () => '09:00',
    addDays: (d,n) => day(Date.parse(d+'T00:00:00+09:00')+n*86400000) });
  vm.runInContext(html.slice(html.indexOf('    const expandedPastWeeks'), html.indexOf('    function officeReaderGrid')), c);
  const render = () => c.officeGrid([], '2026-12-01', '2027-01-01', [], false, [{allDay:true,day:'2026-12-07',title:'【提出期限】架空棟'}]);
  assert.doesNotMatch(render(), /data-quote-past-week="2026-12-06"/);
  now += 1000;
  assert.match(render(), /data-quote-past-week="2026-12-06"><summary>12\/06 ～ 12\/12 の予定[\s\S]*?架空棟[\s\S]*?<\/details>/);
  vm.runInContext("expandedPastWeeks.add('2026-12-06')", c);
  assert.match(render(), /data-quote-past-week="2026-12-06" open/);
  assert.doesNotMatch(render(), /data-quote-past-week="2026-12-13"/);
});

const chipSource = html.slice(html.indexOf('    function officeChipBody('), html.indexOf('    function officeGrid('));
test('カレンダーの進捗は見積物件に限定し、同名や受付番号違いでは誤って付けない',()=>{
  const p={id:'p',source:'見積',outcome:'見積',customer:'試験',site:'南棟',quoteDeadline:'2026-12-16',receiptNumber:'9001'};
  const data={projects:[p],quoteBoard:{tags:{}}};
  const c=vm.createContext({data});
  vm.runInContext(chipSource,c);
  const due={title:'【提出期限】試験 ／ 南棟（9001）',day:p.quoteDeadline,allDay:true};
  const work={title:'試験／南棟',start:'2026-12-14T09:00:00+09:00'};
  const id=event=>c.officeMonthCases([],[event],[],{},'2026-12-01','2027-01-01').workIds.get(event);
  assert.equal(id(due),'p');
  assert.equal(id(work),'p');
  assert.equal(id({...due,title:due.title.replace('9001','9002')}),undefined);
  assert.equal(id({...work,title:'会議'}),undefined);
  const manual={...work,title:'【見積作業】試験 ／ 南棟（9001）'};
  const oneDay=e=>c.officeMonthCases([],[e],[],{},'2026-12-14','2026-12-15');
  assert.equal(oneDay(manual).labels.get(manual),'2026-12-16');
  assert.equal(oneDay(manual).workIds.has(manual),false);
  data.quoteBoard.remarks={p:'差し替えあり'};
  assert.equal(oneDay(manual).remarkIds.get(manual),'p');
  assert.equal(oneDay(manual).workIds.has(manual),false);
  data.quoteBoard.trash={p:{deleted:true}};
  assert.equal(oneDay(manual).remarkIds.has(manual),false);
  data.quoteBoard.trash={};
  const wrong={...manual,title:manual.title.replace('9001','9002')};
  assert.equal(oneDay(wrong).labels.get(wrong),'');
  assert.equal(oneDay(wrong).remarkIds.has(wrong),false);
  data.projects.push({...p,id:'p2',receiptNumber:'9002'});
  assert.equal(oneDay(manual).labels.get(manual),'');
  assert.equal(oneDay(manual).remarkIds.has(manual),false);
  assert.equal(id(work),undefined);
  assert.equal(id({...work,projectId:'p'}),'p');
  data.quoteBoard.trash={p:{deleted:true}};
  assert.equal(id({...work,projectId:'p'}),undefined);
});
const chipHelpers = {
  esc: s => s.replaceAll('<', '&lt;'), localTime: d => d.slice(11,16),
  localDate: d => new Date(new Date(d).getTime() + 9*3600000).toISOString().slice(0,10),
  button: (action,label) => '<button data-q="' + action + '">' + label + '</button>',
};
test('受付の備考は該当物件だけに印を出し、本文と伏図のみの自動行を区別する',()=>{
  const remarks={p:'【伏図のみ】\r\n差し替え図を確認'};
  const ctx=vm.createContext({...chipHelpers,data:{quoteBoard:{remarks}},quoteWorkLabel:()=>'',quoteWorkControls:()=>''});
  vm.runInContext(chipSource,ctx);
  const render=(id,allDay=false)=>ctx.officeChipBody({
    title:allDay?'【提出期限】試験 ／ 南棟（9001）':'【見積作業】試験 ／ 南棟（9001）',
    allDay,start:'2026-12-21T09:00:00+09:00',end:'2026-12-21T12:00:00+09:00'
  },false,'',undefined,id,{flat:new Set(['p']),unread:new Set(['p'])});
  for(const view of [render('p'),render('p',true)]){
    assert.match(view,/<summary>.*平屋.*伏図のみ.*備考あり.*NEW.*<\/summary>/);
    assert.doesNotMatch(view,/差し替え図を確認/);
  }
  assert.doesNotMatch(render('other')+render(undefined),/備考あり/);
  const fallback=ctx.officeChip({id:'manual',title:'【見積作業】試験 ／ 南棟（9001）',start:'2026-12-21T09:00:00+09:00',end:'2026-12-21T12:00:00+09:00'},
    true,undefined,undefined,undefined,undefined,undefined,'2026-12-23','p');
  assert.match(fallback,/data-remark-id="p".*備考あり/);
  assert.doesNotMatch(fallback,/data-work-id|data-work-mode|data-quote-read=|差し替え図/);
  for(const note of ['','　\n','【伏図のみ】','【伏図のみ】\n  ']){
    remarks.p=note;
    assert.doesNotMatch(render('p'),/備考あり/);
  }
  remarks.p='【伏図のみ】ではありません';
  assert.match(render('p'),/備考あり/);
  assert.doesNotMatch(render('p'),/quote-drawing-mark/);
});

test('期限に削除ボタンを出さず、作業予定だけを担当者が削除できる',()=>{
  const board={canSetWorkMode:true,workModes:{}};
  const ctx=vm.createContext({...chipHelpers,data:{quoteBoard:board},quoteWorkLabel:()=>'',quoteWorkControls:()=>''});
  vm.runInContext(chipSource,ctx);
  const render=(title,allDay=false)=>ctx.officeChipBody({title,allDay,start:'2026-12-21T09:00:00+09:00',end:'2026-12-21T12:00:00+09:00'},false,'',undefined,'p',{flat:new Set()});
  const name='【見積作業】試験 ／ 南棟（9001）';
  assert.match(render(name),/作業予定を削除/);
  assert.doesNotMatch(render('【提出期限】試験 ／ 南棟（9001）',true),/作業予定を削除/);
  board.canSetWorkMode=false;
  assert.doesNotMatch(render(name),/作業予定を削除/);
  board.workModes.p={rough:true};
  assert.doesNotMatch(render('【提出期限】試験 ／ 南棟（9001）',true),/概算/);
});

test('同じ色の予定を開くと、提出期限と見積作業を区別でき、一般予定の件名も安全に読める', () => {
  const c = vm.createContext({...chipHelpers});
  vm.runInContext(chipSource,c);
  const allDay = {allDay:true,start:'2026-12-14T00:00:00+09:00',end:'2026-12-15T00:00:00+09:00'};
  const [east, west, other] = ['【提出期限】架空工務店 ／ 東棟（9001・提出済み）', '【提出期限】架空建設 ／ 西棟（在来）（9002）', '<研修>']
    .map(title => c.officeChip({...allDay,title}));
  const work = c.officeChip({id:'test',title:'【見積作業】架空建設 ／ 西棟（在来）',
    start:'2026-12-14T23:00:00+09:00',end:'2026-12-15T01:00:00+09:00'},true);
  for (const card of [east,west,other,work]) assert.match(card,/^<details class="quote-calendar-chip" .*?><summary>/);
  assert.match(east, /<summary>東棟<small>提出済み<\/small><small class="quote-chip-customer">架空工務店<\/small><small class="quote-chip-due">提出 12\/14<\/small><\/summary>.*提出期限.*架空工務店 ／ 東棟（9001・提出済み）/);
  assert.match(west, /<summary>西棟（在来）<small class="quote-chip-customer">架空建設<\/small><small class="quote-chip-due">提出 12\/14<\/small><\/summary>.*<strong>提出期限<\/strong>2026-12-14<br>架空建設 ／ 西棟（在来）（9002）/);
  assert.match(other, /data-quote-readonly-event.*&lt;研修>.*終日予定/);
  assert.doesNotMatch(east+west+other, /2026-12-15|<研修>|draggable|office-edit/);
  assert.match(work, /draggable="true".*23:00 西棟（在来）<small class="quote-chip-customer">架空建設<\/small><\/summary>.*見積作業.*2026-12-14 23:00 ～ 2026-12-15 01:00.*office-edit/);
});

test('月は作業日の物件名に同日・別日の期限を集約し、同名の他社・期限だけ・月またぎを区別する', () => {
  const p = {id:'p',customer:'㈱架空',site:'東棟',quoteDeadline:'2027-01-04',receiptNumber:'9001'};
  const ctx = vm.createContext({...chipHelpers,data:{projects:[p]}});
  vm.runInContext(chipSource,ctx);
  const work = {title:'【見積作業】(株)架空 ／ 東棟',start:'2026-12-14T09:00:00+09:00',end:'2026-12-14T12:00:00+09:00'};
  const own = {...work,id:'a',projectId:'p'};
  const due = {title:'【提出期限】㈱架空 ／ 東棟（9001・提出済み）',allDay:true,day:'2026-12-16'};
  const other = {...due,title:'【提出期限】別会社 ／ 東棟'};
  const group = (entries,shared,caseEntries=[]) => ctx.officeMonthCases(entries,shared,[],{caseEntries},'2026-12-01','2027-01-01');
  for(const day of ['2026-12-14','2026-12-16']){
    const event = {...due,day};
    for(const entry of [own,work]){
      const cards = entry.id ? group([entry],[event,other]) : group([],[entry,event,other]);
      assert.ok(cards.hidden.has(event) && !cards.hidden.has(other));
      const html = ctx.officeChip(entry,!!entry.id,undefined,cards.labels.get(entry));
      assert.match(html,/<summary>東棟<small>提出済み<\/small><small class="quote-chip-customer">\(株\)架空<\/small><small class="quote-chip-due">提出 12\/1[46]<\/small><\/summary>.*09:00 ～ 12:00.*提出期限/);
      assert.ok(html.includes(day+'（9001・提出済み）'));
      assert.equal(html.includes('office-edit'),!!entry.id);
    }
  }
  assert.equal(group([own],[]).labels.get(own),'2027-01-04');
  assert.equal(group([],[due]).hidden.size,0);
  const previous = [{projectId:'p',start:'2026-11-30T09:00:00+09:00'}];
  assert.equal(group([],[due],previous).hidden.size,0);
  assert.equal(group([own],[{...due,title:due.title.replace('9001','9002')}]).hidden.size,0);
  assert.equal(group([],[work,{...work},due]).hidden.size,0);
  p.quoteDeadline = '2026-12-16';
  assert.ok(group([],[due],previous).hidden.has(due));
  const old = {...p,id:'other',quoteDeadline:'2026-11-30'};
  ctx.data.projects.push(old);
  assert.ok(group([],[work,due]).hidden.has(due));
  assert.ok(group([own],[due]).hidden.has(due));
  old.quoteDeadline = p.quoteDeadline;
  assert.equal(group([],[work,due]).hidden.size,0);
  old.quoteDeadline = '2026-12-06';
  assert.ok(group([],[work,due],[own]).hidden.has(due));
  assert.ok(group([own],[due]).hidden.has(due));
});

test('手入力の工務店／現場名は、特定できた作業日だけに提出期限をまとめる',()=>{
  const project={id:'q',customer:'架空ﾎｰﾑ㈱',site:'試験 太郎邸',quoteDeadline:'2026-12-16'};
  const ctx=vm.createContext({...chipHelpers,data:{projects:[project]}});
  vm.runInContext(chipSource,ctx);
  const work={title:'架空ホーム(株)／試験太郎邸',start:'2026-12-15T09:00:00+09:00',end:'2026-12-15T12:00:00+09:00'};
  const due={title:'【提出期限】架空ﾎｰﾑ㈱／試験 太郎邸',day:'2026-12-16',allDay:true};
  const group=(...shared)=>ctx.officeMonthCases([],shared,[],{},'2026-12-01','2027-01-01');
  for(const title of [work.title,'架空ﾎｰﾑ㈱ / 試験　太郎邸']){
    const item={...work,title};
    const cards=group(due,item);
    assert.ok(cards.hidden.has(due));
    const html=ctx.officeChip(item,false,undefined,cards.labels.get(item));
    assert.match(html,/<summary>試験.*太郎邸<small class="quote-chip-customer">架空.*見積作業.*09:00 ～ 12:00.*提出期限.*2026-12-16/);
    assert.doesNotMatch(html,/09:00 .*太郎邸<small|office-edit/);
    assert.match(ctx.officeChip(item),/<summary>09:00 架空/);
  }
  assert.equal(group(work).labels.size,0);
  assert.equal(group(due,{...work,title:'別会社／試験太郎邸'}).hidden.size,0);
  assert.equal(group(due,{...work,title:'試験太郎邸'}).hidden.size,0);
  assert.equal(group(due,work,{...work}).hidden.size,0);
  ctx.data.projects.push({...project,id:'other',site:'試験太郎邸'});
  assert.equal(group(due,work).hidden.size,0);
});

function fixture(rpc) {
  const entry = { id: 'event', etag: 'v1', title: '試験', projectId: 'case',
    start: '2026-12-05T09:00:00+09:00', end: '2026-12-05T10:00:00+09:00' };
  const calendar = { entries: [entry], caseEntries: [{ ...entry }], busy: [] };
  const calls = [], errors = [], opened = [], reads = [];
  const context = vm.createContext({ performance, model: { tabCalendar: calendar }, key: () => 'editor',
    tab: 'quotes', token: 'fixture', busy: false, movingId: '', redraw() {}, message() {},
    refresh: async () => { reads.push(true); }, showAppError: err => errors.push(err.message),
    officeForm: (...args) => opened.push(args), dialog: { querySelector: () => ({}) },
    rpc: async (method, token, input) => { calls.push({ method, input }); return rpc(input); } });
  Object.assign(context,chipHelpers);
  vm.runInContext(chipSource+source, context);
  return { entry, calendar, calls, errors, opened, reads, context };
}

test('ドラッグで一覧と物件カードを即時更新し、元の予定ID・更新版で一度だけ保存する', async () => {
  let finish;
  const f = fixture(input => new Promise(resolve => { finish = () => resolve({ ...input, etag: 'v2' }); }));
  const pending = f.context.moveEvent(f.entry, times);
  assert.equal(f.entry.start, times.start + ':00+09:00');
  assert.equal(f.calendar.caseEntries[0].start, f.entry.start);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].method, 'saveQuoteTabEvent');
  assert.equal(f.calls[0].input.id, 'event');
  assert.equal(f.calls[0].input.etag, 'v1');
  assert.equal(f.calls[0].input.allowOverlap, false);
  assert.equal(f.calls[0].input.measureMove, true);
  assert.equal(f.opened.length, 0);
  finish();
  await pending;
  assert.equal(f.calendar.entries.length, 1);
  assert.equal(f.entry.etag, 'v2');
  assert.equal(f.reads.length, 0);
});

test('保存確定時は予定枠・予定一覧・物件の時刻だけを書き換える', () => {
  const f = fixture(() => {});
  const chip = {}, cell = { append(node) { node.parentElement = this; } };
  const label = {}, range = {}, start = {}, status = { hidden: false };
  const nodes = {
    '.quote-calendar-chip[data-q-id="event"]':chip, '[data-quote-slot="slot"]':cell,
    '[data-quote-event-label="event"]':label, '[data-quote-event-range="event"]':range,
    '[data-quote-event-start="event"]':start, '[data-quote-move-status]':status,
  };
  Object.assign(f.context, {
    selected:'', calendarEditing:true, loading:false, error:'', loadedWindow:'from,to',
    calendarWindow:()=>['from','to'], officeSlot:()=> 'slot', CSS:{escape:String},
    localTime:d=>d.slice(11,16), quoteCardDateTime:d=>d.slice(0,16),
    officeEventLabel:e=>e.title, $:()=>({querySelector:selector=>nodes[selector]}),
  });
  assert.equal(f.context.paintSavedOfficeEvent(f.calendar,f.entry),true);
  assert.equal(chip.parentElement,cell);
  assert.match(chip.innerHTML, /<summary>09:00 試験<\/summary>.*見積作業.*09:00 ～ 10:00.*office-edit/);
  assert.equal(label.textContent,'試験');
  assert.equal(range.textContent,'2026-12-05T09:00 ～ 2026-12-05T10:00');
  assert.equal(start.textContent,'2026-12-05T09:00');
  assert.equal(status.hidden,true);
  chip.dataset = {monthDeadline:'2026-12-07'};
  assert.equal(f.context.paintSavedOfficeEvent(f.calendar,f.entry),true);
  assert.match(chip.innerHTML, /<summary>試験<small class="quote-chip-due">提出 12\/7<\/small><\/summary>.*09:00 ～ 10:00.*提出期限.*2026-12-07.*office-edit/);
  chip.dataset.remarkId='p';
  f.context.data={quoteBoard:{remarks:{p:'担当に連絡'}}};
  assert.equal(f.context.paintSavedOfficeEvent(f.calendar,f.entry),true);
  assert.match(chip.innerHTML,/提出 12\/7.*備考あり/);
  assert.doesNotMatch(chip.innerHTML,/担当に連絡|data-work-mode/);
  f.context.model.enabled=true;
  assert.equal(f.context.paintSavedOfficeEvent(f.calendar,f.entry),false);
});

test('重複は移動前に確認し、失敗時は元の日時を表示する', async () => {
  const f = fixture(() => { throw Error('通信エラー'); });
  const original = f.entry.start;
  f.calendar.busy.push({ start: times.start + ':00+09:00', end: times.end + ':00+09:00' });
  await f.context.moveEvent(f.entry, times);
  assert.equal(f.calls.length, 0);
  assert.equal(f.opened.length, 1);
  assert.equal(f.entry.start, original);
  f.calendar.busy = [];
  await f.context.moveEvent(f.entry, times);
  assert.equal(f.entry.start, original);
  assert.equal(f.calendar.caseEntries[0].start, original);
  assert.deepEqual(f.errors, ['通信エラー']);
  assert.equal(f.reads.length, 1);
  assert.equal(f.context.busy, false);
});

test('移動先のクリックでは選択時と同じ予定・版のときだけ保存し、取消と閲覧時は移動しない', () => {
  const start=html.indexOf('    function cancelPick()');
  const entry={id:'work',etag:'v2',start:'2026-12-09T09:00'};
  const panel={hidden:false,dataset:{eventId:'work',etag:'v1'}};
  const handlers={},notices=[],moves=[];
  const cell={dataset:{quoteSlot:times.start},closest:()=>({querySelector:()=>panel})};
  const click=()=>handlers.click({target:{closest:s=>s==='[data-quote-slot]'?cell:null}});
  const c=vm.createContext({document:{addEventListener:(name,fn)=>{handlers[name]=fn;},querySelector:()=>panel},
    canDrag:()=>true,model:{tabCalendar:{entries:[entry]}},message:s=>notices.push(s),
    timesAt:()=>times,datetime:s=>s,calendarRevision:0,performance,CSS:{escape:String},moveEvent:e=>moves.push(e.id)});
  vm.runInContext(html.slice(start,html.indexOf('    function start()',start)),c);
  click();
  assert.match(notices[0],/予定が変わりました/);
  assert.deepEqual(moves,[]);
  panel.hidden=false;panel.dataset.etag='v2';handlers.keydown({key:'Escape'});
  assert.equal(panel.hidden,true);
  panel.hidden=false;c.canDrag=()=>false;click();
  assert.deepEqual(moves,[]);
  c.canDrag=()=>true;click();
  assert.equal(panel.hidden,true);
  assert.deepEqual(moves,['work']);
});

function newOfficeForm() {
  const f={title:{value:'架空の予定'},overlap:{checked:false}};
  for(const name of ['start','end']){
    f[name+'Day']={value:'2026-12-31'};
    f[name+'Hour']={value:name==='start'?'09':'10'};
    f[name+'Minute']={value:'00'};
  }
  const warning={};
  let change;
  const editor={elements:f,addEventListener:(event,fn)=>{if(event==='change')change=fn;},querySelector:()=>warning};
  const calendar={entries:[{id:'ab01',start:'2026-12-31T09:00:00+09:00',end:'2026-12-31T12:00:00+09:00'}],
    busy:[{start:'2026-12-31T14:00:00+09:00',end:'2026-12-31T15:00:00+09:00'}]};
  const c=vm.createContext({model:{tabCalendar:calendar},loadedWindow:'a,b',calendarWindow:()=>['a','b'],
    datetime:ms=>new Date(ms+9*3600000).toISOString().slice(0,16)});
  vm.runInContext(html.slice(html.indexOf('    function officeNewTimes('),html.indexOf('    function officeForm('))+
    source.slice(0,source.indexOf('    function applyMove(')),c);
  c.officeNewEditor(editor);
  return {f,warning,c,check:()=>c.officeNewWarning(editor,true),set:(name,value)=>{f[name].value=value;change({target:{name}});}};
}
test('新規予定の重なりを表示し、開始時刻の変更で確認を外して終了を翌年まで繰り上げる',()=>{
  const {f,warning,set,check}=newOfficeForm();
  assert.match(warning.textContent,/重なり/);
  f.overlap.checked=true;assert.equal(check(),'');
  set('startHour','14');assert.equal(f.overlap.checked,false);assert.match(check(),/重なり/);
  set('startHour','12');assert.equal(check(),'');
  set('startHour','23');set('startMinute','45');
  assert.equal(f.endDay.value,'2027-01-01');assert.equal(f.endHour.value,'00');assert.equal(f.endMinute.value,'45');
  assert.equal(check(),'');
});
test('手入力の終了は維持し、時刻の逆転と24時間超過を防ぐ。古い期間の予定は重複判定しない',()=>{
  const {f,c,set,check}=newOfficeForm();
  c.loadedWindow='old';assert.equal(check(),'');
  set('endHour','11');set('startHour','12');
  assert.equal(f.endHour.value,'11');assert.match(check(),/終了日時/);
  set('endDay','2027-01-01');set('endHour','12');assert.equal(check(),'');
  set('endMinute','01');assert.match(check(),/24時間/);
  f.title.value=' ';assert.match(check(),/予定名/);
});

test('開始・終了時刻は分単位で選択し、登録済みの予定名を保存前に編集できる', () => {
  const start = html.indexOf('    function officeClockOptions(');
  const editor = {dataset:{},elements:{title:{}},querySelector:()=>null};
  let body = '';
  const context = vm.createContext({ model:{tabCalendar:{entries:[{id:'fixture'}]}},range:'2026-12-05', datetime:s=>s.slice(0,16), esc:String,
    crypto:require('node:crypto'), button:()=>'', form:(title,fields)=>fields, open:fields=>{body=fields;},
    dialog:{querySelector:()=>editor} });
  vm.runInContext(html.slice(start, html.indexOf('    let draggedEvent',start)),context);
  context.officeForm({id:'fixture',title:'既存予定',start:'2026-12-05T23:40',end:'2026-12-06T00:07',etag:'v1'});
  assert.match(body, /name="title"[^>]*value="既存予定"/);
  assert.doesNotMatch(body,/readonly/);
  assert.match(body,/name="startDay" value="2026-12-05"/);
  assert.match(body,/name="endDay" value="2026-12-06"/);
  for (const [name,count,value] of [['startHour',24,'23'],['startMinute',60,'40'],['endHour',24,'00'],['endMinute',60,'07']]) {
    const options=body.split('name="'+name+'">')[1].split('</select>')[0];
    assert.equal((options.match(/<option /g)||[]).length,count);
    assert.match(options,new RegExp('value="'+value+'" selected'));
  }
  assert.equal(editor.dataset.originalTitle,'既存予定');
  context.button=(action)=>'['+action+']';
  context.officeForm({id:'fixture',title:'自動作業',moveOnly:true,start:'2026-12-05T09:00',end:'2026-12-05T12:00',etag:'v2'});
  assert.equal(editor.elements.title.readOnly,true);
  assert.match(body,/\[office-pick\]/);
  assert.doesNotMatch(body,/\[office-delete\]/);
});

test('同じ日の見積は期限順、平屋と本人の未確認は進捗表示と共存する', () => {
  const day='2026-12-16';
  const projects=['遅い','早い','当日'].map((site,i)=>({
    id:'id'+i,source:'見積',outcome:'見積',customer:'架空社',site,
    quoteDeadline:['2027-01-08','2026-12-17',day][i]
  }));
  const c=vm.createContext({
    data:{projects,quoteBoard:{tags:{},singleStoryIds:['id1'],unreadReceiptIds:['id1']}},
    quoteUnreadReceipts:()=>new Set(['id1']), quoteWorkLabel:()=> '積算完了',quoteWorkControls:()=>'',
    localDate:t=>new Date(t).toISOString().slice(0,10),localTime:t=>t.slice(11,16),esc:String,
    calendarMode:'month',document:{addEventListener(){}},weekdays:['日','月','火','水','木','金','土'],
    addDays:(d,n)=>new Date(Date.parse(d)+86400000*n).toISOString().slice(0,10)
  });
  vm.runInContext(html.slice(html.indexOf('    function officeSlot('),html.indexOf('    function officeReaderGrid')),c);
  const entries=projects.slice(0,2).map((p,i)=>({title:'【見積作業】架空社 ／ '+p.site,projectId:p.id,
    start:day+'T'+(i?'13':'09')+':00:00Z',end:day+'T15:00:00Z'}));
  const due={day,projectId:'id2',title:'【提出期限】架空社 ／ 当日',allDay:true};
  const render=()=>c.officeGrid(entries,day,'2026-12-17',[],false,[due],[],{});
  const month=render();
  assert.deepEqual([...month.matchAll(/data-work-id="(.*?)"/g)].map(m=>m[1]),['id2','id1','id0']);
  assert.match(month,/data-work-id="id1" data-work-state="積算完了"[^>]*><summary>早い.*?平屋.*?NEW.*?data-quote-read="id1"/);
  assert.equal((month.match(/data-quote-read="/g)||[]).length,1);
  for(const mode of ['month','week','day']){
    c.calendarMode=mode;
    const summaries=[...render().matchAll(/<summary>(.*?)<\/summary>/g)].map(m=>m[1]);
    for(const [name,date] of [['当日','12/16'],['早い','12/17'],['遅い','1/8']]){
      assert.ok(summaries.some(s=>s.includes(name)&&s.includes('提出 '+date)),mode+name);
    }
  }
  assert.doesNotMatch(c.officeChip(entries[0],false,undefined,'',null,null,'9999-12-31'),/提出 /);
  c.calendarMode='week';
  assert.match(render(),/09:00 遅い.*13:00 早い/);
  c.quoteUnreadReceipts=()=>null;
  assert.doesNotMatch(render(),/data-receipt-mark|>NEW</);
});
