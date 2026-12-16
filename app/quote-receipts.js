// 受付票専用の印刷文書。管理用の操作や一覧を印刷に含めない。
function quoteReceiptDocument(rows, esc) {
  // Excelの受付日欄と同じく、月日が2桁のときだけ文字を小さくする。
  const dateSize = value => {
    const n = String(value).trim().length;
    return n >= 11 ? 'long' : n === 10 ? 'medium' : '';
  };
  const blanks = '<section class="empty" aria-hidden="true"></section>'.repeat(Math.max(0,10 - rows.length));
  // 上半分は2行までを目安にする。長すぎる名称は折り目の下にも全文を印刷する。
  const label = (value, width) => {
    const chars = Array.from(String(value));
    const long = chars.length > 2 * Math.floor(width / 7);
    const name = long ? chars.slice(0, Math.floor(width / 9) - 1).join('') + '…' : value;
    const count = Array.from(String(name)).length || 1;
    const size = Math.min(12, Math.max(7, Math.floor(width * 4 / count) / 4));
    return {name:esc(name), size, full:long ? esc(value) : ''};
  };
  const tickets = rows.map(row => {
    const flat = row.singleStory === true;
    const site = label(row.site, flat ? 188 : 218);
    const client = label(row.customer, 158);
    const extra = site.full || client.full ? '<footer>' +
      (site.full ? '<strong>' + site.full + '</strong>' : '') +
      (client.full ? '<span>' + client.full + '</span>' : '') + '</footer>' : '';
    return '<article><div class="head"><b>' + esc(row.number) + '</b><small class="' + dateSize(row.received) + '">' +
      esc(row.received) + '</small></div><div class="site" style="--name-size:' + site.size + 'pt"><strong>' + site.name + '</strong>' +
      (flat ? '<span class="flat">平屋</span>' : '') +
      '</div><div class="client" style="--name-size:' + client.size + 'pt"><span>' + client.name +
      '</span><time>' + esc(row.deadline) + '</time></div>' + extra + '</article>';
  }).join('');
  return `<!doctype html><html lang="ja"><meta charset="utf-8"><title>見積受付票</title>
<style>
  @page{size:A4 portrait;margin:29mm 18mm 19mm}
  *{box-sizing:border-box}
  body{margin:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));font:bold 12pt/1.08 "Yu Gothic","游ゴシック",Meiryo,sans-serif;color:#000}
  article,.empty{min-width:0;padding-top:2pt}
  div{display:grid;grid-template-columns:minmax(0,1fr) 64pt;align-items:center}
  b{font-size:18pt}
  b,strong,span{min-width:0;overflow-wrap:anywhere}
  b,span,.site{padding-left:11.5pt}
  b{padding-left:12pt}
  small,time{text-align:center;font-size:11pt;color:#f00}
  small{color:#00b050}
  .medium{font-size:10pt}
  .long{font-size:9pt}
  span{color:#0070c0}
  .head{min-height:21pt}
  .client{min-height:16pt}
  .site strong,.client span{font-size:var(--name-size)}
  .site{min-height:17pt;display:flex;gap:.5em;padding-right:3pt}
  .flat{flex:none;border:1.25pt solid currentColor;padding:.05em .3em;color:#000;line-height:1.15;font-size:10.5pt;white-space:nowrap}
  footer{padding:4pt 5pt 0;font-size:6pt}
  footer strong,footer span{display:block;padding:0}
  @media screen{body{background:#edf3ef;gap:8px;padding:8px}article{background:white;min-height:132.5pt}.empty{display:none}}
  @media screen and (max-width:680px){body{grid-template-columns:1fr}}
  @media screen and (max-width:340px){b{font-size:15pt}b,span,.site{padding-left:4pt}}
  /* 1票の寸法は維持し、空き票を含めて右列の左辺と2段目以降の上辺だけで切り取り線を作る。 */
  @media print{
    body{position:relative;left:-.75pt;width:483.75pt;margin:0 auto;grid-auto-rows:132.5pt;print-color-adjust:exact}
    article,.empty{position:relative;break-inside:avoid}
    footer{position:absolute;top:50%;left:0;right:0}
    :nth-child(even):is(article,.empty){border-left:.75pt dotted #aaa}
    :nth-child(n+3):is(article,.empty){border-top:.75pt dotted #aaa}
  }
</style><body>${tickets}${blanks}</body></html>`;
}

