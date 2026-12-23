const express = require('express');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = 3000;
const DB = path.join(__dirname, 'data.json');

app.use(express.json({ limit: '5mb' }));
app.use(express.static(path.join(__dirname, 'public')));

function load() {
  try { return JSON.parse(fs.readFileSync(DB, 'utf8')); }
  catch { return { users: [], attendance: [] }; }
}
function save(db) { fs.writeFileSync(DB, JSON.stringify(db, null, 2)); }

// 授業時間などの設定（初期値：90分）。先生が画面から変更できる
const SETTINGS = path.join(__dirname, 'settings.json');
function loadSettings() {
  try {
    const s = JSON.parse(fs.readFileSync(SETTINGS, 'utf8'));
    if (s.periodMinutes >= 1 && s.periodMinutes <= 600) return { periodMinutes: Math.round(s.periodMinutes) };
  } catch {}
  return { periodMinutes: 90 };
}
function saveSettings(s) { fs.writeFileSync(SETTINGS, JSON.stringify(s, null, 2)); }

app.get('/api/settings', (req, res) => res.json(loadSettings()));

app.post('/api/settings', (req, res) => {
  const m = Math.round(Number(req.body.periodMinutes));
  if (!m || m < 1 || m > 600) return res.status(400).json({ error: 'invalid periodMinutes' });
  const s = { periodMinutes: m };
  saveSettings(s);
  res.json(s);
});
const genId = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);

// 起動時：古い打刻レコードにIDが無ければ付ける（編集・削除のため）
(function migrate() {
  const db = load();
  let changed = false;
  (db.attendance || []).forEach(a => { if (!a.id) { a.id = genId('A'); changed = true; } });
  if (changed) save(db);
})();

app.get('/api/users', (req, res) => res.json(load().users));

app.get('/api/users/:id', (req, res) => {
  const u = load().users.find(u => u.id === req.params.id);
  u ? res.json(u) : res.status(404).json({ error: 'not found' });
});

app.post('/api/users', (req, res) => {
  const { descriptors, descriptor, photo } = req.body;
  const name = String(req.body.name || '').trim().slice(0, 100);   // 名前は自由（重複もOK、IDは別に自動発行）
  const list = Array.isArray(descriptors) ? descriptors : (Array.isArray(descriptor) ? [descriptor] : []);
  if (!name || !list.length || list.length > 10 || list.some(d => !Array.isArray(d) || d.length !== 128))
    return res.status(400).json({ error: 'invalid data' });
  const db = load();
  const id = genId('U');
  const user = { id, name, descriptors: list, photo, createdAt: new Date().toISOString() };
  db.users.push(user);
  save(db);
  res.json(user);
});

app.delete('/api/users/:id', (req, res) => {
  const db = load();
  db.users = db.users.filter(u => u.id !== req.params.id);
  save(db);
  res.json({ ok: true });
});

app.get('/api/attendance', (req, res) => {
  const db = load();
  const rows = db.attendance.map(a => ({
    ...a, name: (db.users.find(u => u.id === a.userId) || {}).name || '(deleted)'
  }));
  res.json(rows.reverse());
});

app.post('/api/attendance', (req, res) => {
  const { userId, type: reqType, manual, reason } = req.body;
  const db = load();
  if (!db.users.find(u => u.id === userId)) return res.status(404).json({ error: 'no user' });
  const mine = db.attendance.filter(a => a.userId === userId);
  const last = mine[mine.length - 1];
  if (last) {
    const since = Date.now() - new Date(last.time).getTime();
    if (manual) {
      // 手動打刻は先生の上書きとして許可（誤タップ防止の30秒だけ維持）
      if (since < 30000) return res.json({ ...last, duplicate: true });
    } else {
      // 授業時間（設定分）以内の再打刻は「出席済み」として記録しない
      const periodMin = loadSettings().periodMinutes;
      const periodMs = periodMin * 60000;
      if (since < periodMs) {
        return res.json({ ...last, duplicate: true, periodMinutes: periodMin, remainMin: Math.ceil((periodMs - since) / 60000) });
      }
    }
  }
  // 手動打刻で種別が指定された場合はそれを使う。それ以外は従来どおり自動切替
  let type;
  if (manual && (reqType === 'in' || reqType === 'out')) {
    type = reqType;
  } else {
    // 同じ日に「出勤」済みなら「退勤」、それ以外は「出勤」
    const sameDay = last && new Date(last.time).toDateString() === new Date().toDateString();
    type = last && last.type === 'in' && sameDay ? 'out' : 'in';
  }
  const rec = { id: genId('A'), userId, type, time: new Date().toISOString() };
  if (manual) {
    rec.manual = true;
    if (reason) rec.reason = String(reason).slice(0, 200);
  }
  db.attendance.push(rec);
  save(db);
  res.json(rec);
});

// 打刻の修正（出勤⇔退勤の切替）
app.put('/api/attendance/:id', (req, res) => {
  const db = load();
  const rec = db.attendance.find(a => a.id === req.params.id);
  if (!rec) return res.status(404).json({ error: 'not found' });
  if (req.body.type === 'in' || req.body.type === 'out') rec.type = req.body.type;
  rec.edited = true;
  save(db);
  res.json(rec);
});

// 打刻の削除
app.delete('/api/attendance/:id', (req, res) => {
  const db = load();
  db.attendance = db.attendance.filter(a => a.id !== req.params.id);
  save(db);
  res.json({ ok: true });
});

app.listen(PORT, () => console.log(`http://localhost:${PORT}`));
