const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
function api() { const context={};vm.runInNewContext(fs.readFileSync('app/release-notes.js','utf8'),context);return context.aiboReleaseNotes; }
const note=(id,requires=[])=>({id,date:'2026-12-08',title:'変更のお知らせ',changes:['操作が変わりました。'],action:'',requires});
test('両方の公開が必要な記事は、実行中の版がそろうまで掲載しない',()=>{
 const a=api(),local=[note('top/first'),note('top/needs-server',['gas/server'])];
 assert.equal(a.available(local,[]).length,1);
 assert.equal(a.available(local,[note('gas/server')]).length,3);
 assert.equal(a.available(local,[note('gas/server',['top/future'])]).length,1);
});
test('記事本文は文字列として描画し、対象や開発メタデータを表示しない',()=>{
 const html=api().article({...note('top/safe'),title:'<img onerror=alert(1)>',changes:['<script>実行しない</script>'],action:'手順',target:'管理者',files:['private']});
 assert.doesNotMatch(html,/<img|<script>|管理者|private/);
 assert.match(html,/&lt;img/);assert.match(html,/使い方・必要な操作/);
});
test('記載漏れ・既存記事の使い回し・対象欄・開発用語を検査で拒否する',async()=>{
 const a=await import('../scripts/release-notes.mjs');
 const valid={...note('top/example'),files:['app/example.js']};
 a.validateNote(valid,'top');
 assert.throws(()=>a.validateNote({...valid,target:'全員'},'top'));
 assert.throws(()=>a.validateNote({...valid,title:'APIを改善しました'},'top'));
 assert.throws(()=>a.validateNote({...valid,skipReason:'内部変更'},'top'));
 assert.throws(()=>a.verifyCoverage(['app/example.js'],[],'app/release-notes-data.js'));
 a.verifyCoverage(['app/example.js'],[valid],'app/release-notes-data.js');
 assert.throws(()=>a.verifyCoverage(['app/another.js'],[valid],'app/release-notes-data.js'));
  assert.throws(()=>a.verifyCoverage(['release-notes/entries/old.json'],[],'app/release-notes-data.js'));
});
test('案内の先読みは初期表示後に行い、ログアウト後に予約した通信を開始しない',async()=>{
 const callbacks=[],a=api();let calls=0;
 const view=a.mount({entries:[],badge:{},storage:null,active:()=>false,show(){},schedule:fn=>callbacks.push(fn),fetch:async()=>{calls++;return {schemaVersion:1,entries:[]};}});
 view.sync('one');view.sync('one');assert.equal(calls,0);assert.equal(callbacks.length,1);
 view.clear();callbacks[0]();assert.equal(calls,0);
 view.sync('two');callbacks[1]();await new Promise(resolve=>setImmediate(resolve));assert.equal(calls,1);
});
test('取得待ち・失敗中でも画面の記事を描画し、古いログインの応答は破棄する',async()=>{
 const a=api(),badge={},shown=[],resolvers=[];let stored='',active=true;
 const view=a.mount({entries:[note('top/first')],badge,storage:{getItem:()=>stored,setItem:(_,v)=>stored=v},active:()=>active,show:html=>shown.push(html),fetch:()=>new Promise(resolve=>resolvers.push(resolve))});
 view.sync('one');assert.equal(badge.hidden,false);
 view.open('one');assert.match(shown.at(-1),/変更のお知らせ/);assert.match(shown.at(-1),/確認しています/);assert.equal(badge.hidden,true);
 view.open('two');resolvers[0]({schemaVersion:1,entries:[note('gas/old')]});await new Promise(resolve=>setImmediate(resolve));
 assert.doesNotMatch(shown.at(-1),/gas-old/);
 resolvers[1]({schemaVersion:1,entries:[note('gas/new')]});await new Promise(resolve=>setImmediate(resolve));
 assert.match(shown.at(-1),/gas-new/);
 active=false;view.clear();
});
test('通信失敗は再試行でき、業務データの保存や通知処理を実行しない',async()=>{
 const a=api(),shown=[];let fail=true;
 const view=a.mount({entries:[note('top/first')],badge:{},storage:null,active:()=>true,show:html=>shown.push(html),fetch:async()=>{if(fail)throw Error('通信断');return {schemaVersion:1,entries:[]};}});
 view.open('one');await new Promise(resolve=>setImmediate(resolve));assert.match(shown.at(-1),/取得できません/);assert.match(shown.at(-1),/再試行/);
 fail=false;view.retry();view.open('one');await new Promise(resolve=>setImmediate(resolve));assert.doesNotMatch(shown.at(-1),/取得できません/);
 const html=fs.readFileSync('app/index.html','utf8');assert.match(html,/if\(tab==='updates'\).*?pwaAdjustNavigation\(\)/);
 assert.match(html,/data-tab="updates"/);assert.match(fs.readFileSync('app/service-worker.js','utf8'),/\.\/release-notes-data\.js/);
});
