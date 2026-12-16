// 作業ノートには、再送に必要な本人の入力だけを保存する。
(() => {
  function database() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open('aibo-work-notebook', 1);
      request.onupgradeneeded = () => request.result
        .createObjectStore('operations', { keyPath: 'id' }).createIndex('owner', 'owner');
      request.onsuccess = () => {
        request.result.onversionchange = () => request.result.close();
        resolve(request.result);
      };
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(Error('作業ノートを開けませんでした'));
    });
  }

  function store() {
    let opened;
    const db = () => opened || (opened = database().catch(error => { opened = null; throw error; }));
    async function transaction(mode, action) {
      const connection = await db();
      return new Promise((resolve, reject) => {
        const tx = connection.transaction('operations', mode);
        const request = action(tx.objectStore('operations'));
        tx.oncomplete = () => resolve(request.result);
        tx.onabort = () => reject(tx.error);
      });
    }
    return {
      list: owner => transaction('readonly', records => records.index('owner').getAll(owner)),
      put: operation => transaction('readwrite', records => records.put(operation)),
      remove: id => transaction('readwrite', records => records.delete(id)),
    };
  }

  function create(options) {
    const persisted = options.store || store();
    let scope = null;
    let owner = '';
    let accepting = false;
    let kinds = [];
    let loaded = false;
    let operations = [];
    let checking = false;
    let lastCheck = 0;
    let lastSend = 0;
    let sending = false;
    let receiptUpdates = Promise.resolve();
    let preparedAt = 0;
    let serverPreparedAt = 0;
    const now = options.now || Date.now;

    function sync() {
      const context = options.context();
      const next = context?.scope || null;
      if (next !== scope) {
        scope = next;
        owner = '';
        accepting = loaded = false;
        kinds = [];
        operations = [];
        lastCheck = preparedAt = serverPreparedAt = 0;
        options.onChange?.([]);
      }
      return context;
    }

    function report() {
      const review = operations.filter(operation => operation.state === '要確認');
      const delayed = operations.some(operation => operation.state === '未送信' && now() - operation.createdAt > 600000);
      options.onChange?.(review, delayed);
    }

    async function useOwner(status, expected) {
      if (loaded && owner === status.owner) return;
      const records = await persisted.list(status.owner);
      if (sync()?.scope !== expected) return;
      owner = status.owner;
      operations = records.sort((a, b) => a.createdAt - b.createdAt);
      loaded = true;
    }

    function useCapability(status) {
      accepting = status.accepting === true;
      kinds = operationKinds(status);
      serverPreparedAt = Number(status.preparedAt) || 0;
    }

    function operationKinds(status) {
      const choices = Array.isArray(status?.kinds) ? status.kinds : [];
      const additional = Array.isArray(status?.additionalKinds) ? status.additionalKinds : [];
      return [...choices, ...additional, ...(status?.progressAvailable === true ? ['caseProgress'] : [])];
    }

    function supports(kind) {
      const context = sync();
      if (!context) return false;
      return loaded ? accepting && kinds.includes(kind) :
        context.capability?.accepting === true && operationKinds(context.capability).includes(kind);
    }

    function changeReceipt(operation, patch, expected) {
      const changed = receiptUpdates.then(async () => {
        if (sync()?.scope !== expected) return;
        const current = operations.find(item => item.id === operation.id);
        if (!current) return;
        if (patch) {
          // 遅れて届いた受付応答で確定済みの要確認や結果を上書きしない。
          if (['要確認', '反映済', '差し替え済'].includes(current.state) &&
              ['未送信', '受付済', '処理中'].includes(patch.state)) return;
          const next = { ...current, ...patch };
          await persisted.put(next);
          if (sync()?.scope !== expected) return;
          operations = operations.map(item => item.id === operation.id ? next : item);
        } else {
          await persisted.remove(operation.id);
          if (sync()?.scope !== expected) return;
          operations = operations.filter(item => item.id !== operation.id);
        }
        report();
      });
      receiptUpdates = changed.catch(() => {});
      return changed;
    }

    async function send(force = false) {
      const context = sync();
      if (!context || !owner || sending || !accepting || (!force && now() - lastSend < 8000)) return;
      const expected = scope;
      sending = true;
      lastSend = now();
      try {
        for (const operation of operations) {
          if (sync()?.scope !== expected || !accepting) break;
          if (operation.state !== '未送信' || !kinds.includes(operation.kind)) continue;
          try {
            const receipt = await options.accept(context, operation);
            if (receipt?.id !== operation.id || !receipt.state)
              throw Error('作業ノートの受付結果を確認できませんでした');
            if (receipt.state === '反映済' && sync()?.scope === expected)
              options.onApplied?.(context, operation.kind);
            await changeReceipt(operation, receipt.state === '確認済' ? null :
              { state: receipt.state, reason: receipt.reason }, expected);
          } catch (error) {
            // 通信が切れた場合はIDが同じまま再送する。入力の検証エラーは本人に返す。
            if (['BUSINESS_ERROR', 'INVALID', 'READ_ONLY', 'FORBIDDEN', 'CONFLICT'].includes(error.code)) {
              await changeReceipt(operation, { state: '要確認' }, expected);
              continue;
            }
            break;
          }
        }
      } finally {
        sending = false;
      }
    }

    async function poll(force = false) {
      const context = sync();
      if (!context || checking || (!force && now() - lastCheck < 60000)) return;
      checking = true;
      lastCheck = now();
      const expected = scope;
      try {
        if (!loaded && context.capability?.owner) await useOwner(context.capability, expected);
        if (sync()?.scope !== expected) return;
        const ids = operations.filter(operation => operation.state !== '要確認' ||
          operation.reason === 'scheduleConflict').map(operation => operation.id);
        const batches = [];
        for (let index = 0; index < ids.length; index += 50) batches.push(ids.slice(index, index + 50));
        if (!batches.length) batches.push([]);
        for (const batch of batches) {
          const status = await options.check(context, batch);
          if (sync()?.scope !== expected) return;
          if (!status?.owner) return;
          await useOwner(status, expected);
          if (sync()?.scope !== expected) return;
          useCapability(status);
          for (const receipt of status.operations || []) {
            const operation = operations.find(item => item.id === receipt.id);
            if (!operation) continue;
            if (receipt.state === '反映済' && operation.state !== '反映済')
              options.onApplied?.(context, operation.kind);
            if (receipt.state === '差し替え済' || receipt.state === '確認済' ||
                receipt.state === '反映済' && receipt.finishedAt <= preparedAt) {
              await changeReceipt(operation, null, expected);
            } else if (receipt.state !== operation.state || receipt.finishedAt !== operation.finishedAt ||
                receipt.reason !== operation.reason) {
              await changeReceipt(operation, {
                state: receipt.state, finishedAt: receipt.finishedAt, reason: receipt.reason,
              }, expected);
            }
          }
        }
        report();
      } catch (_) {
        // 一時的な接続エラーでも、保存済みの操作は端末に残す。
      } finally {
        checking = false;
      }
      void send(force);
    }

    async function enqueue({ caseId, kind, args, before, caseLabel }) {
      const context = sync();
      if (!loaded && context?.capability?.accepting && operationKinds(context.capability).includes(kind)) {
        await useOwner(context.capability, context.scope);
        if (sync()?.scope !== context.scope) return false;
        useCapability(context.capability);
      }
      if (!context || !loaded || !accepting || !kinds.includes(kind)) return false;
      const previousId = kind === 'caseProgress' ? pending(caseId, kind, args[0])?.id : undefined;
      const operation = { id: crypto.randomUUID(), owner, caseId, kind, args, before, state: '未送信', createdAt: now() };
      if (previousId) operation.previousId = previousId;
      if (kind === 'caseProgress' && caseLabel) operation.caseLabel = caseLabel;
      await persisted.put(operation);
      if (sync()?.scope === context.scope) {
        for (const old of operations.filter(item => item.caseId === caseId && item.kind === kind &&
            (kind !== 'caseProgress' || item.args[0] === args[0]) &&
            item.state === '要確認' && item.reason !== 'scheduleConflict')) {
          await persisted.remove(old.id);
          if (sync()?.scope !== context.scope) return true;
          operations = operations.filter(item => item.id !== old.id);
        }
        operations.push(operation);
        report();
        void send(true);
      }
      return true;
    }

    function pending(caseId, kind, role) {
      sync();
      return operations.findLast(item => item.caseId === caseId && item.kind === kind &&
        !['要確認', '差し替え済'].includes(item.state) && (kind !== 'caseProgress' || item.args[0] === role));
    }

    function scheduleConflict(caseId) {
      sync();
      return operations.find(item => item.reason === 'scheduleConflict' &&
        item.state === '要確認' && (!caseId || item.caseId === caseId));
    }

    function usePrepared(at) {
      sync();
      preparedAt = Math.max(preparedAt, Number(at) || 0);
    }
    return Object.freeze({ poll, send, enqueue, pending, scheduleConflict, supports, usePrepared, sync,
      // 進捗一覧の更新時刻は、書き込み受付の可否とは別に現在の利用者の応答から読む。
      availableSnapshot: () => sync() ? serverPreparedAt : 0 });
  }

  function scheduleReview(dialog, options) {
    const form = dialog.querySelector('form');
    const title = dialog.querySelector('[data-review-case]');
    const status = dialog.querySelector('[data-review-status]');
    const choices = dialog.querySelector('[data-review-choices]');
    const loadButton = dialog.querySelector('[data-review-load]');
    const confirm = form.querySelector('button[type=submit]');
    const { erection, shipping, confirmClear, note } = form.elements;
    let operationId;
    let review;
    let attempt = 0;
    let saving = false;

    dialog.querySelector('[data-review-close]').onclick = () => dialog.close();
    loadButton.onclick = () => { void open(operationId); };

    async function open(id) {
      if (!id || saving) return;
      operationId = id;
      const reading = ++attempt;
      review = undefined;
      form.hidden = true;
      loadButton.hidden = true;
      title.textContent = '';
      status.textContent = '台帳の日程と入力された候補を確認しています…';
      if (!dialog.open) dialog.showModal();
      try {
        const result = await options.load(id);
        if (reading !== attempt || !dialog.open) return;
        if (result.state === '確認済') {
          dialog.close();
          await options.onResolved();
          return;
        }
        title.textContent = result.title;
        if (result.waiting) {
          status.textContent = '別の日程変更を処理中です。処理が終わってから候補を読み直してください。';
          loadButton.hidden = false;
          return;
        }
        review = result;
        choices.replaceChildren();
        form.reset();
        erection.value = result.current.erection;
        shipping.value = result.current.shipping;
        result.choices.forEach((choice, index) => {
          const button = document.createElement('button');
          button.type = 'button';
          button.textContent = (index === 0 ? '台帳の日程' : '入力された候補 ' + index) +
            ' ｜ 上棟日 ' + (choice.erection || '未定') + ' ／ 初回出荷日 ' + (choice.shipping || '未定');
          button.onclick = () => {
            erection.value = choice.erection;
            shipping.value = choice.shipping;
            confirmClear.checked = false;
            note.value = choice.note || '';
          };
          choices.append(button);
        });
        status.textContent = '候補を選ぶか、正しい日付を入力して確定してください。';
        form.hidden = false;
      } catch (error) {
        if (reading !== attempt || !dialog.open) return;
        status.textContent = error.message || '日程の候補を読み込めませんでした。';
        loadButton.hidden = false;
      }
    }

    form.addEventListener('submit', async event => {
      event.preventDefault();
      event.stopPropagation();
      if (!review || saving) return;
      saving = confirm.disabled = true;
      status.textContent = '日程を確定しています…';
      try {
        const result = await options.resolve(operationId, review.version, {
          erection: erection.value,
          shipping: shipping.value,
          confirmClear: confirmClear.checked,
          note: note.value,
        });
        if (result.state === '読み直し') {
          status.textContent = '台帳の日程か候補が変わりました。候補を読み直してください。';
          review = undefined;
          form.hidden = true;
          loadButton.hidden = false;
          return;
        }
        if (result.state !== '確認済') throw Error('日程の確定結果を確認できませんでした。');
        dialog.close();
        await options.onResolved(true);
      } catch (error) {
        status.textContent = error.message || '日程を確定できませんでした。';
      } finally {
        saving = confirm.disabled = false;
      }
    });
    return Object.freeze({
      open,
      sync(operations) {
        if (dialog.open && !saving && !operations.some(item => item.id === operationId)) dialog.close();
      },
    });
  }
  window.aiboWorkNotebook = Object.freeze({ create, scheduleReview });
})();
