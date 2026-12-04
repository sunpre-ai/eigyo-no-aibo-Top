/* 更新ページはサービスワーカーの画面キャッシュに含めず、ネットワークから取得する。 */
(function () {
  'use strict';
  const expected = document.querySelector('meta[name="aibo-screen-version"]').content;
  const status = document.querySelector('#status'), retry = document.querySelector('#retry');
  const pause = () => new Promise(resolve => setTimeout(resolve, 200));
  function version(worker) {
    if (!worker) return Promise.resolve('');
    return new Promise(resolve => {
      const channel = new MessageChannel();
      const finish = value => { clearTimeout(timer); channel.port1.close(); resolve(value); };
      const timer = setTimeout(() => finish(''), 1000);
      channel.port1.onmessage = event => finish(event.data);
      worker.postMessage('aibo-screen-version', [channel.port2]);
    });
  }
  async function update() {
    retry.hidden = true;
    status.removeAttribute('data-error');
    status.textContent = '最新版の画面を確認しています…';
    let timeout, stopped = false;
    try {
      if (!('serviceWorker' in navigator)) throw new Error('このブラウザでは画面更新を利用できません。');
      await Promise.race([
        (async () => {
          const registration = await navigator.serviceWorker.register('./service-worker.js', { updateViaCache: 'none' });
          await registration.update();
          // 資材のインストール完了と、実際にこのタブを制御する版を確認する。
          while (!stopped) {
            if (await version(registration.waiting) === expected && !stopped) {
              status.textContent = '最新版を開いています…';
              registration.waiting?.postMessage('activate');
            }
            if (await version(navigator.serviceWorker.controller) === expected && !stopped) return;
            await pause();
          }
        })(),
        new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('最新版の取得が完了しませんでした。通信状況を確認してください。')), 45000); }),
      ]);
      location.replace('./');
    } catch (error) {
      status.textContent = '画面を更新できませんでした。' + error.message + ' 元の入力画面はそのままです。';
      status.setAttribute('data-error', '');
      retry.hidden = false;
    } finally { stopped = true; clearTimeout(timeout); }
  }
  retry.addEventListener('click', update);
  update();
})();
