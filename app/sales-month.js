// 売上対象月だけを設定する。金額・上棟完了・売上確定はここでは登録しない。
(function(root){
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const trial=month=>/^2026-(09|10|11)$/.test(String(month||''));
 function eligible(p,c){return !c.data?.adminPreview&&!c.data?.readOnlyReview&&c.data?.user?.roles?.includes(c.role)&&['営業','管理者'].includes(c.role)&&p.source==='データ'&&p.outcome==='受注'&&!p.cancelled&&!p.salesRecorded&&(c.role==='管理者'||p.sales===c.data.user.alias);}
 function plan(rows){return rows.filter(r=>r.checked).map(r=>{if(!/^[12]\d{3}-(0[1-9]|1[0-2])$/.test(r.month))throw Error('選択した案件の売上対象月を入力してください');return {id:r.id,month:r.month};});}
 function mount(bridge){
  let writing=false;
  document.addEventListener('click',event=>{
   const button=event.target.closest('[data-sales-month-open]');if(!button)return;
   event.preventDefault();const c=bridge.context();if(c.busy||c.data?.adminPreview||c.data?.readOnlyReview||!['営業','管理者'].includes(c.role))return;
   bridge.task(async()=>{
    const snapshot=await bridge.invoke('getDashboard',c.token,'','');
    if(bridge.context().token!==c.token||bridge.context().role!==c.role)return;
    if(snapshot.projectRowsUnavailable)throw Error('案件情報を取得できません。時間をおいて開き直してください。');
    const cases=snapshot.projects.filter(p=>eligible(p,c)&&(!button.dataset.salesMonthOpen||p.id===button.dataset.salesMonthOpen));
    const dialog=document.createElement('dialog');dialog.className='sales-batch-dialog';
    dialog.innerHTML='<form data-sales-month-form><div class="batch-heading"><h2>売上対象月・試験期間の入力免除</h2><button type="button" data-month-close>閉じる</button></div><p><strong>2026年9〜11月が売上になる案件は、対象月だけ設定すれば売上金額の入力を免除します。</strong>12月以降は通常の売上登録を行います。上棟日から売上月は推定しません。</p><p class="small">'+(c.role==='管理者'?'管理者として全営業の未売上案件を整理できます。':'自分の担当の未売上案件だけを表示しています。')+' この画面では金額・上棟確認・売上済を登録しません。値決めや未解決の対応は引き続き確認します。</p><label>案件を絞り込む<input type="search" data-month-search placeholder="受注先・現場・担当営業"></label><div class="row"><button type="button" data-month-select>表示中の案件を選択</button><button type="button" data-month-clear>選択を解除</button></div><div class="sales-month-common"><label>まとめて指定する売上対象月<input type="month" data-month-common></label><button type="button" data-month-apply>選択した案件へ月を転記</button></div><p class="small">転記だけでは保存されません。選択した案件は、絞り込みで隠れていても保存対象です。</p><div>'+cases.map((p,i)=>'<fieldset data-month-row="'+i+'"><legend>'+esc(p.customer+' ／ '+p.site)+'</legend><p class="small">担当営業：'+esc((snapshot.salesPeople||[]).find(x=>x.alias===p.sales)?.name||p.sales)+' ／ 現在の売上対象月：'+esc(p.salesTargetMonth||'未設定')+(p.salesInputExempt?' ／ 入力免除（試験運用）':'')+'</p><div class="sales-month-fields"><label><input type="checkbox" name="selected"> この案件の対象月を登録</label><label>売上対象月<input type="month" name="month" value="'+esc(p.salesTargetMonth||'')+'"></label></div><p data-month-preview></p><p data-month-result role="status"></p></fieldset>').join('')+'</div><div class="batch-footer"><p data-month-summary role="status">'+(cases.length?'まだ保存していません。':'設定できる未売上案件はありません。')+'</p><button type="submit" class="primary">対象月をまとめて保存</button></div></form>';
    document.body.append(dialog);dialog.showModal();const form=dialog.querySelector('form'),summary=dialog.querySelector('[data-month-summary]'),rows=[...dialog.querySelectorAll('[data-month-row]')],attempts=new Map(),done=new Set();
    const preview=row=>{const month=row.querySelector('[name=month]').value;row.querySelector('[data-month-preview]').textContent=!month?'売上対象月を選んでください。':month+'：'+(trial(month)?'売上金額の入力免除（試験運用）':'通常の売上金額登録が必要');};
    rows.forEach(row=>{preview(row);row.querySelector('[name=month]').oninput=()=>{row.querySelector('[name=selected]').checked=true;preview(row);};});
    dialog.querySelector('[data-month-search]').oninput=e=>rows.forEach(row=>row.hidden=!row.textContent.includes(e.target.value));
    dialog.querySelector('[data-month-select]').onclick=()=>rows.filter(row=>!row.hidden&&!row.querySelector('[name=selected]').disabled).forEach(row=>row.querySelector('[name=selected]').checked=true);
    dialog.querySelector('[data-month-clear]').onclick=()=>rows.forEach(row=>row.querySelector('[name=selected]').checked=false);
    dialog.querySelector('[data-month-apply]').onclick=()=>{const month=dialog.querySelector('[data-month-common]').value;if(!month){summary.textContent='まとめて指定する月を選んでください。';return;}rows.filter(row=>row.querySelector('[name=selected]').checked&&!row.querySelector('[name=month]').disabled).forEach(row=>{row.querySelector('[name=month]').value=month;preview(row);});summary.textContent='選択した案件へ転記しました。まだ保存していません。';};
    function close(){if(writing)return;if(rows.some(row=>row.querySelector('[name=selected]').checked)&&!confirm('未保存の選択があります。閉じますか？'))return;dialog.close();dialog.remove();}
    dialog.querySelector('[data-month-close]').onclick=close;dialog.addEventListener('cancel',e=>{e.preventDefault();close();});
    form.addEventListener('submit',async e=>{
     e.preventDefault();e.stopImmediatePropagation();if(writing||bridge.context().busy)return;
     if(bridge.context().token!==c.token||bridge.context().role!==c.role){summary.textContent='ログイン状態が変わりました。閉じて開き直してください。';return;}
     let plans;try{plans=plan(rows.map((row,i)=>({id:cases[i].id,month:row.querySelector('[name=month]').value,checked:row.querySelector('[name=selected]').checked})));for(const p of plans)if(attempts.has(p.id)&&attempts.get(p.id)!==p.month&&!done.has(p.id))throw Error('保存結果が未確認の月は変更せず再試行してください。');}catch(error){summary.textContent=error.message;summary.setAttribute('role','alert');return;}
     if(!plans.length){summary.textContent='対象月を保存する案件を選んでください。';return;}
     writing=true;const controls=[...form.querySelectorAll('input,button')],disabled=controls.map(x=>x.disabled);controls.forEach(x=>x.disabled=true);summary.textContent='対象月を保存しています。';
     await bridge.task(async()=>{
      let saved=0,failed=0;
      for(const p of plans){const row=rows[cases.findIndex(x=>x.id===p.id)],result=row.querySelector('[data-month-result]');attempts.set(p.id,p.month);
       try{await bridge.invoke('saveSalesTargetMonth',c.token,p.id,p.month);done.add(p.id);saved++;row.querySelector('[name=selected]').checked=false;for(const control of row.querySelectorAll('input'))disabled[controls.indexOf(control)]=true;result.setAttribute('role','status');result.textContent='✓ 対象月を保存しました。'+(trial(p.month)?'売上入力免除です。':'通常の売上登録を行ってください。');}
       catch(error){failed++;result.setAttribute('role','alert');result.textContent='未保存・要確認：'+(error.message||String(error));}
      }
      if(saved)try{await bridge.refresh();}catch(error){summary.textContent='各行の保存結果を確認してください。一覧の取得に失敗しました：'+error.message;return;}
      summary.textContent=saved+'件保存済み ／ '+failed+'件未保存。'+(failed?'入力を残しました。同じ内容で再試行できます。':'対象月の保存が完了しました。');summary.setAttribute('role',failed?'alert':'status');
     },'売上対象月を保存しています',{keepView:true});
     writing=false;controls.forEach((x,i)=>x.disabled=disabled[i]);
    });
   },'売上対象月を確認する案件を読み込んでいます',{keepView:true});
  });
 }
 const api={trial,eligible,plan,mount};if(typeof module!=='undefined')module.exports=api;else root.aiboSalesMonth=api;
})(typeof window==='undefined'?globalThis:window);
