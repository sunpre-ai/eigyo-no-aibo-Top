// 既存APIを使い、案件を開き直さずに複数案件を確認する。業務データは永続化しない。
(function(root){
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const live=p=>p.source==='データ'&&p.outcome==='受注'&&!p.archived&&!p.sourceMissing&&!p.cancelled;
  const noneAllowed=v=>!v||['未確認','未依頼','不要'].includes(v.status);
  function stages(p){
    const order=p.outcome==='受注',factory=p.factory?.items||[],machined=factory.length===6&&factory.every(x=>x.state==='done');
    const n=p.negotiationAmount,version=p.finalStatement?.revision||p.finalStatement?.at||'';
    const priced=!!n&&Number.isFinite(Number(n.amount))&&Number(n.amount)>0&&String(n.statementVersion||'')===String(version);
    return [
      {label:'受注',done:order,section:'quote',note:order?'受注登録済み':'見積・商談中'},
      {label:'データ完成',done:order&&p.source==='データ'&&p.complete===true,section:'progress',note:p.complete===true?'確認済み':'CADの完成確認待ち'},
      {label:'加工',done:order&&p.source==='データ'&&machined,section:'materials',note:machined?'6工程確認済み':factory.length?factory.filter(x=>x.state==='done').length+'/6工程確認済み':'工場の確認情報待ち'},
      {label:'上棟',done:order&&p.erectionDone===true,section:'header',note:p.erectionDone?'実施確認済み':'実施の確認待ち'},
      {label:'値決め',done:priced,section:'money',note:priced?'金額登録済み':n?'最新明細で再確認':'金額の確認待ち'},
      {label:'売上登録',done:p.salesRecorded===true,exempt:!!p.salesInputExempt,section:'money',note:p.salesInputExempt?'試験運用の入力免除':p.salesRecorded?'売上確定済み':'日付・金額の確認待ち'}
    ];
  }
  function flowHtml(p){
    if(!['見積','受注'].includes(p.outcome))return '';
    const rows=stages(p),next=rows.find(x=>!x.done&&!x.exempt);
    return '<section class="case-flow panel" aria-label="受注から売上まで"><h3>受注から売上まで</h3><p class="small">'+(next?'次の確認：'+esc(next.label):rows.some(x=>x.exempt)?'必要な確認は済み（売上入力免除あり）':'すべて登録済み')+' ／ 各工程の記録を個別に表示しています。</p><ol>'+rows.map(x=>'<li class="'+(x.done?'flow-done':'')+'"><button type="button" data-sales-detail-open="'+x.section+'"><strong>'+(x.exempt?'— ':x.done?'✓ ':'○ ')+x.label+'</strong><small>'+x.note+'</small></button></li>').join('')+'</ol><p class="small">特殊材：'+esc(p.specialMaterials?.status==='不要'?'なし（確認済み・発注確認を省略）':p.specialMaterials?.status||'未確認')+' ／ 構造計算の外注：'+esc(p.structuralOutsource?.status==='不要'?'なし（外注確認を省略）':p.structuralOutsource?.status||'未確認')+'</p></section>';
  }
  function eligible(p,c){return c.role==='営業'&&!c.data?.adminPreview&&!c.data?.readOnlyReview&&c.data?.user?.roles.includes('営業')&&p.sales===c.data.user.alias&&p.source==='データ'&&p.outcome==='受注'&&!p.cancelled;}
  function canErect(p,today){return live(p)&&!p.erectionDone&&!!p.erection&&p.erection<today&&!p.erectionPending&&!p.erectionPostponed;}
  function canSell(p,today){return !p.salesRecorded&&!p.salesInputExempt&&(p.erectionDone||p.erection&&p.erection<today&&!p.erectionPending&&!p.erectionPostponed);}
  function initialAmount(p){
    if(p.salesAmount!==''&&p.salesAmount!=null)return p.salesAmount;
    return stages(p)[4].done?p.negotiationAmount.amount:'';
  }
  function buildOperations(p,input,today){
    const ops=[];
    if(input.erection){if(!canErect(p,today))throw Error('上棟は予定日の翌日以降に実施を確認してください');ops.push({key:'erection',method:'markErectionDone',args:[p.id,true]});}
    if(input.sale){
      if(!canSell(p,today))throw Error('売上を登録できる状態ではありません');
      const date=input.date,amount=String(input.amount??'').trim();
      if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date+'T00:00:00Z'))||new Date(date+'T00:00:00Z').toISOString().slice(0,10)!==date||date>today)throw Error('売上日はカレンダーから本日以前の日付を選んでください');
      if(!amount||!Number.isFinite(Number(amount))||Number(amount)<0)throw Error('売上金額を0以上で入力してください');
      ops.push({key:'sale',method:'recordSales',args:[p.id,true,date,amount,'']});
    }
    if(input.special){
      if(!live(p)||!noneAllowed(p.specialMaterials)||!['不要','未発注'].includes(input.special))throw Error('手配中の特殊材は案件詳細で確認・変更してください');
      ops.push({key:'special',method:'saveSpecialMaterials',args:[p.id,input.special,p.specialMaterials?.note||'','']});
    }
    if(input.outsource){
      if(!live(p)||!noneAllowed(p.structuralOutsource))throw Error('依頼済みの外注は案件詳細で確認・変更してください');
      const v=p.structuralOutsource||{};
      ops.push({key:'outsource',method:'saveStructuralOutsource',args:[p.id,{status:'不要',vendor:v.vendor||'',requestDate:v.requestDate||'',due:v.due||'',received:'',note:v.note||'',requestId:input.requestId},v.version||'']});
    }
    return ops;
  }
  // 途中失敗しても他の案件を続行。成功した操作は再送しない。不明な結果は同じ入力でのみ再試行する。
  async function execute(operations,invoke,completed,onResult){
    for(const op of operations){
      if(completed.has(op.id))continue;
      try{await invoke(op.method,...op.args);completed.add(op.id);onResult(op,null);}
      catch(error){onResult(op,error);}
    }
  }
  function mount(bridge){
    let dialog=null,writing=false;
    const context=()=>bridge.context();
    async function open(){
      const c=context();if(c.busy||c.role!=='営業'||c.data?.adminPreview||c.data?.readOnlyReview)return;
      await bridge.task(async()=>{
        const snapshot=await bridge.invoke('getDashboard',c.token,'','');
        if(context().token!==c.token||context().role!==c.role)return;
        if(snapshot.projectRowsUnavailable)throw Error('案件情報を取得できませんでした。時間をおいて開き直してください。');
        const projects=snapshot.projects.filter(p=>eligible(p,c)&&(!p.archived||canSell(p,snapshot.today)));
        const today=snapshot.today,completed=new Set(),attempts=new Map();
        dialog=document.createElement('dialog');dialog.className='sales-batch-dialog';
        dialog.innerHTML='<form data-sales-batch><div class="batch-heading"><h2>案件をまとめて入力</h2><button type="button" data-batch-close>閉じる</button></div><p>自分の担当案件だけを表示しています。変更する項目だけ選び、最後にまとめて保存してください。上棟は翌日以降に実施を確認します。</p><label>案件を絞り込む<input type="search" data-batch-search placeholder="受注先・現場名"></label><p class="small">非表示にした案件の入力も保存対象です。手配済みの材料・依頼済みの外注は、案件詳細で変更してください。</p><div class="batch-rows">'+projects.map((p,i)=>{
          const special=live(p)&&noneAllowed(p.specialMaterials),outsource=live(p)&&noneAllowed(p.structuralOutsource);
          return '<fieldset data-batch-row="'+i+'"><legend>'+esc(p.customer+' ／ '+p.site)+'</legend><p class="small">上棟日：'+esc(p.erection||'未登録')+' ／ 特殊材：'+esc(p.specialMaterials?.status||'未確認')+' ／ 外注：'+esc(p.structuralOutsource?.status||'未確認')+'</p><div class="batch-fields"><label><input type="checkbox" name="erection" '+(canErect(p,today)?'':'disabled')+'> '+(p.erectionDone?'上棟確認済み':'上棟完了を確認')+'</label><div><label><input type="checkbox" name="sale" '+(canSell(p,today)?'':'disabled')+'> '+(p.salesRecorded?'売上登録済み':'売上日・金額を確認し売上済にする')+'</label><div '+(canSell(p,today)?'':'hidden')+'><label>売上日<input type="date" name="date" max="'+esc(today)+'" value="'+esc(p.salesDate||today)+'"><button type="button" data-calendar-picker>カレンダーから選ぶ</button></label><label>売上金額（円）<input type="number" min="0" step="any" name="amount" value="'+esc(initialAmount(p))+'"></label><p class="small">値決め金額は候補として表示。金額は修正できます。チェックして保存するまで確定しません。</p></div>'+(!canSell(p,today)?'<p class="small">'+(p.salesRecorded?'売上登録済みです。修正は案件詳細から行えます。':p.salesInputExempt?'売上金額入力は免除です（'+esc(p.salesTargetMonth)+'・試験運用）。':'売上は上棟後に登録できます。')+'</p>':'')+'</div><label>特殊材の有無<select name="special" '+(special?'':'disabled')+'><option value="">変更しない</option><option value="不要">なし（仕様確認済み）</option><option value="未発注">あり・未発注</option></select></label><label>構造計算の外注<select name="outsource" '+(outsource?'':'disabled')+'><option value="">変更しない</option><option value="不要">外注なし（確認済み）</option></select></label></div><p data-batch-result role="status"></p></fieldset>';
        }).join('')+'</div><div class="batch-footer"><p role="status" data-batch-summary>まだ保存していません。</p><button class="primary" type="submit">選んだ内容をまとめて保存</button></div></form>';
        document.body.append(dialog);dialog.showModal();
        const form=dialog.querySelector('form'),summary=dialog.querySelector('[data-batch-summary]');
        if(!projects.length)summary.textContent='現在、まとめて入力できる受注案件はありません。';
        dialog.addEventListener('cancel',e=>{e.preventDefault();close();});
        function close(){if(writing)return;const hasInput=[...form.querySelectorAll('fieldset')].some(row=>row.querySelector('[name=erection]:checked,[name=sale]:checked')||row.querySelector('[name=special]').value||row.querySelector('[name=outsource]').value);if(hasInput&&!confirm('未保存の選択があります。入力を閉じますか？'))return;dialog.close();dialog.remove();dialog=null;}
        dialog.querySelector('[data-batch-close]').onclick=close;
        dialog.querySelector('[data-batch-search]').oninput=e=>{for(const row of form.querySelectorAll('fieldset'))row.hidden=!row.querySelector('legend').textContent.includes(e.target.value);};
        form.addEventListener('submit',async event=>{
          event.preventDefault();event.stopImmediatePropagation();if(writing||context().busy)return;
          if(context().token!==c.token||!eligible({source:'データ',outcome:'受注',sales:c.data.user.alias},context()))return;
          const operations=[],errors=[];
          for(const row of form.querySelectorAll('fieldset')){
            const i=Number(row.dataset.batchRow),p=projects[i],field=n=>row.querySelector('[name='+n+']');
            row.querySelector('[data-batch-result]').textContent='';
            try{
              const input={erection:field('erection').checked,sale:field('sale').checked,date:field('date').value,amount:field('amount').value,special:field('special').value,outsource:field('outsource').value,requestId:row.dataset.requestId||(row.dataset.requestId=crypto.randomUUID())};
              for(const op of buildOperations(p,input,today)){
                op.id=i+'|'+op.key;op.row=row;const signature=JSON.stringify(op.args);
                if(attempts.has(op.id)&&attempts.get(op.id)!==signature&&!completed.has(op.id))throw Error('結果不明の入力は変更せず再試行してください。必要なら閉じて最新情報を確認してください');
                operations.push(op);
              }
            }catch(error){errors.push(error);row.querySelector('[data-batch-result]').textContent='未保存：'+error.message;}
          }
          if(errors.length){summary.textContent='入力を確認してください。今回は保存していません。';summary.setAttribute('role','alert');return;}
          if(!operations.length){summary.textContent='変更する項目を選んでください。';return;}
          writing=true;const controls=[...form.querySelectorAll('input,select,button')],disabled=controls.map(x=>x.disabled);controls.forEach(x=>x.disabled=true);
          summary.setAttribute('role','status');summary.textContent='保存中です。画面を閉じずにお待ちください。';
          await bridge.task(async()=>{
            let failed=0,saved=0;
            await execute(operations,async(method,...args)=>bridge.invoke(method,c.token,...args),completed,(op,error)=>{
              const result=op.row.querySelector('[data-batch-result]');
              if(error){failed++;result.textContent+='【未保存・要確認】'+({erection:'上棟',sale:'売上',special:'特殊材',outsource:'外注'}[op.key])+': '+(error.message||String(error))+' ';result.setAttribute('role','alert');}
              else{saved++;const field=op.row.querySelector('[name='+({erection:'erection',sale:'sale',special:'special',outsource:'outsource'}[op.key])+']');if(field.type==='checkbox')field.checked=false;else field.value='';disabled[controls.indexOf(field)]=true;if(field.tagName==='SELECT')field.options[0].textContent='保存済み：'+(op.key==='special'?(op.args[1]==='不要'?'なし':'あり・未発注'):'外注なし');else field.parentElement.append('（保存済み）');if(op.key==='sale')for(const input of op.row.querySelectorAll('[name=date],[name=amount],[data-calendar-picker]'))disabled[controls.indexOf(input)]=true;result.textContent+='✓ '+({erection:'上棟',sale:'売上',special:'特殊材',outsource:'外注'}[op.key])+' 保存済み ';}
            });
            // 登録ごとの全画面更新を避け、最後に一度だけ最新情報を取得する。
            if(saved){try{await bridge.refresh();}catch(error){summary.textContent='保存結果は各行に表示しています。一覧の再取得に失敗しました：'+error.message;return;}}
            summary.textContent=saved+'項目保存済み ／ '+failed+'項目未保存。'+(failed?'入力を残しました。同じ内容で再試行できます。':'保存が完了しました。');summary.setAttribute('role',failed?'alert':'status');
          },'選んだ案件を保存しています',{keepView:true});
          operations.forEach(op=>attempts.set(op.id,JSON.stringify(op.args)));
          writing=false;controls.forEach((x,i)=>x.disabled=disabled[i]);
        });
      },'まとめて入力する案件を読み込んでいます',{keepView:true});
    }
    document.addEventListener('click',e=>{
      const calendar=e.target.closest('[data-calendar-picker]');
      if(calendar){e.preventDefault();const field=calendar.closest('label')?.querySelector('input[type=date]');if(!field||field.disabled)return;try{if(field.showPicker)field.showPicker();else field.focus();}catch(_){field.focus();}return;}
      const button=e.target.closest('[data-sales-batch-open]');if(button){e.preventDefault();open();}
    });
  }
  const api={stages,flowHtml,eligible,noneAllowed,canErect,canSell,initialAmount,buildOperations,execute,mount};
  if(typeof module!=='undefined')module.exports=api;else root.aiboSalesWorkflow=api;
})(typeof window==='undefined'?globalThis:window);
