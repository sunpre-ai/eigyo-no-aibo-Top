const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const vm=require('node:vm');
const html=fs.readFileSync('app/index.html','utf8');
function fixture(){const c=vm.createContext({escape:s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;')});for(const name of ['fileProgressSummary','progressText']){const start=html.indexOf('function '+name+'('),end=html.indexOf('\nfunction ',start+1);vm.runInContext(html.slice(start,end),c);}return c;}
test('木取提出と最終明細は別のチェックを表示し、担当者の追加入力を作らない',()=>{
 const c=fixture();const html=c.fileProgressSummary({source:'データ',timberSubmissionComplete:true,finalStatementSubmitted:false});assert.match(html,/木取提出：[\s\S]*?✓ 完了/);assert.match(html,/最終明細：[\s\S]*?未提出/);assert.doesNotMatch(html,/<input|<button|<form/);
});
test('列追加前・見積・旧仮木取の控えから新しい木取提出を推測しない',()=>{
 const c=fixture();assert.equal(c.fileProgressSummary({source:'データ',timberSubmitted:true}), '');assert.equal(c.fileProgressSummary({source:'データ',timberSubmissionComplete:null,finalStatementSubmitted:null}), '');assert.equal(c.fileProgressSummary({source:'見積',timberSubmissionComplete:true}), '');
});
test('準備材・金物の列番号を固定表示せず、従来の操作を残す',()=>{
 assert.doesNotMatch(html,/準備材指示済（T列）|金物発注済（U列）|データタブU列/);assert.match(html,/name="'\+key\+'/);assert.match(html,/data-file-progress/);
});
