// 現行画面の処理をPWAのJSON APIへつなぐ。画面の状態と認証情報はキャッシュしない。
(() => {
  const config = window.AIBO_PWA_CONFIG;
  const reads = new Set(config.readMethods);
  const savedDevice = config.mode === 'production' ? window.aiboRememberedDevice : null;
  const productionRead = config.mode === 'preview' &&
    new URLSearchParams(location.search).get('mode') === 'production-read';
  const liveMethods = new Set([
    'getDashboard', 'getCadMonthly', 'getSalesMovementMonth', 'getNotifications', 'getQuoteWorkspace',
  ]);
  const readFilter = '#cad-month-form, #sales-movement-month-form';
  const liveCalls = new Map();
  let liveSession = null;
  let liveEnded = false;
  let stopLiveConnection = null;
  const sessionKey = 'aibo-pwa-operations:session';
  const receiptPrefix = 'aibo-pwa-operations:request:';
  const messages = {
    CONNECTION: '通信できませんでした。接続を確認してください。',
    CALENDAR_TIMEOUT: '予定の読み込みに時間がかかっています。「読み直す」で再取得してください。',
    SESSION_EXPIRED: 'ログインの有効期限が切れました。もう一度ログインしてください。',
    FORBIDDEN: '利用者設定に登録されているGoogleアカウントを確認してください。',
    UNAVAILABLE: 'PWAの接続を利用できません。',
    VERSION: '画面とAPIの版が一致しません。画面を更新してください。',
    MAINTENANCE: '現在、業務データの取得を停止しています。',
    READ_ONLY: 'この環境では更新操作が停止されています。',
    RESULT_PENDING: '保存結果を確認中です。入力を残したまま、少し待って同じ操作を行ってください。',
    RESULT_UNKNOWN: '保存結果を確認できませんでした。案件や履歴を確認してから次の操作を行ってください。',
    RESULT_CONFIRMED: '処理は完了しています。最新情報を取得して結果を確認してください。',
    CONFLICT: '同じ保存要求で入力が変わっています。保存結果を確認してください。',
    BUSY: 'ほかの処理と一時的に重なりました。数秒待ってから再試行してください。',
    INVALID_REQUEST_ID: '保存要求の期限が切れました。画面と端末時刻を確認してください。',
  };
  const errorFor = (code, detail) => Object.assign(Error([detail, messages[code] || '操作を完了できませんでした。'].filter(Boolean).join(' ')), { code });
  const status = value => { const line = document.querySelector('#pwa-operation-status'); if (line) line.textContent = value; };
  // 比較元はこのタブのメモリだけに置き、画面に渡すデータと分ける。
  let dashboardBase = null;
  function restoreDashboard(value, prior) {
    const {patch, dashboardRevision, refreshTiming, base, ...fields} = value;
    if (!patch) return fields;
    if (!prior || base !== prior.revision) throw errorFor('CONNECTION');
    const original = JSON.parse(prior.json);
    if (patch.unchanged) return original;
    const result = {...patch.changed};
    for (const key of patch.same) {
      if (!Object.hasOwn(original, key)) throw errorFor('CONNECTION');
      result[key] = original[key];
    }
    for (const [key, rows] of Object.entries(patch.lists)) {
      result[key] = rows.map(item => {
        if (Array.isArray(item) && item.length === 1) return item[0];
        if (!Number.isInteger(item) || !Array.isArray(original[key]) || item < 0 || item >= original[key].length)
          throw errorFor('CONNECTION');
        return original[key][item];
      });
    }
    return result;
  }
  let session;
  let startupSnapshot = null;
  let dashboardLoaded = false;
  if (!productionRead && config.mode !== 'production') {
    try { session = JSON.parse(sessionStorage.getItem(sessionKey) || 'null'); } catch (_) { /* 保存できない端末ではログイン画面を表示する。 */ }
  }
  const pending = new Map();
  const remember = value => {
    dashboardBase = null;
    startupSnapshot = null;
    session = value;
    dashboardLoaded = false;
    if (config.mode === 'production') return;
    try {
      if (value) sessionStorage.setItem(sessionKey, JSON.stringify(value));
      else sessionStorage.removeItem(sessionKey);
    } catch (_) { /* 表示中はメモリのセッションを使う。 */ }
  };
  const token = () => productionRead
    ? liveSession?.id || ''
    : session?.expiresAt > Date.now() ? session.token : '';

  function endLive() {
    const source = liveSession?.source;
    const origin = liveSession?.origin;
    liveSession = null;
    liveEnded = true;
    stopLiveConnection?.();
    stopLiveConnection = null;
    for (const entry of liveCalls.values()) entry.reject(errorFor('SESSION_EXPIRED'));
    if (source && !source.closed) source.postMessage({ type: 'aibo-pilot:close' }, origin);
  }

  function expireLive() {
    endLive();
    window.dispatchEvent(new Event('aibo-session-expired'));
  }

  function liveRequest(method, args) {
    if (!liveMethods.has(method)) throw Error('本番データは閲覧専用です。操作は「架空データで操作」で試せます。');
    if (!liveSession || liveSession.source.closed || Date.now() >= liveSession.expiresAt) {
      expireLive();
      throw errorFor('SESSION_EXPIRED');
    }
    return new Promise((resolve, reject) => {
      const requestId = crypto.randomUUID();
      const clear = () => { clearTimeout(timeout); liveCalls.delete(requestId); };
      const timeout = setTimeout(() => {
        clear();
        reject(errorFor('CONNECTION'));
      }, 45000);
      liveCalls.set(requestId, {
        resolve: value => { clear(); resolve(value); },
        reject: error => { clear(); reject(error); },
      });
      try {
        liveSession.source.postMessage({ type: 'aibo-pilot:screen', requestId, method, args }, liveSession.origin);
      } catch (_) {
        clear();
        reject(errorFor('CONNECTION'));
      }
    });
  }

  function connectLive(onLogin, onError) {
    const source = window.opener;
    if (liveEnded || !config.productionLoginUrl || !source || source.closed) {
      onError('現行GAS版で「PWAで本番データを閲覧」を押して開いてください。');
      return;
    }
    stopLiveConnection?.();
    const trusted = /^https:\/\/(?:[a-z0-9-]+-)?script\.googleusercontent\.com$/i;
    const handler = event => {
      if (event.source !== source || !trusted.test(event.origin) || !event.data) return;
      const message = event.data;
      if (liveSession && event.origin !== liveSession.origin) return;
      if (message.type === 'aibo-pilot:connected' && !liveSession) {
        if (!Array.isArray(message.roles) || message.roles.length !== 1 ||
            message.roles[0] !== 'CAD' || message.cadLeader) {
          endLive();
          onError('CAD本人の閲覧権限を確認できませんでした。');
          return;
        }
        // 画面内での取り違えを防ぐ識別子。GASの認証情報は受け取らない。
        liveSession = { source, origin: event.origin, id: crypto.randomUUID(), expiresAt: Date.now() + 900000 };
        onLogin(liveSession.id);
      } else if (message.type === 'aibo-pilot:close' && liveSession) {
        expireLive();
      } else if (message.type === 'aibo-pilot:error' && !liveSession) {
        endLive();
        onError('現行GAS版で、照合対象のCAD本人としてログインしてください。');
      } else if (message.type === 'aibo-pilot:result' && liveSession) {
        const entry = liveCalls.get(message.requestId);
        if (!entry) return;
        const result = message.result;
        if (result?.version !== 1) entry.reject(errorFor('VERSION'));
        else if (result.ok) entry.resolve(result.value);
        else if (['SESSION_EXPIRED', 'UNAVAILABLE', 'MAINTENANCE'].includes(result.code)) {
          entry.reject(errorFor(result.code));
          expireLive();
        } else entry.reject(errorFor(result.code));
      }
    };
    window.addEventListener('message', handler);
    const started = Date.now();
    const heartbeat = () => {
      if (liveSession) {
        if (source.closed || Date.now() >= liveSession.expiresAt) expireLive();
      } else if (source.closed || Date.now() - started >= 15000) {
        endLive();
        onError('現行GAS版との接続を確認できません。現行版のボタンから開き直してください。');
      } else {
        // 相手のオリジンは応答で確認する。最初の要求にデータや認証情報は含めない。
        source.postMessage({ type: 'aibo-pilot:ready' }, '*');
      }
    };
    const timer = setInterval(heartbeat, 1000);
    stopLiveConnection = () => {
      clearInterval(timer);
      window.removeEventListener('message', handler);
    };
    heartbeat();
  }

  function showMode() {
    if (!config.productionLoginUrl) return;
    const label = document.querySelector('#pwa-context');
    const link = document.createElement('a');
    const login = new URL(config.productionLoginUrl);
    login.searchParams.set('pwaOperationsPilot', '1');
    if (productionRead) {
      document.body.classList.add('pwa-production-read');
      label.textContent = '本番データ（読み取り専用） ';
      document.querySelector('#pwa-preview-instruction').textContent =
        '現行GAS版のCAD本人ログインと接続します。';
      link.href = './';
      link.textContent = '架空データで操作';
      link.onclick = event => { event.preventDefault(); endLive(); location.replace('./'); };
      window.addEventListener('pagehide', endLive);
      window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
      document.addEventListener('submit', event => {
        if (event.target.matches(readFilter)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        status('本番データは閲覧専用です。');
      }, true);
    } else {
      link.href = login.href;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = '本番データを閲覧';
      label.append(' ／ ');
    }
    label.append(link);
    if (productionRead) {
      const reconnect = link.cloneNode();
      reconnect.href = login.href;
      reconnect.target = '_blank';
      reconnect.rel = 'noopener noreferrer';
      reconnect.textContent = '現行GAS版から接続する';
      document.querySelector('#pwa-google-login').before(reconnect);
    }
  }

  function restrictEditing() {
    if (!productionRead && !session?.readOnlyReview) return;
    document.querySelectorAll('#content form').forEach(form => {
      if (form.matches('#sales-quote-entry-form[data-entry-preview]')) return;
      if (form.matches(readFilter + ', #daily-date-form, #cad-month-form, #sales-month-form')) return;
      form.querySelectorAll('button, input, select, textarea').forEach(control => { control.disabled = true; });
    });
  }

  async function call(body, clock) {
    if (productionRead) throw errorFor('READ_ONLY');
    let result;
    try {
      if (clock) { clock.fetchStart = performance.now(); clock.sentAt = Date.now(); clock.attempts++; }
      const response = await fetch(config.endpoint, {
        ...(body.method === 'getDashboardView' ? {priority:'high'} : {}),
        method: 'POST', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
        headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
        body: JSON.stringify({ version: 3, ...body }), signal: AbortSignal.timeout(body.action === 'rpc' && body.method === 'getQuoteWorkspace' ? 60000 : 30000),
      });
      if (clock) { clock.headers = performance.now(); clock.headersAt = Date.now(); }
      if (!response.ok) throw Error();
      result = await response.json();
      if (clock) clock.decoded = performance.now();
    } catch (error) {
      if (body.method === 'getQuoteWorkspace' && error.name === 'TimeoutError') throw errorFor('CALENDAR_TIMEOUT');
      throw errorFor('CONNECTION');
    }
    if (result?.version !== 3) throw errorFor('VERSION');
    if (!result.ok) throw errorFor(result.code, result.message);
    return result;
  }

  async function requestKey(method, args) {
    const data = new TextEncoder().encode(JSON.stringify([method, args]));
    const hash = await crypto.subtle.digest('SHA-256', data);
    return receiptPrefix + Array.from(new Uint8Array(hash), x => x.toString(16).padStart(2, '0')).join('');
  }

  function requestId(key) {
    let existing = pending.get(key);
    try { existing ||= sessionStorage.getItem(key); } catch (_) { /* メモリ内で再送を扱う。 */ }
    if (existing) return existing;
    const id = Date.now() + '.' + crypto.randomUUID();
    pending.set(key, id);
    try { sessionStorage.setItem(key, id); } catch (_) { /* メモリ内で再送を扱う。 */ }
    return id;
  }

  function clearRequest(key) {
    pending.delete(key);
    try { sessionStorage.removeItem(key); } catch (_) { /* メモリ内の記録は削除済み。 */ }
  }

  function recordStartupTiming(name, started) {
    const panel = document.querySelector('#pwa-startup');
    if (panel?.dataset) panel.dataset[name] = String(Date.now() - started);
  }

  async function resumeDevice(device, startup = false) {
    let started = Date.now();
    const prepared = startup && await savedDevice.takeChallenge?.(device).catch(() => null);
    let challenge = prepared || await call({ action: 'deviceChallenge', deviceId: device.id, ...(startup ? { startup: true } : {}) });
    if (startup) recordStartupTiming('deviceChallengeMs', started);
    const panel = document.querySelector('#pwa-startup');
    if (startup && panel?.dataset) panel.dataset.preparedChallenge = String(!!prepared);
    if (startup && panel?.dataset && challenge.timings)
      panel.dataset.serverChallengeMs = String(challenge.timings.serviceMs);
    for (let attempt = 0; attempt < 2; attempt++) {
      started = Date.now();
      const signature = await savedDevice.sign(device, challenge.nonce);
      if (startup) recordStartupTiming('deviceSignatureMs', started);
      started = Date.now();
      try {
        const result = await call({
          action: 'resumeDevice', deviceId: device.id, nonce: challenge.nonce,
          modulus: device.modulus, signature, ...(startup ? { startup: true, prefetchChallenge: true } : {}),
        });
        if (startup) recordStartupTiming('deviceResumeMs', started);
        return result;
      } catch (error) {
        // 期限切れ・キャッシュ消失・他タブの使用時だけ、新しいチャレンジで一度やり直す。
        if (!prepared || attempt || error.code !== 'SESSION_EXPIRED') throw error;
        challenge = await call({ action: 'deviceChallenge', deviceId: device.id, startup: true });
        if (panel?.dataset) panel.dataset.preparedChallenge = 'fallback';
      }
    }
  }

  function takeStartup(supplied) {
    if (!supplied || supplied !== token() || startupSnapshot?.token !== supplied) return null;
    const snapshot = startupSnapshot.value;
    startupSnapshot = null;
    return snapshot;
  }

  async function invoke(method, args) {
    const [supplied, ...parameters] = args;
    if (method === 'logout' && savedDevice) {
      try {
        let active = supplied === token() ? supplied : '';
        const device = !active && await savedDevice.load().catch(() => null);
        if (device && device.expiresAt > Date.now()) active = (await resumeDevice(device)).token;
        if (active) await call({ action: 'logout', token: active });
      } catch (error) {
        if (error.code !== 'SESSION_EXPIRED') {
          await savedDevice.clear().catch(() => {});
          remember(null);
          window.dispatchEvent(new Event('aibo-session-expired'));
          throw Error('このブラウザのログインを解除しました。通信エラーのためサーバーの解除結果は未確認です。');
        }
      }
      await savedDevice.clear().catch(() => {});
      remember(null);
      return true;
    }
    if (!supplied || supplied !== token()) {
      window.dispatchEvent(new Event('aibo-session-expired'));
      throw errorFor('SESSION_EXPIRED');
    }
    if (productionRead) {
      if (method === 'logout') {
        expireLive();
        return true;
      }
      if (method === 'getDashboard') status('本番シートから取得中…');
      try {
        const result = await liveRequest(method, parameters);
        if (method === 'getDashboard') status('本番シートから取得しました。');
        return result;
      } catch (error) {
        if (method === 'getDashboard') status('本番シートからの取得に失敗しました。');
        throw error;
      }
    }
    if (method === 'logout') {
      await call({ action: 'logout', token: supplied });
      remember(null);
      return true;
    }
    const clock = method === 'getDashboardView' || method === 'saveQuoteTabEvent' && parameters[0]?.measureMove === true ? { start: performance.now(), attempts: 0 } : null;
    const payload = { action: 'rpc', token: supplied, method, args: parameters };
    const finishQuote = window.aiboQuoteTimer?.(method, parameters);
    if (finishQuote) payload.measureQuote = true;
    if (method === 'getDashboardView') payload.measureDashboard = true;
    if (method === 'getDashboardView' && parameters[0] === 'home' && parameters[1] === '' &&
        !parameters[2] && !parameters[3] && parameters[4] === '管理者') {
      payload.args = [...parameters];
      payload.args[1] = 'home-visible-v1';
    }
    const delta = method === 'getDashboardView' && ['home','cases','quotes'].includes(parameters[0]);
    const scope = delta ? JSON.stringify(payload.args) : '';
    const prior = delta && dashboardBase?.scope === scope ? dashboardBase : null;
    if (delta) {
      payload.deltaVersion = 1;
      if (prior) payload.deltaBase = prior.revision;
    }
    const previewWork = method === 'setQuoteWorkMode' && !parameters[1]?.fingerprint;
    const write = !reads.has(method) && !previewWork;
    if ((write || previewWork) && session?.readOnlyReview)
      throw errorFor('READ_ONLY', 'このアカウントは画面確認のための閲覧専用です。');
    const showWriteStatus = !['markSchedulePriorityRead', 'markNotificationRead', 'acknowledgeReport', 'markCaseActivityRead', 'acceptPwaWorkNotebook'].includes(method);
    const key = write ? await requestKey(method, parameters) : null;
    if (write) {
      payload.requestId = requestId(key);
      if (showWriteStatus) status('保存中…');
    } else if (method === 'getDashboard') {
      status(dashboardLoaded ? '前回の情報を表示中。最新情報を取得中…' : '最新情報を取得中…');
    }
    try {
      let response;
      try { response = await call(payload, clock); }
      catch (error) {
        if (!write || method === 'setQuoteWorkMode' || !['CONNECTION', 'RESULT_PENDING', 'BUSY'].includes(error.code)) throw error;
        if (showWriteStatus) status('保存結果を確認中…');
        await new Promise(resolve => setTimeout(resolve, 400));
        response = await call(payload, clock);
      }
      if (previewWork && response.value?.current) status('現在の見積状態を取得しました。');
      if (write) {
        clearRequest(key);
        if (method !== 'acceptPwaWorkNotebook') window.dispatchEvent(new Event('aibo-business-saved'));
        if (showWriteStatus) status(response.value?.saved === true ? '保存しました。' : '処理結果を確認しました。');
      }
      if (method === 'getDashboard') { dashboardLoaded = true; status('最新情報を取得しました。'); }
      if (delta && response.value?.dashboardRevision) {
        if (supplied !== token()) throw errorFor('SESSION_EXPIRED');
        const value = response.value;
        let fields;
        try {
          fields = restoreDashboard(value, prior);
        } catch (_) {
          dashboardBase = null;
          response = await call({action:'rpc', token:supplied, method, args:payload.args, measureDashboard:true}, clock);
          if (supplied !== token()) throw errorFor('SESSION_EXPIRED');
        }
        if (fields) {
          dashboardBase = {scope, revision:value.dashboardRevision, json:JSON.stringify(fields)};
          response.value = {...fields, refreshTiming:value.refreshTiming};
        }
      }
      finishQuote?.(response._timing);
      if (clock && method === 'getDashboardView' && response.value?.refreshTiming)
        response.value.refreshTiming.transport = {
          attempts: clock.attempts, clientBeforeMs: clock.fetchStart - clock.start,
          headersMs: clock.headers - clock.fetchStart, bodyMs: clock.decoded - clock.headers,
        };
      if (clock && response.value?.moveTiming) Object.assign(response.value.moveTiming, {
        attempts: clock.attempts, clientBeforeMs: clock.fetchStart - clock.start,
        fetchMs: clock.headers - clock.fetchStart, bodyMs: clock.decoded - clock.headers,
        sentAt: clock.sentAt, headersAt: clock.headersAt,
      });
      return response.value;
    } catch (error) {
      if (error.code === 'SESSION_EXPIRED') {
        remember(null);
        window.dispatchEvent(new Event('aibo-session-expired'));
      }
      if (write) {
        if (['RESULT_CONFIRMED', 'READ_ONLY', 'INVALID', 'INVALID_REQUEST_ID'].includes(error.code)) clearRequest(key);
        if (showWriteStatus) status(['RESULT_UNKNOWN', 'RESULT_PENDING', 'CONNECTION'].includes(error.code) ? '保存結果の確認が必要です。' : '保存要求の状態を確認してください。');
      } else if (method === 'getDashboard') status(dashboardLoaded ? '前回の情報を表示中。最新情報の取得に失敗しました。' : '最新情報の取得に失敗しました。');
      throw error;
    }
  }

  let gsi;
  function loadGoogle() {
    if (!gsi) gsi = new Promise((resolve, reject) => {
      const tag = document.createElement('script');
      tag.src = 'https://accounts.google.com/gsi/client';
      tag.async = true;
      tag.onload = () => resolve(window.google.accounts.id);
      tag.onerror = () => { tag.remove(); gsi = null; reject(errorFor('CONNECTION')); };
      document.head.append(tag);
    });
    return gsi;
  }

  async function setupLogin(onLogin, onError, onAuthenticating = () => {}) {
    const target = document.querySelector('#pwa-google-login');
    target.replaceChildren();
    if (productionRead) {
      connectLive(onLogin, onError);
      return;
    }
    const complete = async value => {
      remember({ token: value.token, expiresAt: value.expiresAt, readOnlyReview: value.readOnlyReview === true });
      if (value.device && value.nextChallenge)
        await savedDevice?.saveChallenge?.(value.device, value.nextChallenge).catch(() => {});
      if (value.startup) {
        // 認証済みの初期データはこの画面で一度だけ使い、端末へ永続保存しない。
        startupSnapshot = { token: value.token, value: value.startup };
        const panel = document.querySelector('#pwa-startup');
        if (panel?.dataset && value.startup.timings) {
          panel.dataset.startupProfile = JSON.stringify(value.startup.timings);
          panel.dataset.serverSessionMs = String(value.startup.timings.sessionMs);
          panel.dataset.serverDataMs = String(value.startup.timings.dataMs);
        }
      }
      await onLogin(value.token);
    };
    if (config.mode === 'preview') {
      for (const role of ['営業', 'CAD', '管理者']) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = role + 'で開く';
        button.onclick = async () => {
          try { await complete(await call({ action: 'previewLogin', role })); }
          catch (error) { onError(error.message); }
        };
        target.append(button);
      }
      return;
    }
    const device = savedDevice && await savedDevice.load().catch(() => null);
    if (device) {
      if (device.expiresAt > Date.now()) {
        try {
          onAuthenticating();
          await complete(await resumeDevice(device, true));
          return;
        } catch (error) {
          if (!['SESSION_EXPIRED', 'INVALID', 'FORBIDDEN'].includes(error.code) && error.code) {
            onError(error.message);
            return;
          }
        }
      }
      await savedDevice.clear().catch(() => {});
    }
    try {
      const [identity, challenge] = await Promise.all([loadGoogle(), call({ action: 'loginChallenge' })]);
      // 端末ログインが失効した場合は、Googleのボタンを表示できる画面へ戻す。
      if (device) onError('');
      identity.initialize({ client_id: config.clientId, nonce: challenge.nonce, auto_select: false,
        callback: async response => {
          try {
            onAuthenticating();
            const keys = savedDevice && await savedDevice.create().catch(() => null);
            const result = await call({
              action: 'login', credential: response.credential, nonce: challenge.nonce, startup: true, prefetchChallenge: true,
              ...(keys ? { deviceModulus: keys.modulus } : {}),
            });
            if (keys && result.device)
              await savedDevice.save({ ...result.device, ...keys }).catch(() => {});
            await complete(result);
          } catch (error) { onError(error.message); }
        },
      });
      identity.renderButton(target, { theme: 'outline', size: 'large' });
    } catch (error) { onError(error.message); }
  }

  window.aiboOperations = Object.freeze({
    token, takeStartup, forget: () => productionRead ? endLive() : remember(null),
    setupLogin, invoke, productionRead, showMode, restrictEditing,
  });
  if ('serviceWorker' in navigator) startScreenUpdates();

  function startScreenUpdates() {
    const workers = navigator.serviceWorker;
    const current = document.querySelector('meta[name="aibo-screen-version"]').content;
    const retryKey = 'aibo-screen-reload';
    const events = ['pointerdown', 'keydown', 'input', 'change', 'submit', 'click', 'compositionstart', 'pagehide', 'wheel'];
    let untouched = true, reloading = false;
    function stopAutomaticReload() {
      untouched = false;
      for (const name of events) window.removeEventListener(name, stopAutomaticReload, true);
    }
    for (const name of events) window.addEventListener(name, stopAutomaticReload, true);
    setTimeout(stopAutomaticReload, 15000);

    function offer() {
      const button = document.querySelector('#pwa-refresh-shell');
      if (!button) return;
      button.hidden = false;
      button.onclick = () => {
        // 入力中の画面は再読込せず、更新は別タブで行う。
        window.open('./update.html', '_blank', 'noopener');
      };
    }
    function useVersion(worker, version) {
      if (reloading || worker !== workers.controller || !version) return;
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => useVersion(worker, version), { once: true });
        return;
      }
      try {
        if (version === current) {
          sessionStorage.removeItem(retryKey);
          return;
        }
        // 起動後に操作があったタブや、更新を一度試したタブは再読み込みしない。
        if (untouched && performance.now() < 15000 && !document.hidden &&
            !(typeof busy === 'boolean' && busy) && document.activeElement?.tagName !== 'IFRAME' &&
            !window.aiboPersonalCompanion?.hasEdits() && !sessionStorage.getItem(retryKey)) {
          sessionStorage.setItem(retryKey, version);
          reloading = true;
          stopAutomaticReload();
          location.reload();
          return;
        }
      } catch (_) { /* 連続更新を防げない端末は手動更新を残す。 */ }
      if (version !== current) offer();
    }
    function checkController() {
      const worker = workers.controller;
      if (!worker) return;
      const channel = new MessageChannel();
      const timer = setTimeout(() => channel.port1.close(), 2000);
      channel.port1.onmessage = event => {
        clearTimeout(timer);
        channel.port1.close();
        useVersion(worker, event.data);
      };
      worker.postMessage('aibo-screen-version', [channel.port2]);
    }
    workers.addEventListener('controllerchange', checkController);
    workers.register('./service-worker.js', { updateViaCache: 'none' }).then(registration => {
      checkController();
      if (registration.waiting) registration.waiting.postMessage('activate');
      else if (workers.controller && !registration.installing) return registration.update();
    }).catch(() => { /* オフラインでも使用中の画面を維持する。 */ });
  }
})();
