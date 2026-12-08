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

  function create(options) {
    const disk = options.storage || storage();
    const now = options.now || Date.now;
    let active, revision = '', lastCheck = 0, checking, permissions = '', today = '', lookupVersion = 0;
    let records = Object.create(null);
    const scopes = new Set();
    let writes = Promise.resolve();

    function context() {
      const next = options.context();
      if (!active || active.session !== next?.session || active.scope !== next?.scope) {
        permissions = revision = today = '';
        lastCheck = 0;
        records = Object.create(null);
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

    function remember(name, value, at, expected = active, appliedRevision = '') {
      if (!expected || !current(expected) || !permissions || !value ||
          expected.permissions && expected.permissions !== permissions ||
          name.startsWith('lookup:') && expected.lookupVersion !== lookupVersion) return;
      if (records[name]?.at > at) return;
      records[name] = { value: structuredClone(value), at, revision: appliedRevision };
      const entry = { scope: expected.scope, name, permissions, record: records[name] };
      void persist(() => current(expected) && permissions === entry.permissions ? disk.write(entry) : null);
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
        if (!stamp?.available || stamp.role !== start.role || !stamp.permissions) {
          const previouslyAuthorized = !!permissions;
          permissions = revision = today = '';
          records = Object.create(null);
          if (previouslyAuthorized) options.permissionsChanged?.();
          await persist(() => disk.remove(start.scope));
          if (valid()) status('unavailable');
          return;
        }
        if (permissions !== stamp.permissions) {
          const old = permissions;
          records = Object.create(null);
          permissions = '';
          const saved = await disk.read(start.scope).catch(() => []);
          if (!valid()) return;
          if (old && old !== stamp.permissions || saved.some(entry => entry.permissions !== stamp.permissions)) {
            options.permissionsChanged?.();
            await persist(() => disk.remove(start.scope));
            if (!valid()) return;
          } else {
            for (const entry of saved) records[entry.name] = entry.record;
          }
          permissions = stamp.permissions;
        }
        revision = stamp.revision;
        today = stamp.today;
        const missing = options.views(start).filter(name => records['dashboard:' + name]?.revision !== revision);
        if (stamp.syncedAt <= 0) {
          status('source');
          return;
        }
        for (let i = 0; i < missing.length;) {
          // ほかの画面の集計と分け、案件詳細を先に使えるようにする。
          const group = missing.slice(i, i + (missing[i] === 'details' ? 1 : 4));
          i += group.length;
          status(group[0] === 'details' ? 'details' : 'views');
          const page = await options.fetch(start, group);
          if (!valid()) return;
          if (page?.permissions !== permissions || page?.revision !== revision) {
            if (page?.permissions !== permissions) {
              permissions = '';
              records = Object.create(null);
              options.permissionsChanged?.();
              await persist(() => disk.remove(start.scope));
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
          options.prefetch?.(start);
        }
      } catch (error) {
        // 通信が切れても認証済みの画面では、現在の利用者に照合済みの控えを表示する。
        if (valid()) status(['CONNECTION', 'BUSINESS_ERROR', 'INVALID', 'SESSION_EXPIRED'].includes(error?.code) ?
          error.code.toLowerCase().replaceAll('_', '-') : 'retry');
      } finally {
        if (checking === job) checking = undefined;
      }
    }

    function record(name) {
      if (!canUse()) return null;
      const entry = records[name];
      if (name.startsWith('dashboard:') && today && entry?.value.today && entry.value.today !== today)
        return null;
      return entry || null;
    }

    function authorized() {
      return canUse() ? { ...active, permissions, lookupVersion } : null;
    }

    function discard(name, expected) {
      if (!expected || !current(expected) || permissions !== expected.permissions || !records[name]) return;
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
      return persist(() => Promise.all(remove.map(scope => disk.remove(scope))));
    }

    return Object.freeze({ sync, record, remember, discard, discardLookups, forget, authorized });
  }
  window.aiboViewNotebook = Object.freeze({ create });
})();
