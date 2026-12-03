const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync('app/index.html','utf8');
function setup(){const data={user:{alias:'甲',name:'架空営業'},salesRegistrationReminders:[{id:'O-one'}],projects:[]},ui=vm.createContext({data,role:'営業',escape:v=>String(v??'').replaceAll('<','&lt;'),notificationReadState:()=>({pending:new Map()})});for(const name of ['confirmedErection','salesRegistrationReminderHome','notificationItem']){const s=html.indexOf('function '+name+'(');vm.runInContext(html.slice(s,html.indexOf('\nfunction ',s+1)),ui);}vm.runInContext(html.match(/^const notificationReadLabel=.*;$/m)[0],ui);return ui;}
const p={id:'O-one',source:'データ',outcome:'受注',customer:'架空工務店',site:'確認用住宅',sales:'甲',erection:'2026-12-02',erectionDone:true};
test('依頼された本人の案件だけをホーム上部で案内し、売上済の反映で消す',()=>{
 const ui=setup();const output=ui.salesRegistrationReminderHome([p,{...p,id:'O-unrequested'},{...p,id:'O-other',sales:'乙'}]);
 assert.match(output,/売上登録をお願いします <span class="pill">1件/);assert.match(output,/2026-12-02/);assert.match(output,/data-case="O-one"/);
 assert.doesNotMatch(output,/data-case="O-other"|data-case="O-unrequested"/);
 assert.equal(ui.salesRegistrationReminderHome([{...p,salesRecorded:true}]),'');
 ui.data.salesRegistrationReminders=[];assert.equal(ui.salesRegistrationReminderHome([p]),'');
 for(const role of ['CAD','管理者']){ui.role=role;assert.equal(ui.salesRegistrationReminderHome([p]),'');}
 ui.role='営業';ui.data.adminPreview=true;assert.equal(ui.salesRegistrationReminderHome([p]),'');
});
test('通知から対象の売上登録へ進め、確認済みでも案件への導線を保つ',()=>{
 const ui=setup();ui.data.projects=[p];
 const n={id:'sales-registration:O-one:甲',caseId:'O-one',subject:'売上登録をお願いします',body:'架空工務店／確認用住宅\n上棟日：2026-12-02',at:'2026-12-03',mailStatus:'アプリ内通知'};
 for(const unread of [true,false]){const card=ui.notificationItem({...n,unread});assert.match(card,/data-case="O-one"/);assert.match(card,/案件を開いて売上登録する/);}
});
