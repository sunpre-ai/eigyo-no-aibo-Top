const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('app/operations.js','utf8');
const start=source.indexOf('function restoreDashboard(');
const restore=vm.runInNewContext('('+source.slice(start,source.indexOf('  let session;',start)).trim()+')',{errorFor:Error});
const prior={revision:'old',json:JSON.stringify({projects:[{id:1},{id:2},{id:3}],retired:true,today:12})};
test('変更・追加・削除と順番を反映し、前の行と金額を持ち越さない',()=>{
  const response={patch:{same:['today'],changed:{flag:false},lists:{projects:[2,[{id:1,site:'変更'}],[{id:4}]]}},base:'old'};
  assert.deepEqual(JSON.parse(JSON.stringify(restore(response,prior))),{flag:false,today:12,projects:[{id:3},{id:1,site:'変更'},{id:4}]});
  const copy=restore({patch:{unchanged:true},base:'old'},prior);
  copy.projects[0].id=0;
  assert.equal(restore({patch:{unchanged:true},base:'old'},prior).projects[0].id,1);
});
test('照合元の不一致・範囲外の参照は適用しない',()=>{
  assert.throws(()=>restore({patch:{unchanged:true},base:'other'},prior));
  assert.throws(()=>restore({patch:{same:[],changed:{},lists:{projects:[3]}},base:'old'},prior));
  assert.deepEqual(JSON.parse(JSON.stringify(restore({dashboardRevision:'new',refreshTiming:{},projects:[]},null))),{projects:[]});
});
