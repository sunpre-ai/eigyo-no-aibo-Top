// 両リポジトリ共通。利用者向け記事の書式と、PR差分の記載漏れを検証する。
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const configPath = 'release-notes/config.json';
const git = (...args) => execFileSync('git', ['-c', 'core.quotepath=false', ...args], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
export function validateNote(note, repository) {
  const fail = message => { throw Error('更新情報：' + message); };
  const allowed = ['id', 'date', 'title', 'changes', 'action', 'requires', 'files', 'skipReason'];
  if (!note || typeof note !== 'object' || Array.isArray(note) || Object.keys(note).some(k => !allowed.includes(k))) fail('未定義の項目があります。「対象」や担当者名は掲載しません');
  if (!new RegExp('^' + repository + '/[a-z0-9][a-z0-9-]{3,79}$').test(note.id || '')) fail('一意のIDを指定してください');
  if (!Array.isArray(note.files) || !note.files.length || new Set(note.files).size !== note.files.length || note.files.some(f => typeof f !== 'string' || !f || f.startsWith('/') || f.includes('..') || f.includes('\\') || /[\r\n*]/.test(f))) fail('変更ファイルは重複のない相対パスで列挙してください');
  const text = (value, max, label) => {
    if (typeof value !== 'string' || !value.trim() || value !== value.trim() || value.length > max || /[<>\r\n]|https?:|[\w.+-]+@[\w.-]+|\b(?:PR|API|GAS|PWA|GitHub|SHA|commit|pull request)\b/i.test(value)) fail(label + 'を短い利用者向けの日本語で記載してください。開発用語・HTML・URL・メールは掲載しません');
  };
  if (note.skipReason !== undefined) {
    if (Object.keys(note).some(k => !['id', 'files', 'skipReason'].includes(k))) fail('掲載不要の理由と記事を混在させないでください');
    if (typeof note.skipReason !== 'string' || note.skipReason.trim().length < 12 || note.skipReason.length > 300) fail('掲載不要の具体的な理由を12文字以上で記載してください');
    return;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(note.date || '') || !Number.isFinite(Date.parse(note.date + 'T00:00:00Z')) || new Date(note.date + 'T00:00:00Z').toISOString().slice(0, 10) !== note.date) fail('実在する掲載日を指定してください');
  text(note.title, 60, '見出し');
  if (!Array.isArray(note.changes) || !note.changes.length || note.changes.length > 4) fail('変更内容は1〜4行にまとめてください');
  note.changes.forEach(line => text(line, 160, '変更内容'));
  if (note.action !== undefined && note.action !== '') text(note.action, 160, '必要な操作');
  if (!Array.isArray(note.requires) || new Set(note.requires).size !== note.requires.length || note.requires.some(id => !/^(top|gas)\/[a-z0-9][a-z0-9-]{3,79}$/.test(id) || id === note.id)) fail('公開待ちの関連更新IDが不正です');
}
export function publicNote(note) {
  if (note.skipReason !== undefined) return null;
  return { id: note.id, date: note.date, title: note.title, changes: note.changes, action: note.action || '', requires: note.requires };
}
export function verifyCoverage(files, newNotes, generated) {
  const newFiles = new Set(newNotes.map(note => 'release-notes/entries/' + note.id.split('/')[1] + '.json'));
  const changed = files.filter(file => !newFiles.has(file) && file !== generated);
  const covered = new Set(newNotes.flatMap(note => note.files));
  const missing = changed.filter(file => !covered.has(file));
  if (missing.length) throw Error('更新情報または掲載不要理由がない変更です：' + missing.join(', '));
  const changedSet = new Set(files);
  for (const note of newNotes) if (note.files.some(file => !changedSet.has(file))) throw Error('更新情報に今回変更していないファイルが含まれています：' + note.id);
}
export function generatedSource(repository, notes) {
  const data = JSON.stringify({ schemaVersion: 1, entries: notes.map(publicNote).filter(Boolean) }, null, 2);
  return repository === 'top'
    ? '// 自動生成。release-notes/entries を編集し、生成コマンドを実行してください。\nwindow.AIBO_RELEASE_NOTES = ' + data + ';\n'
    : '// 自動生成。公開された版に含まれる案内だけを返す読み取り専用データ。\nfunction pwaReleaseNotesData_() {\n  // prettier-ignore\n  return ' + data + ';\n}\n';
}
export function checkRepository(command = 'check', base) {
  const config = JSON.parse(fs.readFileSync(path.join(root, configPath), 'utf8'));
  if (!['top', 'gas'].includes(config.repository)) throw Error('更新情報のリポジトリ設定が不正です');
  const generated = config.repository === 'top' ? 'app/release-notes-data.js' : 'src/PwaReleaseNotesData.gs';
  const dir = path.join(root, 'release-notes/entries');
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort();
  const notes = files.map(file => {
    const note = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
    validateNote(note, config.repository);
    if (note.id.split('/')[1] + '.json' !== file) throw Error('更新情報のIDとファイル名を一致させてください');
    return note;
  });
  const ids = new Set(notes.map(n => n.id));
  if (ids.size !== notes.length) throw Error('更新情報のIDが重複しています');
  for (const note of notes.filter(n => !n.skipReason)) for (const id of note.requires) {
    if (id.startsWith(config.repository + '/') && !notes.some(n => n.id === id && !n.skipReason)) throw Error('関連する更新情報がありません：' + id);
  }
  // 同一リポジトリ内の循環依存は、永久に非表示になるため拒否する。
  function visit(id, ancestors = new Set()) {
    if (ancestors.has(id)) throw Error('更新情報の公開条件が循環しています：' + id);
    const note = notes.find(n => n.id === id);
    if (!note?.requires) return;
    for (const next of note.requires.filter(x => x.startsWith(config.repository + '/'))) visit(next, new Set([...ancestors, id]));
  }
  notes.forEach(n => visit(n.id));
  const source = generatedSource(config.repository, notes);
  if (command === 'build') fs.writeFileSync(path.join(root, generated), source);
  else if (fs.readFileSync(path.join(root, generated), 'utf8').replaceAll('\r\n', '\n') !== source) throw Error('更新情報の生成結果が古くなっています：node scripts/release-notes.mjs build');
  if (base) {
    if (!/^[a-f0-9]{40}$/.test(base)) throw Error('更新情報の比較元SHAが不正です');
    const changed = git('diff', '--name-only', '--no-renames', base, 'HEAD').split('\n').filter(Boolean);
    const added = git('diff', '--name-only', '--diff-filter=A', base, 'HEAD').split('\n');
    const fresh = notes.filter(n => added.includes('release-notes/entries/' + n.id.split('/')[1] + '.json'));
    verifyCoverage(changed, fresh, generated);
  }
  console.log('更新情報の書式・生成結果' + (base ? '・差分の記載漏れ' : '') + 'を確認しました。');
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const command = process.argv[2] || 'check';
    if (!['build', 'check'].includes(command)) throw Error('buildまたはcheckを指定してください');
    let base = process.argv.find(x => x.startsWith('--base='))?.slice(7);
    if (!base && process.env.GITHUB_EVENT_PATH) {
      const event = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
      base = event.pull_request?.base?.sha || (/^[a-f0-9]{40}$/.test(event.before || '') && !/^0+$/.test(event.before) ? event.before : undefined);
      // 作業ブランチではPR全体を比較する。同じPR内の追加修正に別記事を要求しない。
      if (process.env.GITHUB_EVENT_NAME === 'push' && process.env.GITHUB_REF !== 'refs/heads/main') base = git('merge-base', 'origin/main', 'HEAD');
      if (process.env.GITHUB_EVENT_NAME === 'pull_request' && !base) throw Error('PRの比較元を確認できません');
    }
    checkRepository(command, base);
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
