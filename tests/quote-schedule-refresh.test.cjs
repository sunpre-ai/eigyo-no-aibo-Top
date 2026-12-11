const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const html = require('node:fs').readFileSync('app/index.html', 'utf8');
test('カレンダーの更新では入力・絞り込み欄に触れず、予定の表示と編集ボタンを更新する',()=>{
  const cell={dataset:{quoteSchedule:'q'}}, warning={}, inserted=[];
  const button={dataset:{case:'q'},parentElement:{querySelectorAll:()=>inserted.map(()=>({remove(){inserted.pop()}}))},
    insertAdjacentHTML:(_,s)=>inserted.push(s)};
  const list={querySelectorAll:s=>s.includes('data-quote-schedule')?[cell]:[button],
    querySelector:s=>{assert.equal(s,'[data-quote-schedule-warning]');return warning}};
  const c=vm.createContext({data:{projects:[{id:'q',outcome:'見積'}]},escape:String,
    isTeamQuoteForLeader:()=>false,quoteCardDateTime:String});
  vm.runInContext(html.slice(html.indexOf('function quoteAppointments('),html.indexOf('function quotePropertyCards(')),c);
  const paint=cal=>c.updateQuoteCardSchedules(list,cal);
  paint({pending:true});
  assert.equal(cell.textContent,'読み込み中');
  const cal={canEdit:true,caseEntries:[{projectId:'q',id:'a',start:'9',end:'12'}]};
  paint(cal);
  assert.equal(cell.textContent,'9 ～ 12');
  assert.equal(cell.dataset.quoteEventRange,'a');
  assert.match(inserted[0],/予定を変更/);
  paint({...cal,canEdit:false});
  assert.equal(inserted.length,0);
  paint({...cal,caseError:true,caseEntries:null});
  assert.equal(cell.textContent,'取得できませんでした');
  assert.match(warning.innerHTML,/読み直す/);
  assert.equal(cell.dataset.quoteEventRange,undefined);
  paint({canEdit:true,caseEntries:[]});
  assert.match(inserted[0],/予定を登録/);
  assert.equal(warning.innerHTML,'');
});
