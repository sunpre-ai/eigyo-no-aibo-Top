// 受付票専用の印刷文書。管理用の操作や一覧を印刷に含めない。
function quoteReceiptDocument(rows, esc) {
  const tickets = rows.map(row =>
    '<article><div><b>' + esc(row.number) + '</b><small>' + esc(row.received) + '</small></div>' +
    '<strong>' + esc(row.site) + '</strong><div><span>' + esc(row.customer) +
    '</span><time>' + esc(row.deadline) + '</time></div></article>').join('');
  return `<!doctype html><html lang="ja"><meta charset="utf-8"><title>見積受付票</title>
<style>
  @page{size:A4 portrait;margin:29mm 18mm 19mm}
  *{box-sizing:border-box}
  body{margin:0;font-family:"Meiryo",sans-serif;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));color:#101010}
  article{min-width:0;padding:5px 9px;line-height:1.25;overflow-wrap:anywhere;break-inside:avoid;font-weight:bold}
  div{display:flex;justify-content:space-between;gap:4px;align-items:center}
  b{font-size:1.25em}small{color:#008246}strong{display:block;margin:4px 0}
  span{color:#0065af}time{color:#d00;white-space:nowrap}
  @media screen{body{font-size:14px;background:#edf3ef;gap:8px;padding:8px}article{background:white;border-radius:6px;padding:12px}}
  @media screen and (max-width:540px){body{grid-template-columns:1fr}}
  @media print{body{font-size:12pt;grid-auto-rows:135pt;print-color-adjust:exact}article{padding:0 3mm}div,strong{min-height:22.5pt;margin:0}}
</style><body>${tickets}</body></html>`;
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
  async function load(next, note = '') {
    if (!valid()) return;
    mode = next;
    const print = mode === 'print';
    box.querySelector('h2').textContent = print ? '受付票を印刷' : '受付票を管理';
    body.innerHTML = '<p role="status">' + esc(note) + '受付票を読み込んでいます…</p>';
    try {
      const {rows,revision} = await rpc('getQuoteReceiptPage', session);
      if (!valid()) return;
      if (!revision || !Array.isArray(rows) || rows.length > 10) return fail(false);
      const count = rows.length;
      body.innerHTML = '<p role="status">' + esc(note) + (count ? '今回の印刷分　' + count + '件' : '印刷待ちはありません。') + '</p>';
      if (!count) return;
      if (print) {
        body.insertAdjacentHTML('beforeend','<iframe sandbox="allow-same-origin allow-modals" title="受付票のプレビュー"></iframe>' +
          '<p>印刷後に「受付票を管理」で印刷済みにしてください。</p><div class="row"><button type="button">受付票を管理</button>' +
          '<button type="button" class="primary" disabled>A4縦で印刷</button></div>');
        const frame = body.querySelector('iframe');
        const [manage, submit] = body.querySelectorAll('button');
        frame.onload = () => { if (frame.contentDocument?.querySelectorAll('article').length === count) submit.disabled = false; };
        frame.srcdoc = quoteReceiptDocument(rows,esc);
        submit.onclick = () => { if (valid()) frame.contentWindow.print(); };
        manage.onclick = () => load('manage');
        return;
      }
      body.insertAdjacentHTML('beforeend','<label>印刷した最後の物件<select><option value="">選択してください</option>' +
        rows.map((row,i)=>'<option value="'+(i+1)+'">'+(i+1)+'件目　'+esc(row.number)+'　'+esc(row.site)+'</option>').join('') +
        '</select></label><p>先頭から選んだ物件まで全員の印刷待ちから外します。台帳の案件と予定は残ります。</p>' +
        '<div class="row"><button type="button">受付票を見る</button><button type="button" class="primary" disabled>印刷済みにする</button></div>');
      const select = body.querySelector('select');
      const [preview,save] = body.querySelectorAll('button');
      preview.onclick = () => load('print');
      select.onchange = () => { save.disabled = !select.value; };
      save.onclick = async () => {
        const n = Number(select.value);
        if (save.disabled || !valid() || !rows[n-1]) return;
        if (!confirm(rows[n-1].number+'　'+rows[n-1].site+'までの'+n+'件を印刷済みにしますか？')) return;
        close.disabled = preview.disabled = select.disabled = save.disabled = true;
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
