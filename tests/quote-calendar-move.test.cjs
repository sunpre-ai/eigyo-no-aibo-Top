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
  const render = () => c.officeGrid([], '2026-12-01', '2027-01-01', [], false, [{day:'2026-12-07',site:'架空棟'}]);
  assert.doesNotMatch(render(), /data-quote-past-week="2026-12-06"/);
  now += 1000;
  assert.match(render(), /data-quote-past-week="2026-12-06"><summary>12\/06 ～ 12\/12 の予定[\s\S]*?架空棟[\s\S]*?<\/details>/);
  vm.runInContext("expandedPastWeeks.add('2026-12-06')", c);
  assert.match(render(), /data-quote-past-week="2026-12-06" open/);
  assert.doesNotMatch(render(), /data-quote-past-week="2026-12-13"/);
});

test('月の終日欄は物件を先に出し、提出状況・元の件名・一般予定を個別に読める', () => {
  const start = html.indexOf('    function monthAllDayEvent(');
  const context = vm.createContext({ esc: s => s.replaceAll('<', '&lt;') });
  vm.runInContext(html.slice(start, html.indexOf('    function officeGrid(', start)), context);
  const titles = ['【提出期限】架空工務店 ／ 東棟（9001・提出済み）', '【提出期限】架空建設 ／ 西棟（在来）（9002）', '<研修>'];
  const [east, west, other] = titles.map(title => context.monthAllDayEvent({ title }));
  assert.match(east, /<summary>東棟<span[^>]*>提出済み</);
  assert.match(west, /<summary>西棟（在来）<span[^>]*>提出期限</);
  assert.ok(east.includes(titles[0]) && west.includes(titles[1]));
  assert.match(other, /data-quote-readonly-event[^>]*>&lt;研修>/);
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
  vm.runInContext(source, context);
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
  assert.equal(chip.textContent,'09:00 試験');
  assert.equal(label.textContent,'試験');
  assert.equal(range.textContent,'2026-12-05T09:00 ～ 2026-12-05T10:00');
  assert.equal(start.textContent,'2026-12-05T09:00');
  assert.equal(status.hidden,true);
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