function openQuoteReceipts(mode, current, esc, rpc, session) {
  if (document.querySelector('.quote-receipts[open]')) return;
  const box = document.createElement('dialog');
  box.className = 'quote-receipts';
  box.setAttribute('aria-labelledby','receipt-title');
  box.innerHTML = '<div class="row"><h2 id="receipt-title"></h2><button type="button">閉じる</button></div><div class="receipt-content"></div>';
  const body = box.querySelector('.receipt-content');
  const close = box.querySelector('button');
  const dismiss = () => box.close();
  close.onclick = dismiss;
  box.oncancel = e => { if (close.disabled) e.preventDefault(); };
  box.onclose = () => {
    window.removeEventListener('aibo-session-expired',dismiss);
    box.remove();
  };
  window.addEventListener('aibo-session-expired',dismiss);
  document.body.append(box);
  box.showModal();
  const valid = () => {
    if (box.open && current()) return true;
    dismiss();
    return false;
  };
  function fail(saving) {
    if (!valid()) return;
    close.disabled = false;
    body.innerHTML = '<p role="alert">' + (saving ?
      '整理結果を確認できません。もう一度整理する前に、最新の印刷待ちを確認してください。' :
      '受付票を読み込めませんでした。通信状況と印刷済みの選択を確認してください。') +
      '</p><button type="button">読み直す</button>';
    body.querySelector('button').onclick = () => load(mode);
  }
  function previewTickets(rows, back) {
    const reprint = Boolean(back);
    if (reprint) {
      box.querySelector('h2').textContent = '受付票の再印刷';
      body.innerHTML = '<p>選択した' + rows.length + '件を再印刷します。印刷待ちは変わりません。</p>';
    }
    body.insertAdjacentHTML('beforeend','<iframe sandbox="allow-same-origin allow-modals" title="受付票のプレビュー"></iframe>' +
      (reprint ? '' : '<p>印刷後に「受付票を管理」で印刷済みにしてください。</p>') +
      '<div class="row"><button type="button">' + (reprint ? '選び直す' : '受付票を管理') + '</button>' +
      '<button type="button" class="primary" disabled>' + (reprint ? 'A4縦で再印刷' : 'A4縦で印刷') + '</button></div>');
    const frame = body.querySelector('iframe');
    const [manage, submit] = body.querySelectorAll('.row button');
    frame.onload = () => { if (frame.contentDocument?.querySelectorAll('article').length === rows.length) submit.disabled = false; };
    frame.srcdoc = quoteReceiptDocument(rows,esc);
    submit.onclick = () => { if (valid()) frame.contentWindow.print(); };
    manage.onclick = back || (() => load('manage'));
  }
  function showPrinted(page, selected = []) {
    if (!valid()) return;
    const {rows,total,offset} = page;
    box.querySelector('h2').textContent = '印刷済みの受付票';
    body.innerHTML = '<div class="row"><button type="button">印刷待ちに戻る</button>' +
      '<span>印刷済み　' + total + '件</span></div>';
    body.querySelector('button').onclick = () => load('manage');
    if (!rows.length) {
      body.insertAdjacentHTML('beforeend','<p>印刷済みの受付票はありません。</p>');
      return;
    }
    body.insertAdjacentHTML('beforeend','<p>再印刷する物件を選んでください。現在の台帳の内容で印刷します。印刷待ちは変わりません。</p>' +
      '<div class="receipt-selection">' + rows.map(row =>
        '<label><input type="checkbox"><span><b>' + esc(row.number) + '　' + esc(row.site) +
        '</b><small>' + esc(row.customer) + '　' + esc(row.received) + '</small></span></label>').join('') + '</div>' +
      '<div class="row"><button type="button" data-all>このページをすべて選択</button>' +
      '<span role="status"></span><button type="button" class="primary">選んだ物件を再印刷</button></div>' +
      (total > 10 ? '<div class="row"><button type="button" data-new>新しい10件</button><span>' +
        (total-offset-rows.length+1) + '〜' + (total-offset) + '件目</span><button type="button" data-old>以前の10件</button></div>' : ''));
    const checks = [...body.querySelectorAll('input')];
    const all = body.querySelector('[data-all]'), submit = body.querySelector('.primary');
    const chosen = () => rows.filter((row,i) => checks[i].checked);
    const update = () => {
      const count = chosen().length;
      submit.disabled = !count;
      all.textContent = count === rows.length ? '選択を解除' : 'このページをすべて選択';
      body.querySelector('[role=status]').textContent = count + '件選択中';
    };
    checks.forEach((input,i) => { input.checked = selected.includes(rows[i]); input.onchange = update; });
    all.onclick = () => {
      const select = chosen().length !== rows.length;
      checks.forEach(input => { input.checked = select; });
      update();
    };
    submit.onclick = () => {
      const tickets = chosen();
      if (tickets.length && valid()) previewTickets(tickets, () => showPrinted(page, tickets));
    };
    update();
    if (total > 10) {
      const newer = body.querySelector('[data-new]'), older = body.querySelector('[data-old]');
      newer.disabled = offset === 0;
      older.disabled = offset + rows.length >= total;
      const move = next => {
        if (!chosen().length || confirm('選択を解除してページを移動しますか？')) load('history','',next);
      };
      newer.onclick = () => move(offset-10);
      older.onclick = () => move(offset+10);
    }
  }
  async function load(next, note = '', offset = 0) {
    if (!valid()) return;
    mode = next;
    const print = mode === 'print';
    box.querySelector('h2').textContent = mode === 'history' ? '印刷済みの受付票' : print ? '受付票を印刷' : '受付票を管理';
    body.innerHTML = '<p role="status">' + esc(note) + '受付票を読み込んでいます…</p>';
    try {
      if (mode === 'history') {
        const page = await rpc('getQuoteReceiptPage',session,{printed:true,offset});
        if (!valid()) return;
        if (page?.printed !== true || page.offset !== offset || !Number.isSafeInteger(page.total) ||
          !Array.isArray(page.rows) || page.rows.length !== Math.min(10,page.total-offset)) return fail(false);
        return showPrinted(page);
      }
      const {rows,revision} = await rpc('getQuoteReceiptPage', session);
      if (!valid()) return;
      if (!revision || !Array.isArray(rows) || rows.length > 10) return fail(false);
      const count = rows.length;
      body.innerHTML = '<p role="status">' + esc(note) + (count ? '今回の印刷分　' + count + '件' : '印刷待ちはありません。') + '</p>';
      if (print && count) return previewTickets(rows);
      body.insertAdjacentHTML('beforeend','<p><button type="button">印刷済みを表示</button></p>');
      const history = body.querySelector('button');
      history.onclick = () => load('history');
      if (!count) return;
      body.insertAdjacentHTML('beforeend','<label>印刷した最後の物件<select><option value="">選択してください</option>' +
        rows.map((row,i)=>'<option value="'+(i+1)+'">'+(i+1)+'件目　'+esc(row.number)+'　'+esc(row.site)+'</option>').join('') +
        '</select></label><p>先頭から選んだ物件まで全員の印刷待ちから外します。台帳の案件と予定は残ります。</p>' +
        '<div class="row"><button type="button">受付票を見る</button><button type="button" class="primary" disabled>印刷済みにする</button></div>');
      const select = body.querySelector('select');
      const [preview,save] = body.querySelectorAll('.row button');
      preview.onclick = () => load('print');
      select.onchange = () => { save.disabled = !select.value; };
      save.onclick = async () => {
        const n = Number(select.value);
        if (save.disabled || !valid() || !rows[n-1]) return;
        if (!confirm(rows[n-1].number+'　'+rows[n-1].site+'までの'+n+'件を印刷済みにしますか？')) return;
        close.disabled = history.disabled = preview.disabled = select.disabled = save.disabled = true;
        save.textContent = '保存中…';
        try {
          const saved = await rpc('markQuoteReceiptsPrinted',session,revision,n);
          if (saved?.count !== n) return fail(true);
          close.disabled = false;
          await load('manage',n+'件を印刷済みにしました。');
        } catch { fail(true); }
      };
    } catch { fail(false); }
  }
  void load(mode);
}
