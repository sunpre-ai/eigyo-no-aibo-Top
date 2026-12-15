// 業務データはサービスワーカーを通さず、認証と現在の閲覧範囲を照合した作業ノートに置く。
(() => {
  function storage() {
    let opening;
    function database() {
      if (!opening) opening = new Promise((resolve, reject) => {
        const request = indexedDB.open('aibo-view-notebook', 2);
        request.onupgradeneeded = () => {
          const db = request.result;
          if (db.objectStoreNames.contains('views')) db.deleteObjectStore('views');
          db.createObjectStore('entries', { keyPath: ['scope', 'name'] }).createIndex('scope', 'scope');
        };
        request.onerror = () => reject(request.error);
        request.onblocked = () => reject(Error('作業ノートを開けませんでした'));
        request.onsuccess = () => {
          request.result.onversionchange = () => { request.result.close(); opening = undefined; };
          resolve(request.result);
        };
      }).catch(error => { opening = undefined; throw error; });
      return opening;
    }
    async function transaction(mode, action) {
      const db = await database();
      return new Promise((resolve, reject) => {
        const tx = db.transaction('entries', mode), request = action(tx.objectStore('entries'));
        tx.oncomplete = () => resolve(request?.result);
        tx.onabort = () => reject(tx.error);
      });
    }
    return {
      read: scope => transaction('readonly', table => table.index('scope').getAll(scope)),
      write: entry => transaction('readwrite', table => table.put(entry)),
      remove(scope, matches = () => true) {
        return transaction('readwrite', table => {
          const cursor = table.index('scope').openKeyCursor(scope);
          cursor.onsuccess = () => {
            const row = cursor.result;
            if (!row) return;
            if (matches(row.primaryKey[1])) table.delete(row.primaryKey);
            row.continue();
          };
        });
      },
    };
  }

  const isDraft = name => name.startsWith('draft:');
  function draftRoute(name) {
    try {
      const route = JSON.parse(name.slice('draft:'.length));
      return Array.isArray(route) ? route : [];
    } catch (_) {
      return [];
    }
  }
  const retainDraft = name => isDraft(name) && draftRoute(name)[0] !== 'quotes';
  const draftCase = name => retainDraft(name) ? draftRoute(name)[1] : '';

  function create(options) {
    const disk = options.storage || storage();
    const now = options.now || Date.now;
    let active, revision = '', lastCheck = 0, checking, permissions = '', today = '', lookupVersion = 0;
    let records = Object.create(null);
    let heldDrafts = new Map(), draftGeneration = 0, draftTrusted = false;
    const scopes = new Set();
    let writes = Promise.resolve();

    function context() {
      const next = options.context();
      if (!active || active.session !== next?.session || active.scope !== next?.scope) {
        permissions = revision = today = '';
        lastCheck = 0;
        records = Object.create(null);
        heldDrafts = new Map();
        draftGeneration++;
        draftTrusted = false;
        checking = undefined;
      }
      active = next;
      if (next) for (const scope of next.ownedScopes || [next.scope]) scopes.add(scope);
      return next;
    }

    function current(expected) {
      const next = context();
      return next?.scope === expected.scope && next.session === expected.session;
    }

    function persist(action) {
      const operation = writes.then(action);
      writes = operation.catch(() => {});
      return writes;
    }

    function canUse() {
      return !!context() && !!permissions;
    }

    function draftAuthorized(expected) {
      return !!expected && current(expected) && draftTrusted &&
        expected.permissions === permissions && expected.draftGeneration === draftGeneration;
    }

    function holdDrafts() {
      draftTrusted = false;
      draftGeneration++;
      for (const [name, entry] of Object.entries(records)) {
        if (!retainDraft(name)) continue;
        heldDrafts.set(name, entry);
        delete records[name];
      }
      options.draftsHeld?.();
    }

    function remember(name, value, at, expected = active, appliedRevision = '') {
      if (!expected || !current(expected) || !permissions || !value ||
          expected.permissions && expected.permissions !== permissions ||
          retainDraft(name) && !draftAuthorized(expected) ||
          name.startsWith('lookup:') && expected.lookupVersion !== lookupVersion) return;
      if (records[name]?.at > at) return;
      records[name] = { value: structuredClone(value), at, revision: appliedRevision };
      // 軽量一覧には詳細の本文がない。旧画面が読む端末の控えには書き込まない。
      // 個人用の受付票リンクもメモリ内に限り、次のログインに持ち越さない。
      if (name === 'dashboard:quotes' && (value.quoteCardsCompact || value.quoteBoard?.receiptLinks)) return;
      const entry = { scope: expected.scope, name, permissions, record: records[name] };
      // 入力イベントを受け付けた時点の保管先へ先に書く。ログアウトの削除も同じ順序で実行する。
      if (retainDraft(name)) heldDrafts.delete(name);
      void persist(() => retainDraft(name) || current(expected) && permissions === entry.permissions ?
        disk.write(entry) : null);
    }

    async function sync(force = false) {
      const start = context();
      if (!start) {
        options.status?.('inactive');
        return;
      }
      if (checking || (!force && lastCheck && now() - lastCheck < 60000)) return;
      const job = {};
      checking = job;
      lastCheck = now();
      const valid = () => current(start) && checking === job;
      const status = state => options.status?.(state, Boolean(records['dashboard:details']));
      try {
        status('authorizing');
        const stamp = await options.fetch(start, []);
        if (!valid()) return;
        if (stamp?.available !== true || stamp.role !== start.role ||
            typeof stamp.permissions !== 'string' || !stamp.permissions ||
            typeof stamp.revision !== 'string' || !stamp.revision ||
            typeof stamp.syncedAt !== 'number') {
          const previouslyAuthorized = !!permissions;
          holdDrafts();
          permissions = revision = today = '';
          records = Object.create(null);
          if (previouslyAuthorized) options.permissionsChanged?.();
          await persist(() => disk.remove(start.scope, name => !retainDraft(name)));
          if (valid()) status('unavailable');
          return;
        }
        if (permissions !== stamp.permissions) {
          const old = permissions;
          holdDrafts();
          records = Object.create(null);
          permissions = '';
          await writes;
          const saved = await disk.read(start.scope).catch(() => []);
          if (!valid()) return;
          const changed = old && old !== stamp.permissions ||
            saved.some(entry => !retainDraft(entry.name) && entry.permissions !== stamp.permissions);
          for (const entry of saved) {
            if (retainDraft(entry.name)) {
              if (changed || draftCase(entry.name) || entry.permissions !== stamp.permissions ||
                  heldDrafts.has(entry.name)) {
                heldDrafts.set(entry.name, entry.record);
                continue;
              }
            }
            if (entry.name === 'dashboard:quotes') {
              const board = entry.record.value?.quoteBoard;
              // 旧版の控えは受付票の利用可否が未確認。本人の先読みで取り直す。
              if (board?.receiptLinks || (board?.canPrioritize && !Object.hasOwn(board,'receiptLinks'))) continue;
            }
            // 端末の一覧は前回の確認操作より古い場合がある。下書きとは分けて本人の先読みで照合する。
            if (entry.name.startsWith('dashboard:') && needsReadCheck(entry.record.value)) continue;
            if (entry.permissions === stamp.permissions) records[entry.name] = entry.record;
          }
          permissions = stamp.permissions;
          draftTrusted = true;
          if (changed) {
            // 閲覧用の古い控えだけを破棄する。下書きは最新の編集画面で再照合する。
            void persist(() => disk.remove(start.scope, name => !retainDraft(name)));
            options.permissionsChanged?.();
          }
        }
        draftTrusted = true;
        options.draftsReady?.();
        revision = stamp.revision;
        today = stamp.today;
        const missing = options.views(start).filter(name => records['dashboard:' + name]?.revision !== revision);
        if (stamp.syncedAt <= 0) {
          status('source');
          return;
        }
        // 権限照合済みの時点で予定の先読みを始め、ほかの画面の完了を待たない。
        const startedCalendar = options.beforeViews?.(start);
        for (let i = 0; i < missing.length;) {
          // 取得を待った間に担当やセッションが替われば、この同期はここで終了する。
          const wait = options.beforeGroup?.();
          if (wait) await wait;
          if (!valid()) return;
          const quote = missing.indexOf('quotes', i);
          if (quote >= i && quote < i + (missing[i] === 'details' ? 1 : 4) &&
              options.skipPreparedQuote?.(stamp, records['dashboard:quotes']?.at)) {
            missing.splice(quote, 1);
            if (i === missing.length) break;
          }
          // ほかの画面の集計と分け、案件詳細を先に使えるようにする。
          const group = missing.slice(i, i + (missing[i] === 'details' ? 1 : 4));
          i += group.length;
          // 詳細と見積の先読みを遅らせず、新しいGASが同梱可能とした後続画面だけをまとめる。
          if (Array.isArray(stamp.extraViews) && !group.includes('details') && !group.includes('quotes')) {
            while (i < missing.length && group.length < 6) {
              const next = group.filter(name => !stamp.extraViews.includes(name)).length < 4
                ? i : missing.findIndex((name, index) => index >= i && stamp.extraViews.includes(name));
              if (next < 0 || ['details', 'quotes'].includes(missing[next])) break;
              group.push(...missing.splice(next, 1));
            }
          }
          status(group[0] === 'details' ? 'details' : 'views');
          const page = await options.fetch(start, group);
          if (!valid()) return;
          if (page?.permissions !== permissions || page?.revision !== revision) {
            if (page?.permissions !== permissions) {
              holdDrafts();
              permissions = '';
              records = Object.create(null);
              options.permissionsChanged?.();
              await persist(() => disk.remove(start.scope, name => !retainDraft(name)));
            }
            lastCheck = 0;
            if (valid()) status('retry');
            return;
          }
          for (const [name, snapshot] of Object.entries(page.views || {}))
            remember('dashboard:' + name, snapshot, page.syncedAt, start, revision);
        }
        if (valid()) {
          status(options.views(start).some(name => !records['dashboard:' + name]) ? 'partial' : 'ready');
          options.prefetch?.(start, startedCalendar);
        }
      } catch (error) {
        // 通信が切れても認証済みの画面では、現在の利用者に照合済みの控えを表示する。
        if (valid()) {
          holdDrafts();
          status(['CONNECTION', 'BUSINESS_ERROR', 'INVALID', 'SESSION_EXPIRED'].includes(error?.code) ?
            error.code.toLowerCase().replaceAll('_', '-') : 'retry');
        }
      } finally {
        if (checking === job) checking = undefined;
      }
    }

    function needsReadCheck(value) {
      return value?.projects?.some(p => p.activity?.unread) ||
        value?.reports?.some(r => r[7] !== '営業確認済み') ||
        value?.questions?.some(r => r[7] !== '解決済') ||
        value?.quoteBoard?.unreadReceiptIds?.length || value?.notifications?.unread ||
        value?.schedulePriority?.items?.length || value?.importantNotices?.some(n => n.pending) ||
        value?.adminDigest?.items?.length || value?.salesCompanion || value?.salesEveningCheck ||
        value?.prevention || value?.troubles?.length || value?.orderCancellations?.length;
    }

    function record(name) {
      if (!canUse()) return null;
      if (retainDraft(name) && !draftTrusted) return null;
      const entry = records[name];
      if (name.startsWith('dashboard:') && today && entry?.value.today && entry.value.today !== today)
        return null;
      return entry || null;
    }

    function authorized() {
      return canUse() ? { ...active, permissions, lookupVersion, draftGeneration } : null;
    }

    function hasHeldDraft(name) {
      return !!context() && heldDrafts.has(name);
    }

    function hasHeldCaseDraft(caseId) {
      return !!context() && !!caseId && [...heldDrafts.keys()].some(name => draftCase(name) === caseId);
    }

    function recoverDraft(name, proof, matches) {
      if (!draftAuthorized(proof)) return null;
      const entry = heldDrafts.get(name);
      if (!entry || !matches(entry.value)) return null;
      remember(name, entry.value, entry.at, proof);
      return records[name]?.value || null;
    }

    function discardCaseDrafts(caseId, proof) {
      if (!caseId || !draftAuthorized(proof)) return;
      const matches = name => draftCase(name) === caseId;
      for (const name of heldDrafts.keys()) if (matches(name)) heldDrafts.delete(name);
      for (const name of Object.keys(records)) if (matches(name)) delete records[name];
      void persist(() => disk.remove(proof.scope, matches));
    }

    function discard(name, expected) {
      if (!expected || !current(expected) || permissions !== expected.permissions ||
          retainDraft(name) && !draftAuthorized(expected) || !records[name]) return;
      delete records[name];
      void persist(() => current(expected) && permissions === expected.permissions ?
        disk.remove(expected.scope, key => key === name) : null);
    }

    function discardLookups() {
      const expected = authorized();
      if (!expected) return;
      lookupVersion++;
      const lookup = key => key.startsWith('lookup:');
      for (const key of Object.keys(records))
        if (lookup(key)) delete records[key];
      void persist(() => current(expected) && permissions === expected.permissions ?
        disk.remove(expected.scope, lookup) : null);
    }

    function forget() {
      context();
      const remove = [...scopes];
      scopes.clear();
      active = undefined;
      checking = undefined;
      permissions = revision = today = '';
      records = Object.create(null);
      heldDrafts = new Map();
      draftTrusted = false;
      draftGeneration++;
      return persist(() => Promise.all(remove.map(scope => disk.remove(scope))));
    }

    return Object.freeze({ sync, record, remember, discard, discardLookups, forget, authorized,
      draftAuthorized, hasHeldDraft, hasHeldCaseDraft, recoverDraft, discardCaseDrafts });
  }
  window.aiboViewNotebook = Object.freeze({ create });
})();
