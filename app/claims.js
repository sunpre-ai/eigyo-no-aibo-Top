// ミス・再発防止を開いた時だけ管理画面を用意する。権限はAPIでも毎回確認する。
(() => {
  let active;
  function fit() {
    if (!active?.frame.isConnected) return;
    const bottom = document.getElementById('pwa-mobile-nav')?.offsetHeight || 0;
    const y = active.frame.getBoundingClientRect().top;
    active.frame.style.height = Math.max(360, innerHeight - Math.max(0, y) - bottom - 2) + 'px';
  }
  function release() {
    if (!active) return;
    active.port?.close();
    active.observer.disconnect();
    active.frame.remove();
    active = null;
    document.body.classList.remove('claims-open');
  }
  function open(data, token) {
    if (
      !token ||
      data?.adminPreview ||
      data?.readOnlyReview ||
      data?.user?.readOnlyReview ||
      !data?.prevention?.canReview ||
      window.aiboOperations.productionRead
    ) {
      release();
      return false;
    }
    if (active?.frame.isConnected && active.token === token) return true;
    release();
    const content = document.getElementById('content');
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-scripts allow-modals allow-forms');
    frame.id = 'claim-register';
    frame.title = 'ミス・再発防止';
    frame.style.cssText = 'display:block;width:100%;border:0';
    const state = { frame, token, dirty: false };
    active = state;
    state.observer = new MutationObserver(() => {
      if (active === state && (!frame.isConnected || document.getElementById('app').hidden))
        release();
    });
    state.observer.observe(content, { childList: true });
    state.observer.observe(document.getElementById('app'), {
      attributes: true,
      attributeFilter: ['hidden'],
    });
    frame.onload = () => {
      if (active !== state) return;
      state.port?.close();
      const { port1, port2 } = new MessageChannel();
      state.port = port1;
      port1.onmessage = async ({ data: message }) => {
        if (active !== state || !frame.isConnected) return;
        if (typeof message.dirty === 'boolean') {
          state.dirty = message.dirty;
          return;
        }
        const { id, path, body } = message;
        if (!Number.isSafeInteger(id) || !['save', 'read', 'refresh', 'rework'].includes(path))
          return;
        const ops = window.aiboOperations;
        if (ops.token() !== token) {
          release();
          return;
        }
        try {
          const value =
            path === 'save'
              ? await ops.invoke('saveClaimRegister', [token, body])
              : await ops.invoke('getClaimRegister', [token, path]);
          if (active === state && ops.token() === token) port1.postMessage({ id, value });
        } catch (error) {
          port1.postMessage({ id, error: error.message || '通信状態を確認してください。' });
        }
      };
      frame.contentWindow.postMessage('claims-ready', '*', [port2]);
      fit();
    };
    frame.src = './claims.html';
    document.body.classList.add('claims-open');
    content.replaceChildren(frame);
    fit();
    return true;
  }
  window.addEventListener('resize', fit);
  window.addEventListener('aibo-session-expired', release);
  document.addEventListener(
    'click',
    (event) => {
      if (
        !active?.dirty ||
        !event.target.closest(
          '[data-tab],#notifications,[data-destination]:not([data-destination="more"])',
        )
      )
        return;
      if (!confirm('編集中の内容があります。保存せずに移動しますか？')) {
        event.preventDefault();
        event.stopImmediatePropagation();
      } else active.dirty = false;
    },
    true,
  );
  window.addEventListener('keydown', (event) => {
    if (
      active?.frame.isConnected &&
      (event.ctrlKey || event.metaKey) &&
      event.key.toLowerCase() === 'p'
    ) {
      event.preventDefault();
      active.port?.postMessage({ print: true });
    }
  });
  window.aiboClaims = { open };
})();
