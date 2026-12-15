/* 見積・受注の候補表示と確認。画面を開いたり選択しただけでは保存しない。 */
(() => {
  let dialog, options, session, anchor, pending = false, readVersion = 0;
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const mayEdit = () => !data?.adminPreview && !data?.readOnlyReview && ['営業','管理者'].includes(role);
  function panel(p) {
    if (!mayEdit() || p.archived || p.sourceMissing || p.cancelled || p.outcome==='失注' ||
      (role==='営業' && p.sales!==data.user.alias)) return '';
    return '<section class="panel"><h3>見積と受注の紐付け</h3><p class="small">物件名が変わった場合も、元の見積を残して受注物件と結び付けます。</p><button type="button" data-quote-order-open="'+esc(p.id)+'">'+(p.quoteOrigin?'紐付け内容を確認する':'見積と受注を紐付ける')+'</button></section>';
  }
  function origin(p) {
    const q=p.quoteOrigin;
    if(!q || (typeof tab!=='undefined' && tab==='cases' && p.quoteOrderDetection && label(q.site)===label(p.site)))return '';
    return '<p class="read-only-note"><strong>見積時の物件名：'+esc(q.site)+'</strong>'+(q.receiptNumber?' ／ 受付№ '+esc(q.receiptNumber):'')+'<br><span class="small">現在の物件名：'+esc(p.site)+'。見積の履歴とCAD実績は元の記録を保持しています。</span></p>';
  }
  function status(text,error=false) {
    const element=dialog.querySelector('[data-link-status]');element.textContent=text;
    element.style.color=error?'#a5231c':'';element.setAttribute('role',error?'alert':'status');
  }
  function selectedPair() {
    const value=dialog.querySelector('[name=pair]')?.value;
    if(value==null || value==='')return undefined;
    const index=Number(value);
    return Number.isInteger(index)&&index>=0?options?.pairs[index]:undefined;
  }
  function selection() {
    const pair=selectedPair(), preview=dialog.querySelector('[data-link-preview]'),save=dialog.querySelector('[data-link-save]');
    dialog.querySelector('[name=confirmed]').checked=false;
    preview.innerHTML=pair?'<dl><dt>見積時の物件名</dt><dd>'+esc(pair.quote.site)+'</dd><dt>受注後の正式な物件名</dt><dd>'+esc(pair.order.site)+'</dd><dt>受注先</dt><dd>'+esc(pair.order.customer)+'</dd><dt>見積受付№</dt><dd>'+esc(pair.quote.receiptNumber||'未登録')+'</dd><dt>受注の担当</dt><dd>営業 '+esc(pair.order.sales)+' ／ CAD '+esc(pair.order.cad)+'</dd></dl>':'';
    save.disabled=!pair || pending;save.textContent=pair?.linked?'紐付けを確認して再反映する':'確認して紐付けを保存する';
  }
  async function read() {
    const ticket=++readVersion, requestedAnchor=anchor;
    dialog.querySelector('[data-link-save]').disabled=true;
    status('候補を確認しています…');
    try {
      const result=await rpc('getQuoteOrderLinkOptions',session,anchor);
      if(!dialog.open || token!==session || requestedAnchor!==anchor || ticket!==readVersion)return;
      options=result;
      const select=dialog.querySelector('[name=pair]');
      select.innerHTML='<option value="">対象を選んでください</option>'+result.pairs.map((p,i)=>'<option value="'+i+'">'+esc((result.context.source==='見積'?p.order:p.quote).customer+' ／ '+(result.context.source==='見積'?p.order:p.quote).site)+(p.linked?'（紐付け済み）':'')+'</option>').join('');
      status(result.pairs.length?'対象を選んで、変更前後の名前を確認してください。':'候補がありません。受注物件を「データ」タブに登録し、受注先と営業担当を確認してから読み直してください。');selection();
    } catch(error) {if(dialog.open)status(error.message,true);}
  }
  async function open(id) {
    if(!mayEdit())return;
    if(!dialog) { dialog=document.createElement('dialog');dialog.id='quote-order-link-dialog';dialog.style.cssText='width:min(620px,calc(100vw - 40px));max-height:85vh;overflow:auto;border:1px solid #79a69c;border-radius:16px;padding:20px;box-sizing:border-box';document.body.append(dialog); }
    options=null;session=token;anchor=id;pending=false;
    dialog.innerHTML='<h2>見積と受注を紐付ける</h2><p>受注物件は従来どおり「データ」タブへ登録してから選びます。見積の旧名・履歴・図面・CAD実績を残します。</p><p data-link-status role="status" aria-live="polite"></p><form data-quote-order-link><label>紐付ける物件<select name="pair" required style="width:100%"><option value="">読み込み中</option></select></label><div data-link-preview></div><label style="display:flex;gap:8px"><input type="checkbox" name="confirmed" required style="width:auto">同じ物件であることを確認しました</label><p class="small">担当営業とCADへ旧名・正式名を知らせます。見積金額・値決め金額・売上金額は変更しません。</p><div class="row"><button class="primary" data-link-save disabled>確認して紐付けを保存する</button><button type="button" data-link-reload>候補を読み直す</button><button type="button" data-link-close>閉じる</button></div></form>';
    dialog.querySelector('[name=pair]').addEventListener('change',selection);
    dialog.querySelector('[data-link-close]').onclick=()=>{if(!pending)dialog.close();};
    dialog.querySelector('[data-link-reload]').onclick=()=>{if(!pending)void read();};
    dialog.addEventListener('cancel',event=>{if(pending)event.preventDefault();},{once:true});
    dialog.querySelector('form').onsubmit=async event=>{
      event.preventDefault();const pair=selectedPair();
      if(!pair||pending||token!==session||!mayEdit()||!dialog.querySelector('[name=confirmed]').checked)return;
      pending=true;for(const control of dialog.querySelectorAll('button,select,input'))control.disabled=true;status('紐付けを保存しています…');
      let savedResult=null;
      const savedSession=session,savedAnchor=anchor,savedVersion=readVersion;
      const current=()=>dialog.open&&token===savedSession&&session===savedSession&&anchor===savedAnchor&&readVersion===savedVersion;
      try {
        const result=await rpc('saveQuoteOrderLink',session,pair.quote.id,pair.order.id,pair.revision);
        if(!result?.saved||result.orderId!==pair.order.id)throw Error('保存結果を確認できませんでした。候補を読み直してください。');
        savedResult=result;
        if(!current())return;
        // 保存の確定と表示の読直しを分け、読直し中も閉じられるようにする。
        pending=false;
        dialog.querySelector('[data-link-close]').disabled=false;
        dialog.querySelector('[name=confirmed]').checked=false;
        dialog.querySelector('[data-link-save]').textContent='保存済み';
        status(result.sheetPending?'紐付けは保存済みです。見積シートへの反映が保留されています。案件表示を更新中です。閉じても保存は取り消されません。':'紐付けは保存済みです。案件表示を更新中です。待たずに閉じられます。');
        selected=result.orderId;tab='cases';await load();
        if(current())status(result.sheetPending?'紐付けは保存済みです。見積シートへの反映が保留されています。「候補を読み直す」から再反映できます。':'紐付けを保存し、案件表示も更新しました。担当営業とCADのお知らせに反映します。');
      } catch(error) {
        if(current())status(savedResult?'紐付けは保存済みです。案件表示の更新に失敗しました。「案件データを更新」で確認してください。再保存は不要です。':error.message+' 保存状況を確認してから再試行してください。',true);
      }
      finally {
        if(current()){
          pending=false;
          for(const control of dialog.querySelectorAll('button,select,input'))control.disabled=!!savedResult&&!savedResult.sheetPending;
          dialog.querySelector('[data-link-close]').disabled=false;
          dialog.querySelector('[data-link-reload]').disabled=!!savedResult&&!savedResult.sheetPending;
          dialog.querySelector('[name=confirmed]').checked=false;
        }
      }
    };
    dialog.showModal();await read();
  }
  document.addEventListener('click',event=>{const button=event.target.closest('[data-quote-order-open]');if(button)void open(button.dataset.quoteOrderOpen);});
  // 案件タブで閲覧できる同じ区分の行だけを比較する。保存・集計には使わない。
  const label = value => String(value ?? '').normalize('NFKC').replace(/\s+/g,'');
  function caseGroups(rows) {
    if (typeof tab==='undefined' || tab!=='cases') return rows.map(p=>[p]);
    const groups=new Map(), branches=new Map();
    for (const p of rows) {
      const customer=label(p.caseCustomer||p.customer), site=label(p.site), sales=label(p.sales);
      const key=customer && site && sales && p.id && !p.cancelled
        ? JSON.stringify([p.outcome,sales,site,customer]) : Symbol();
      if (!groups.has(key)) groups.set(key,[]);
      groups.get(key).push(p);
      if (typeof key!=='string' || p.outcome!=='受注') continue;
      // 支店表記は「会社名・○○支店」に限る。別支店や複数候補の推定はしない。
      const base=customer.replace(/・[^・]+支店$/u,'');
      if (!base) continue;
      const family=JSON.stringify([sales,site,base]);
      if (!branches.has(family)) branches.set(family,[]);
      branches.get(family).push({key,p,branch:base!==customer});
    }
    for (const pair of branches.values()) {
      if (pair.length!==2 || pair[0].branch===pair[1].branch) continue;
      const quote=pair.find(x=>x.p.source==='見積')?.p;
      const order=pair.find(x=>x.p.source==='データ')?.p;
      if (!quote || !order || quote.linkedId || quote.quoteOrderDetection || order.quoteOrigin ||
          order.quoteOrderDetection || pair.some(x=>x.p.archived || x.p.sourceMissing)) continue;
      // 一覧の並び位置を保ち、比較欄の先頭は受注台帳にそろえる。
      groups.set(pair[0].key,[order,quote]);
      groups.delete(pair[1].key);
    }
    return [...groups.values()];
  }

  function caseGroup(items,render,tableHead='',salesCheck=false) {
    if (items.length===1) return render(items[0]);
    const first=items[0], customer=first.caseCustomer||first.customer;
    const branches=items.some(p=>label(p.caseCustomer||p.customer)!==label(customer));
    const list=items.map(p=>{
      const tag=p.source==='見積' ? '見積 №'+(p.receiptNumber||'未登録') :
        (p.sourceMissing || p.archived) ? '受注の控え' : '受注台帳';
      const info=[tag,branches && p.source==='見積' && p.customer,p.receivedDate && '受付 '+p.receivedDate,
        p.outcome==='見積' && p.quoteDeadline && '期限 '+p.quoteDeadline,
        p.erection && '上棟 '+p.erection,p.stage,p.cad && 'CAD '+p.cad,
        salesCheck && (p.salesRecorded?'売上済':p.salesInputExempt?'入力免除':'売上未確認')].filter(Boolean);
      return '<span class="case-same-item">'+esc(info.join(' ／ '))+
        (p.activity?.unread?'<strong class="case-update-dot"> 変更あり</strong>':'')+'</span>';
    }).join('');
    const rows=items.map(p=>render(p)).join('');
    const title=customer+' ／ '+first.site;
    const badge=branches ? '見積と受注（未連携）' : '同名 '+items.length+'件';
    const hint=branches ? '開いて受注台帳と見積を確認' : '別々の記録です。開いて各案件を確認';
    const html='<details class="case-same"><summary><strong>'+esc(title)+'</strong>　'+
      '<span class="pill">'+badge+'</span>'+list+
      '<span class="small">'+hint+'</span></summary>'+
      (tableHead?'<table class="overview-table">'+tableHead+'<tbody>'+rows+'</tbody></table>':rows)+'</details>';
    return tableHead?'<tr><td colspan="6">'+html+'</td></tr>':html;
  }

  function searchPanel(ps) {
    if(!ps.some(p=>p.quoteOrigin))return '';
    return '<section class="panel"><label>旧名・現在名で引継ぎ物件を探す<input type="search" data-quote-origin-search placeholder="見積時の名前、現在の物件名、受付番号"></label><div data-quote-origin-results aria-live="polite"></div></section>';
  }
  document.addEventListener('input',event=>{
    if(!event.target.matches('[data-quote-origin-search]'))return;
    const key=event.target.value.normalize('NFKC').toLowerCase().replace(/\s+/g,'');
    const result=event.target.closest('section').querySelector('[data-quote-origin-results]');
    if(!key){result.innerHTML='';return;}
    const rows=visible().filter(p=>p.quoteOrigin && [p.customer,p.site,p.quoteOrigin.site,p.quoteOrigin.receiptNumber].join(' ').normalize('NFKC').toLowerCase().replace(/\s+/g,'').includes(key));
    result.innerHTML=rows.length?rows.slice(0,30).map(p=>'<p>'+esc(p.customer+' ／ '+p.site)+'<br><small>見積時：'+esc(p.quoteOrigin.site)+'</small> <button type="button" data-case="'+esc(p.id)+'">案件を開く</button></p>').join(''):'該当する引継ぎ物件はありません。';
  });
  window.aiboQuoteOrderLink=Object.freeze({panel,origin,searchPanel,caseGroups,caseGroup});
})();
