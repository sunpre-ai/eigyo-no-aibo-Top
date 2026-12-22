const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const html = require('node:fs').readFileSync('app/index.html','utf8');
const source = html.slice(html.indexOf('function receiptActions()'), html.indexOf('function paint(html)',html.indexOf('function receiptActions()')));
const base = 'https://docs.google.com/spreadsheets/d/test_book-1/';
const links = {alias:'a',manage:base+'edit?gid=42#gid=42',print:base+'export?format=pdf&gid=42&portrait=true'};
const render = (values=links,extra={},previewSelection=null) => vm.runInNewContext(source+'receiptActions()',{
  data:{user:{alias:'a'},quoteBoard:{receiptLinks:values},...extra},previewSelection,esc:s=>s.replaceAll('&','&amp;')
});
test('専用の受付票は本人だけにアプリ内ボタンを出し、代理表示や閲覧用には出さない',()=>{
  const app={inApp:true,alias:'a'};
  assert.match(render(app),/data-receipts="print".*data-receipts="manage"/);
  assert.doesNotMatch(render(app),/href|https:/);
  for(const extra of [{user:{alias:'b'}},{adminPreview:{}},{readOnlyReview:true}]) assert.equal(render(app,extra),'');
  assert.equal(render(app,{},{}),'');
});
test('本人用のアプリ内印刷を残して同じ管理台帳の見積を開く。リンク不整合時は印刷だけ残す',()=>{
  const app={...links,inApp:true};
  const out=render(app);
  assert.match(out,/data-receipts="print".*data-receipts="manage".*管理台帳を開く/);
  assert.ok(out.includes('href="'+base+'edit?gid=783715277#gid=783715277" target="_blank" rel="noopener noreferrer"'));
  assert.doesNotMatch(render(app,{adminPreview:true}),/href/);
  assert.doesNotMatch(render(app,{user:{alias:'b'}}),/href/);
  for(const bad of [{manage:'javascript:alert(1)'},{print:links.print.replace('test_book','other')}]){
    const html=render({...app,...bad});
    assert.doesNotMatch(html,/href/);
    assert.match(html,/受付票を管理/);
  }
});
test('印刷は専用のA4縦で表示項目だけを使い、受付順と文字の安全性を維持する',()=>{
  const src=require('node:fs').readFileSync('app/quote-receipts.js','utf8');
  const ctx=vm.createContext({});
  vm.runInContext(src,ctx);
  const rows=Array.from({length:12},(_,i)=>({number:'番号'+i,site:'<試験>',received:'本日',customer:'架空',deadline:'1/8',other:'非表示'}));
  const page=ctx.quoteReceiptDocument(rows,s=>s.replaceAll('<','&lt;'));
  assert.match(page,/@page\{size:A4 portrait/);
  assert.match(page,/margin:22\.5pt 0 15pt 0/);
  assert.match(page,/::before\{border-right:\.75pt dotted #aaa/);
  assert.match(page,/::after\{left:0;border-top:\.75pt dotted #aaa/);
  assert.match(page,/:nth-last-child\(-n\+2\).*border-bottom:\.75pt dotted #aaa/);
  assert.doesNotMatch(page,/border-left:|class="long"|class="medium"/);
  assert.throws(()=>ctx.quoteReceiptDocument([...rows,rows[0]],String),/12件/);
  assert.match(page,/\.head\{min-height:19pt\}/);
  assert.match(page,/\.site\{min-height:16pt;/);
  assert.match(page,/\.client\{min-height:15pt;/);
  assert.match(page,/width:483\.75pt/);
  assert.match(page,/grid-auto-rows:132\.5pt/);
  assert.match(page,/font:bold 12pt[^;]*Yu Gothic/);
  assert.match(page,/b\{font-size:18pt/);
  assert.doesNotMatch(page,/class="empty"/);
  assert.equal((page.match(/<article>/g)||[]).length,12);
  assert.match(page,/番号0.*&lt;試験>.*番号11/);
  assert.doesNotMatch(page,/非表示|<試験>|<button/);
});
test('伏図のみは確定した票の現場名の横に黒枠で併記し、長い現場名の全文を残す',()=>{
  const ctx=vm.createContext({});
  vm.runInContext(require('node:fs').readFileSync('app/quote-receipts.js','utf8'),ctx);
  const site='架空の長い現場名'.repeat(4);
  const page=ctx.quoteReceiptDocument([true,'true',false,undefined].map(drawingOnly=>({
    number:'架空',received:'本日',site,customer:'試験',deadline:'1/8',drawingOnly,singleStory:true,requoteCount:9998
  })),String);
  assert.equal(page.split('>伏図のみ<').length,2);
  assert.match(page,/平屋<\/span><span class="requote">再見積9998<\/span><span class="drawing-only">伏図のみ<\/span><\/div>/);
  assert.match(page,/\.drawing-only\{color:#000/);
  assert.ok(page.includes('<footer><strong>'+site+'</strong>'));
});
test('受付票の現場名の右に、平屋が確定した物件だけ枠付きの印を出す',()=>{
  const ctx=vm.createContext({});
  vm.runInContext(require('node:fs').readFileSync('app/quote-receipts.js','utf8'),ctx);
  const rows=[true,undefined,false,'true'].map(singleStory=>({
    number:'架空',received:'受付',customer:'試験',site:'同名邸',deadline:'1/8',singleStory
  }));
  const page=ctx.quoteReceiptDocument(rows,String);
  assert.match(page,/<strong>同名邸<\/strong><span class="flat">平屋<\/span>/);
  assert.equal(page.match(/class="flat"/g).length,1);
  assert.match(page,/\.flat\{[^}]*border:[^}]*solid/);
  assert.doesNotMatch(ctx.quoteReceiptDocument(rows.slice(1),String),/平屋/);
});
test('受付票の平屋は赤、再見積は黒の枠付きで併記し、回数のない受付や不正値は出さない',()=>{
  const ctx=vm.createContext({});
  vm.runInContext(require('node:fs').readFileSync('app/quote-receipts.js','utf8'),ctx);
  const rows=[1,2,10,9998,0,undefined,-1,1.5,'2','<b>'].map((requoteCount,i)=>({
    number:'架空',received:'受付',customer:'試験',site:'同名邸',deadline:'1/8',singleStory:i===0,requoteCount
  }));
  const page=ctx.quoteReceiptDocument(rows,String);
  assert.match(page,/\.flat\{[^}]*color:#f00/);
  assert.match(page,/\.requote\{[^}]*color:#000/);
  assert.match(page,/<span class="flat">平屋<\/span><span class="requote">再見積1<\/span>/);
  assert.deepEqual([...page.matchAll(/class="requote">([^<]+)/g)].map(m=>m[1]),['再見積1','再見積2','再見積10','再見積9998']);
});
test('印刷待ちが空でも印刷済みの一覧を読み、選んだ受付票だけを保存なしで再印刷する',async()=>{
  const src=require('node:fs').readFileSync('app/quote-receipts.js','utf8');
  const inputs=[{},{}],all={},submit={},show={},back={},status={},heading={},frame={},calls=[];
  const body={
    insertAdjacentHTML(_,html){this.innerHTML+=html;},
    querySelector(q){return {'button':show,'[data-all]':all,'.primary':submit,'[role=status]':status,'iframe':frame}[q];},
    querySelectorAll(q){return q==='input'?inputs:[back,submit];}
  };
  const dialog={open:true,showModal(){},setAttribute(){},querySelector(q){return {'.receipt-content':body,'button':{},'h2':heading}[q];}};
  const document={querySelector(){},createElement:()=>dialog,body:{append(){}}};
  const ctx=vm.createContext({window:{addEventListener(){}},document});
  vm.runInContext(src,ctx);
  const rows=['一棟目','二棟目'].map(site=>({number:'架空',site,customer:'架空',received:'本日',deadline:'1/8'}));
  rows[1].requoteCount=2;
  const rpc=async(method,session,options)=>{
    calls.push(method);
    return options?.printed ? {printed:true,total:2,offset:0,rows} : {rows:[],revision:'r'};
  };
  ctx.openQuoteReceipts('manage',()=>true,String,rpc,'test');
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(body.innerHTML,/印刷済みを表示/);
  await show.onclick();
  assert.equal(submit.disabled,true);
  inputs[1].checked=true;
  inputs[1].onchange();
  submit.onclick();
  assert.match(frame.srcdoc,/二棟目/);
  assert.match(frame.srcdoc,/再見積2/);
  assert.equal((frame.srcdoc.match(/class="empty"/g)||[]).length,11);
  assert.equal((frame.srcdoc.match(/<article>/g)||[]).length,1);
  assert.doesNotMatch(frame.srcdoc,/一棟目/);
  assert.doesNotMatch(body.innerHTML,/印刷済みにする/);
  let printed=0;
  frame.contentWindow={print(){printed++;}};
  submit.onclick();
  assert.equal(printed,1);
  back.onclick();
  assert.deepEqual(inputs.map(i=>i.checked),[false,true]);
  assert.deepEqual(calls,['getQuoteReceiptPage','getQuoteReceiptPage']);
});
test('本人の見積見出しから印刷と管理を別タブに開く',()=>{
  const out=render();
  assert.match(out,/受付票を印刷/);
  assert.match(out,/受付票を管理/);
  assert.equal((out.match(/target="_blank" rel="noopener noreferrer"/g)||[]).length,2);
  assert.ok(out.includes(links.print.replaceAll('&','&amp;')) && out.includes(links.manage));
});
test('旧版、他人、画面確認、異なる台帳、危険なリンクでは両方を隠す',()=>{
  for(const extra of [{quoteBoard:{}},{user:{alias:'b'}},{adminPreview:{}},{readOnlyReview:true}])
    assert.equal(render(links,extra),'');
  assert.equal(render(links,{},{alias:'a'}),'');
  for(const invalid of [{manage:'javascript:alert(1)'},{print:'https://example.test/'},{print:links.print.replace('42','43')},{manage:links.manage.replace('test_book','another')}])
    assert.equal(render({...links,...invalid}),'');
});

test('再印刷で1件だけでも空き票を残し、長い名称と平屋の印を別々に扱う',()=>{
  const ctx=vm.createContext({});
  vm.runInContext(require('node:fs').readFileSync('app/quote-receipts.js','utf8'),ctx);
  const row={number:'試験',received:'受付',site:'試'.repeat(20),customer:'架空',deadline:'1/8',singleStory:true};
  const page=ctx.quoteReceiptDocument([row],String);
  assert.equal(page.match(/class="empty"/g).length,11);
  assert.match(page,/class="site" style="--name-size:9pt;--name-spacing:0pt"/);
  assert.match(page,/class="client" style="--name-size:12pt;--name-spacing:0pt"/);
  assert.equal(page.match(/class="flat"/g).length,1);
  assert.match(page,/試{20}/);
});

test('非常に長い現場名と受注先名も折り目の下に全文を残し、期限は上半分に保つ',()=>{
  const ctx=vm.createContext({});
  vm.runInContext(require('node:fs').readFileSync('app/quote-receipts.js','utf8'),ctx);
  const row={number:'架空',received:'本日',site:'試'.repeat(150),customer:'社'.repeat(150),deadline:'1/8'};
  const page=ctx.quoteReceiptDocument([row],String);
  assert.match(page,/試+…<\/strong>.*社+…<\/span><time>1\/8<\/time>.*<footer><strong>試{150}<\/strong><span>社{150}<\/span><\/footer>/);
  assert.match(page,/footer\{position:absolute;top:50%/);
});
