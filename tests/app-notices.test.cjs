const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

const html = readFileSync('app/index.html', 'utf8');
const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);

function loadFunction(context, name, next) {
  const start = html.indexOf('function ' + name + '(');
  const end = html.indexOf('\nfunction ' + next + '(', start);
  assert.ok(start >= 0 && end > start);
  vm.runInContext(html.slice(start, end), context);
}

test('お知らせカードは確認ボタンを更新しても文言を保ち、確認済みは再操作できない', () => {
  const button = { dataset: { notificationRead: 'sample' }, setAttribute() {}, removeAttribute() {} };
  const pending = new Map();
  const data = { user: { name: '架空の担当者' } };
  const context = vm.createContext({
    escape, data, busy: false, previewSelection: null, notificationReadState: () => ({ pending }),
    document: { querySelectorAll: () => [button] },
  });
  vm.runInContext(html.match(/^const notificationReadLabel=.*;$/m)[0], context);
  loadFunction(context, 'notificationItem', 'notificationPage');
  loadFunction(context, 'updateNotificationReadButtons', 'refreshNotificationPanel');
  const item = { id: 'sample', unread: true, subject: '日程変更', body: '架空の現場\n上棟日：1日 → 2日\n第一出荷日：<確認>' };

  const card = context.notificationItem(item);
  assert.match(card, /notification-project">架空の現場/);
  assert.match(card, /notification-fact">上棟日：1日 → 2日/);
  assert.match(card, /&lt;確認&gt;/);
  assert.match(card, />確認済みにする<\/button>/);
  context.updateNotificationReadButtons();
  assert.equal(button.textContent, '確認済みにする');
  assert.equal(button.disabled, false);

  pending.set(item.id, true);
  context.updateNotificationReadButtons();
  assert.equal(button.textContent, '保存中…');
  assert.equal(button.disabled, true);
  assert.doesNotMatch(context.notificationItem({ ...item, unread: false }), /data-notification-read/);
});

test('本日の上棟物件は同じ案件IDを一件にまとめ、同名でも別IDなら表示する', () => {
  const today = '2026-11-30';
  const first = { id: 'sample-a', source: 'データ', outcome: '受注', erection: today, site: '架空の現場' };
  const second = { ...first, id: 'sample-b' };
  const projects = [first, { ...first }, second, { ...first, id: 'sample-c', cancelled: true }];
  const context = vm.createContext({
    escape, role: 'CAD', data: { today, sharedTodayErections: projects },
    accessibleProjects: () => [first], erectionControl: () => '',
  });
  loadFunction(context, 'todayErections', 'refreshTodayErections');
  const section = context.todayErections([]);
  assert.match(section, /erection-count">2件/);
  assert.deepEqual(Array.from(section.matchAll(/data-today-erection="([^"]+)"/g), (match) => match[1]), ['sample-a', 'sample-b']);
  assert.match(section, /data-case="sample-a"/);
  assert.doesNotMatch(section, /data-case="sample-b"/);
});
