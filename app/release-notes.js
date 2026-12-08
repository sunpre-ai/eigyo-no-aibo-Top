// 業務のお知らせと分け、公開済みの機能案内だけを共通書式で表示する。
(function (root) {
  'use strict';
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function available(local, remote) {
    const entries = [...local, ...remote];
    const unique = new Map(entries.map(note => [note.id, note]));
    // 相互依存を含め、どちらかの公開版に必要な記事がなければ掲載しない。
    let changed = true;
    while (changed) {
      changed = false;
      for (const [id, note] of unique) if ((note.requires || []).some(required => !unique.has(required))) { unique.delete(id); changed = true; }
    }
    return [...unique.values()].sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
  }
  function article(note) {
    return '<article class="release-note" aria-labelledby="release-' + escape(note.id.replace('/', '-')) + '"><time datetime="' + escape(note.date) + '">' + escape(note.date.replaceAll('-', '/')) + '</time>'
      + '<h3 id="release-' + escape(note.id.replace('/', '-')) + '">' + escape(note.title) + '</h3>'
      + note.changes.map(line => '<p>' + escape(line) + '</p>').join('')
      + (note.action ? '<p class="release-note-action"><strong>使い方・必要な操作</strong><br>' + escape(note.action) + '</p>' : '') + '</article>';
  }
  function mount(options) {
    let session = '', remote = [], ready = false, pending = false, failed = false, generation = 0, scheduled = false, checkedAt = 0;
    let seen;
    try { seen = new Set(JSON.parse(options.storage?.getItem('aibo-release-notes-seen') || '[]')); } catch (_) { seen = new Set(); }
    const local = options.entries;
    function reset(current) {
      if (session === current) return;
      session = current; remote = []; ready = pending = failed = scheduled = false; checkedAt = 0; generation++;
    }
    function entries() { return available(local, remote); }
    function badge() {
      const count = entries().filter(note => !seen.has(note.id)).length;
      const button = options.badge;
      button.hidden = count === 0;
      button.textContent = count ? '新着' : '';
    }
    function seenNow() {
      entries().forEach(note => seen.add(note.id));
      try { options.storage?.setItem('aibo-release-notes-seen', JSON.stringify([...seen].slice(-300))); } catch (_) { /* 保存できなくても表示は継続する。 */ }
      badge();
    }
    function html() {
      const list = entries();
      const status = failed ? '<p class="release-note-status" role="status">業務処理の更新情報を取得できませんでした。画面の更新情報は引き続き確認できます。<button type="button" data-tab="updates" data-release-retry>再試行</button></p>'
        : !ready ? '<p class="small" role="status">業務処理の更新情報も確認しています…</p>' : '';
      return '<section class="panel release-notes" aria-labelledby="release-notes-title"><h2 id="release-notes-title" tabindex="-1">更新情報</h2><p class="release-note-intro">営業の相棒の改善点や、使い方の変更をお知らせします。</p>'
        + list.map(article).join('') + (!list.length ? '<p>公開済みの更新情報はまだありません。</p>' : '') + status + '</section>';
    }
    async function load() {
      if (!session || pending || ready || failed) return;
      pending = true;
      const current = session, serial = generation;
      try {
        const value = await options.fetch(current);
        if (session !== current || serial !== generation) return;
        if (value?.schemaVersion !== 1 || !Array.isArray(value.entries) || value.entries.some(n => !n.id?.startsWith('gas/') || typeof n.date !== 'string' || typeof n.title !== 'string' || !Array.isArray(n.changes) || !Array.isArray(n.requires))) throw Error('更新情報の形式が異なります');
        remote = value.entries; ready = true;
      } catch (_) { if (session === current && serial === generation) failed = true; }
      finally {
        if (session === current && serial === generation) {
          pending = false; checkedAt = Date.now(); badge();
          if (options.active()) { options.show(html()); seenNow(); }
        }
      }
    }
    return {
      sync(current) {
        reset(current || ''); badge();
        // 初期表示を待たせず、表示後に小さな案内データだけを確認する。
        if (session && options.schedule && !pending && !scheduled && Date.now() - checkedAt > 300000) {
          scheduled = true;
          const serial = generation;
          options.schedule(() => {
            if (serial !== generation) return;
            scheduled = false;
            if (Date.now() - checkedAt <= 300000) return;
            ready = false; failed = false; void load();
          });
        }
      },
      open(current) { reset(current || ''); options.show(html()); seenNow(); void load(); },
      retry() { failed = false; ready = false; },
      clear() { reset(''); badge(); },
    };
  }
  root.aiboReleaseNotes = Object.freeze({ available, article, mount });
})(typeof window === 'undefined' ? globalThis : window);
