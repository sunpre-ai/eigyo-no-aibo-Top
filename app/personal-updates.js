// 更新候補はメモリ内だけに保持する。受信と画面への反映を分離する。
(() => {
  function createController(options) {
    let scope = null, generation = 0, baseline = null, pending = null;
    let inFlight = false, primed = false, applying = false, lastAttempt = 0, checkedAt = 0, error = '';
    const now = options.now || Date.now;
    const changed = () => { options.onChange?.(state()); };
    const count = mark => new Set([...Object.keys(baseline?.items || {}), ...Object.keys(mark?.items || {})]);
    function difference(mark) {
      return [...count(mark)].filter(key => baseline?.items[key] !== mark?.items[key]).length;
    }
    function sync() {
      const context = options.context();
      const next = context?.eligible ? context.scope : null;
      if (next !== scope) {
        scope = next; generation++; baseline = pending = null; inFlight = primed = applying = false;
        lastAttempt = checkedAt = 0; error = '';
        options.badge?.(false); options.closeNotice?.(); changed();
      }
      return context;
    }
    function state() {
      return { active: !!scope, pending: pending ? difference(pending) : 0, applying, checkedAt, error };
    }
    function adopt(mark, at) {
      const context = sync();
      if (context?.eligible && mark && !baseline) { baseline = mark; checkedAt = at || 0; changed(); }
    }
    async function poll(force = false) {
      const context = sync();
      if (!scope || inFlight || applying || context.busy || (!force && now() - lastAttempt < 60000)) return;
      const ticket = generation, expected = scope;
      inFlight = true; lastAttempt = now();
      try {
        const warm = !primed || !!options.needsPrime?.(checkedAt);
        const result = await options.fetch(pending?.revision || baseline?.revision || '', warm);
        if (ticket !== generation || options.context()?.scope !== expected) { sync(); return; }
        if (result?.enabled === false) {
          baseline = pending = null; primed = false;
          options.badge?.(false); options.closeNotice?.();
          error = 'この表示では本人向け更新を利用できません。画面を更新してください。'; changed(); return;
        }
        if (!result?.available) { error = '更新用データを準備中です。'; changed(); return; }
        if (result.syncedAt < checkedAt) return;
        checkedAt = result.syncedAt; error = '';
        if (!baseline) baseline = { revision: result.revision, items: result.items };
        const delta = difference(result);
        if (delta) {
          const first = !pending;
          pending = { ...(pending?.revision === result.revision ? pending : {}), ...result };
          options.badge?.(true);
          if (first && options.context()?.hidden) options.notify?.();
        } else {
          pending = null; options.badge?.(false); options.closeNotice?.();
          if (warm && result.snapshot && !options.context()?.hasEdits && !options.context()?.busy) {
            options.prime?.(result); primed = true;
          }
        }
        changed();
      } catch (failure) {
        if (ticket !== generation) return;
        error = failure.code === 'SESSION_EXPIRED' ? 'ログインを確認してください。' : '接続を確認中です。表示中の情報はそのまま使えます。';
        changed();
      } finally { if (ticket === generation) inFlight = false; }
    }
    async function apply() {
      const context = sync();
      if (!pending || applying || context.busy || context.hasEdits) { changed(); return false; }
      const batch = pending, ticket = generation;
      applying = true; changed();
      try {
        const accepted = await options.apply(batch);
        if (ticket !== generation || options.context()?.scope !== scope) { sync(); return false; }
        if (accepted === false) return false;
        baseline = { revision: batch.revision, items: batch.items }; primed = true;
        if (pending?.revision === batch.revision || !difference(pending)) pending = null;
        options.badge?.(!!pending);
        if (!pending) options.closeNotice?.();
        error = ''; return true;
      } catch (_) { error = '反映できませんでした。表示中の情報を残しています。'; return false; }
      finally { if (ticket === generation) { applying = false; changed(); } }
    }
    function applyOnNavigation() {
      const context = sync();
      if (!pending?.snapshot || applying || context.busy || context.hasEdits || !options.prepareNavigation?.(pending))
        return false;
      baseline = { revision: pending.revision, items: pending.items };
      pending = null;
      primed = true;
      error = '';
      options.badge?.(false);
      options.closeNotice?.();
      changed();
      return true;
    }
    function invalidate() {
      generation++; inFlight = false; primed = true; lastAttempt = 0;
      // 自分の保存や最新読取より古い候補を、後から画面へ戻さない。
      if (pending) pending = { ...pending, snapshot: undefined, detailReady: false, canPrime: false };
    }
    return Object.freeze({ poll, apply, applyOnNavigation, adopt, sync, state, invalidate });
  }

  function mount(adapter) {
    const dirty = new Set();
    const hasEdits = () => {
      for (const form of dirty) if (!form.isConnected) dirty.delete(form);
      return dirty.size > 0 || !!document.querySelector?.('dialog[open]');
    };
    const mobile = !!navigator.userAgentData?.mobile || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '') ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const preference = 'aibo-personal-update-desktop-notice';
    const announcementPrefix = 'aibo-companion-ack:sync-explainer-20261217:';
    let desktopNotice = false;
    try { desktopNotice = !mobile && localStorage.getItem(preference) === '1'; } catch (_) { /* 設定を保存できなくても使える。 */ }
    const root = document.createElement('aside');
    root.id = 'pwa-update-companion'; root.hidden = true;
    root.innerHTML = '<button type="button" class="companion-toggle" aria-label="さんぴーからのお知らせ" aria-controls="pwa-companion-announcement pwa-companion-updates" aria-expanded="false">' +
      '<img src="./workspace-bird.png" alt="" width="56" height="56"><span class="companion-dot" hidden></span><span class="companion-name">さんぴー</span></button>' +
      '<section id="pwa-companion-announcement" class="companion-announcement" hidden aria-labelledby="pwa-companion-announcement-title">' +
      '<h2 id="pwa-companion-announcement-title"><span aria-hidden="true">🔔</span> さんぴーからのお知らせ</h2>' +
      '<div class="companion-announcement-copy">' +
      '<p><strong>こんにちは、さんぴーです！</strong></p>' +
      '<p>あなたが進捗を保存したら、ぼくがこのパソコンにメモしておきますね。保存したら、そのまま次の作業に進んで大丈夫です！</p>' +
      '<p>ぼくは約5分おきに、みんなのパソコンにいるさんぴーたちと会議をします。メモを持ち寄って会社の台帳にまとめ、あなたの担当案件に関係する新しい情報を持って帰ります。届いたら、ぼくのところに「更新あり」と出してお知らせしますね。</p>' +
      '<p>「最新に更新」で見られるのは、<strong>その時点で共有が済んだ分まで</strong>です。会議待ちのメモは、みんなで確認できたらぼくがお届けします！</p>' +
      '</div><div class="companion-announcement-footer"><button type="button" class="companion-confirm">確認しました</button>' +
      '<p class="companion-confirm-error" hidden role="alert">確認を保存できませんでした。もう一度お試しください。</p></div></section>' +
      '<section id="pwa-companion-updates" class="companion-bubble" hidden aria-label="さんぴーからのお知らせ"><strong>さんぴーからのお知らせ</strong>' +
      '<p class="companion-message" role="status" aria-live="polite"></p><button type="button" class="companion-apply" hidden>更新を反映する</button>' +
      '<p class="companion-edit-note" hidden>入力を保存するか、入力画面を閉じてから反映できます。</p>' +
      '<details><summary>バッジ・通知の設定</summary><p class="companion-capability"></p><button type="button" class="companion-permission"></button>' +
      '<p>アプリ停止・スリープ中は更新を検知できない場合があります。</p></details></section>';
    document.body.append(root);
    const get = name => root.querySelector('.companion-' + name);
    const announcementKey = context => context?.loggedIn && context.announcementOwner
      ? announcementPrefix + context.announcementOwner : '';
    function announcementPending(key) {
      if (!key) return false;
      try { return localStorage.getItem(key) !== '1'; }
      catch (_) { return true; }
    }
    const permissionSupported = typeof Notification !== 'undefined' && typeof Notification.requestPermission === 'function';
    const tag = 'aibo-personal-updates';
    const registration = () => navigator.serviceWorker?.getRegistration?.('./');
    function closeNotice() {
      registration()?.then(reg => reg?.getNotifications?.({ tag })).then(list => list?.forEach(n => n.close())).catch(() => {});
    }
    function badge(present) {
      const request = present ? navigator.setAppBadge?.() : navigator.clearAppBadge?.();
      request?.catch(() => {});
    }
    function notify() {
      if (mobile || !desktopNotice || !permissionSupported || Notification.permission !== 'granted') return;
      registration()?.then(reg => reg?.showNotification('営業のさんぴー：更新があります', {
        body: 'アプリを開いて、相棒から更新を反映してください。', tag, icon: './icon-192.png', silent: true,
      })).catch(() => {});
    }
    function settings() {
      get('capability').textContent = mobile
        ? (navigator.setAppBadge ? 'スマホには通知を送りません。対応するホーム画面アプリのバッジだけを使います。iPhoneでは通知の許可が必要です。' : 'この環境はアイコンのバッジに未対応です。スマホへの通知は送らず、相棒が知らせます。')
        : 'PCを最小化している間は、許可した場合だけシステム通知で知らせます。アイコンのバッジの形・表示位置はOSにより異なります。';
      const button = get('permission');
      button.hidden = !permissionSupported || (mobile && !navigator.setAppBadge);
      button.textContent = mobile ? (permissionSupported && Notification.permission === 'granted' ? 'バッジの許可済み' : 'アイコンのバッジを有効にする')
        : (desktopNotice ? 'PCのシステム通知を停止する' : 'PCのシステム通知を有効にする');
      button.disabled = mobile && permissionSupported && Notification.permission === 'granted';
      if (permissionSupported && Notification.permission === 'denied' && !desktopNotice) {
        button.textContent = 'バッジ・通知の許可はブラウザの設定を確認';
        button.disabled = true;
      }
    }
    let controller, displayedAnnouncementKey = '';
    function update(state) {
      const context = adapter.context();
      root.hidden = !context?.loggedIn;
      const key = announcementKey(context);
      const pendingAnnouncement = announcementPending(key);
      if (key !== displayedAnnouncementKey) get('confirm-error').hidden = true;
      displayedAnnouncementKey = key;
      get('announcement').hidden = !pendingAnnouncement;
      root.toggleAttribute('data-announcement', pendingAnnouncement);
      if (pendingAnnouncement) get('bubble').hidden = true;
      get('dot').hidden = !pendingAnnouncement && !state.pending;
      get('dot').textContent = pendingAnnouncement ? '1' : '';
      if(state.pending&&!pendingAnnouncement)get('toggle').dataset.pending='true';else delete get('toggle').dataset.pending;
      get('message').textContent = state.error || (state.pending ? '自分に関する更新が' + state.pending + '項目あります。' :
        state.active ? '自分に関する新しい情報を、裏で確認しています。' : '本人の営業・CAD画面で更新をお知らせします。閲覧プレビューは対象外です。');
      get('apply').hidden = !state.pending;
      get('apply').disabled = state.applying || !!context?.busy || hasEdits();
      get('apply').textContent = state.applying ? '反映しています…' : '更新を反映する';
      get('edit-note').hidden = !state.pending || !hasEdits();
      get('toggle').setAttribute('aria-label', pendingAnnouncement ? 'さんぴーのお知らせ 未確認1件' :
        state.pending ? '相棒：更新があります' : 'さんぴーからのお知らせ');
      get('toggle').setAttribute('aria-expanded', String(pendingAnnouncement || !get('bubble').hidden));
      settings();
    }
    controller = createController({ ...adapter, context: () => ({ ...adapter.context(), hasEdits: hasEdits(), hidden: document.hidden }), badge, notify, closeNotice, onChange: update });
    get('toggle').onclick = () => {
      if (!get('announcement').hidden) { get('confirm').focus(); return; }
      const panel = get('bubble');
      panel.hidden = !panel.hidden;
      update(controller.state());
    };
    get('confirm').onclick = () => {
      const key = announcementKey(adapter.context());
      if (!key || key !== displayedAnnouncementKey) { update(controller.state()); return; }
      try { localStorage.setItem(key, '1'); }
      catch (_) { get('confirm-error').hidden = false; return; }
      get('confirm-error').hidden = true;
      update(controller.state());
      get('toggle').focus();
    };
    get('apply').onclick = () => controller.apply();
    get('permission').onclick = async () => {
      if (!mobile && desktopNotice) { desktopNotice = false; closeNotice(); }
      else {
        // 権限要求は利用者がこのボタンを押した場合だけ行う。
        const permission = await Notification.requestPermission();
        desktopNotice = !mobile && permission === 'granted';
        if (permission === 'granted') badge(!!controller.state().pending);
      }
      try { if (!mobile) localStorage.setItem(preference, desktopNotice ? '1' : '0'); } catch (_) { /* 設定はこの画面内で維持する。 */ }
      settings();
    };
    for (const event of ['input', 'change']) document.addEventListener(event, e => {
      const form = e.target.closest?.('#content form');
      if (form && !form.matches('#daily-date-form,#cad-month-form,#sales-month-form,#sales-movement-month-form')) dirty.add(form);
      queueMicrotask(() => { controller.sync(); update(controller.state()); });
    });
    document.addEventListener('visibilitychange', () => { controller.poll(); });
    window.addEventListener('aibo-business-saved', () => controller.invalidate());
    window.addEventListener('aibo-session-expired', () => { controller.sync(); });
    window.addEventListener('storage', event => {
      if (event.key === null || event.key === announcementKey(adapter.context())) update(controller.state());
    });
    update(controller.state());
    return Object.freeze({ ...controller, hasEdits, savedForm: form => dirty.delete(form), active: () => !!controller.state().active,
      sync: () => { controller.sync(); update(controller.state()); } });
  }
  window.aiboPersonalUpdates = Object.freeze({ createController, mount });
})();
