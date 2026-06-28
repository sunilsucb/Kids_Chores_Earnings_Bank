const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { URL } = require('url');
const querystring = require('querystring');

const HOST = process.env.HOST || '0.0.0.0';
const PORT = Number(process.env.PORT || 3087);
const DATA_DIR = path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'tracker-data.json');
const EXAMPLE_DATA_FILE = path.join(DATA_DIR, 'tracker-data.example.json');

function ensureDataFile() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DATA_FILE)) {
    if (fs.existsSync(EXAMPLE_DATA_FILE)) {
      fs.copyFileSync(EXAMPLE_DATA_FILE, DATA_FILE);
      return;
    }
    const fallback = {
      users: {
        parent1: { pin: '1111', role: 'parent', label: 'Parent 1' },
        parent2: { pin: '2222', role: 'parent', label: 'Parent 2' },
        child1: { pin: '3333', role: 'child', label: 'Child 1' },
        child2: { pin: '4444', role: 'child', label: 'Child 2' }
      },
      security: { forcePrimaryParentPinChange: true },
      entries: [
        {
          id: crypto.randomUUID(),
          title: '1-mile walk + found a new plant',
          amount: 5,
          type: 'earn',
          category: 'Curiosity',
          date: new Date().toISOString().slice(0, 10),
          notes: 'Seed entry for demo purposes.'
        }
      ],
      sessions: {}
    };
    fs.writeFileSync(DATA_FILE, JSON.stringify(fallback, null, 2));
  }
}

function loadData() {
  ensureDataFile();
  return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
}

function saveData(data) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2));
}

function getAccounts(data) {
  return Object.entries(data.users || {}).map(([username, info]) => ({ username, ...info }));
}

function getPrimaryParent(data) {
  const accounts = getAccounts(data);
  return accounts.find((account) => account.role === 'parent') || accounts[0] || null;
}

function shouldForcePrimaryPinChange(data) {
  return Boolean(data?.security?.forcePrimaryParentPinChange ?? data?.security?.sunilMustChangePin);
}

function clearPrimaryPinChange(data) {
  if (!data.security) data.security = {};
  data.security.forcePrimaryParentPinChange = false;
  if ('sunilMustChangePin' in data.security) data.security.sunilMustChangePin = false;
}

function demoPinsText(accounts) {
  return accounts.map((account) => `${account.label} ${account.pin}`).join(', ');
}

function parseCookies(req) {
  const raw = req.headers.cookie || '';
  return Object.fromEntries(raw.split(';').map(part => part.trim()).filter(Boolean).map(part => {
    const idx = part.indexOf('=');
    return [part.slice(0, idx), decodeURIComponent(part.slice(idx + 1))];
  }));
}

function getSessionUser(req, data) {
  const cookies = parseCookies(req);
  const token = cookies.session;
  if (!token) return null;
  const username = data.sessions[token];
  if (!username) return null;
  const user = data.users[username];
  if (!user) return null;
  return { username, ...user, token };
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', chunk => {
      raw += chunk;
      if (raw.length > 1_000_000) {
        reject(new Error('Body too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      const type = req.headers['content-type'] || '';
      try {
        if (type.includes('application/json')) return resolve(JSON.parse(raw));
        if (type.includes('application/x-www-form-urlencoded')) return resolve(querystring.parse(raw));
        return resolve({ raw });
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function escapeHtml(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function money(value) {
  return `$${Number(value || 0).toFixed(2)}`;
}

function signedAmount(entry) {
  return entry.type === 'earn' ? Number(entry.amount) : -Number(entry.amount);
}

function balance(entries) {
  return entries.reduce((sum, entry) => sum + signedAmount(entry), 0);
}

function goalsHtml(entries) {
  const current = balance(entries);
  const goals = [
    { label: 'Lego set', target: 25 },
    { label: 'Nintendo game', target: 60 },
    { label: 'Big savings goal', target: 100 }
  ];
  return goals.map(goal => {
    const pct = Math.max(0, Math.min(100, (current / goal.target) * 100));
    return `
      <div class="goal">
        <div class="goal-top"><span>${goal.label}</span><span>${money(current)} / ${money(goal.target)}</span></div>
        <div class="meter"><span style="width:${pct}%"></span></div>
        <div class="tiny" style="margin-top:8px;">${pct >= 100 ? 'Goal unlocked.' : `${money(goal.target - current)} to go.`}</div>
      </div>`;
  }).join('');
}

function pageTemplate({ user, entries, accounts, message = '', error = '', editEntry = null, showChangePin = false, primaryParentLabel = 'Primary parent' }) {
  const canManage = user && user.role === 'parent';
  const current = balance(entries);
  const sorted = [...entries].sort((a, b) => new Date(b.date) - new Date(a.date));
  const today = new Date().toISOString().slice(0, 10);
  const loginOptions = accounts.map((account) => `<option value="${escapeHtml(account.username)}">${escapeHtml(account.label)}</option>`).join('');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>AM/AZ Bank</title>
<style>
:root{--bg:#f4f7ff;--panel:#fff;--panel2:#eef3ff;--text:#162033;--muted:#667590;--accent:#4f7cff;--accent2:#7b4dff;--good:#149660;--bad:#c64545;--border:rgba(22,32,51,.08);--shadow:0 14px 36px rgba(43,64,137,.12)}*{box-sizing:border-box}body{margin:0;font-family:Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:linear-gradient(180deg,#eef3ff 0%,#f9fbff 100%);color:var(--text)}.wrap{max-width:1120px;margin:0 auto;padding:24px}.card{background:var(--panel);border:1px solid var(--border);border-radius:24px;box-shadow:var(--shadow)}.hero{padding:28px;display:grid;grid-template-columns:1.35fr .95fr;gap:18px;margin-bottom:20px}h1,h2,h3,p{margin:0}h1{font-size:34px;margin-bottom:10px}.sub{color:var(--muted);max-width:700px}.chips{display:flex;flex-wrap:wrap;gap:10px;margin-top:14px}.chip{padding:9px 12px;border-radius:999px;background:var(--panel2);color:#38508a;font-size:13px;font-weight:700}.balance-box{border-radius:22px;padding:22px;color:#fff;background:linear-gradient(135deg,var(--accent) 0%,var(--accent2) 100%);min-height:180px;display:flex;flex-direction:column;justify-content:space-between}.eyebrow{font-size:12px;text-transform:uppercase;letter-spacing:.08em;opacity:.85;font-weight:800}.balance{font-size:54px;font-weight:800;margin:8px 0}.grid{display:grid;grid-template-columns:.95fr 1.35fr;gap:20px}.panel{padding:20px}.panel h2{font-size:19px;margin-bottom:14px}.box{margin-top:16px;padding:14px;border-radius:18px;background:#f7f9ff;border:1px solid var(--border)}.row{display:flex;gap:12px;justify-content:space-between;align-items:end;flex-wrap:wrap}.field{display:grid;gap:6px}.field.min{min-width:150px}label{font-size:13px;font-weight:700;color:#31415f}input,select,textarea,button{font:inherit}input,select,textarea{width:100%;border:1px solid rgba(49,65,95,.14);background:#fff;color:var(--text);border-radius:14px;padding:12px 14px}textarea{min-height:88px;resize:vertical}.row-2{display:grid;grid-template-columns:1fr 1fr;gap:12px}button{appearance:none;border:0;border-radius:14px;padding:12px 16px;cursor:pointer;background:var(--accent);color:#fff;font-weight:800;box-shadow:0 10px 24px rgba(79,124,255,.24)}button.secondary{background:#e8eeff;color:#27417d;box-shadow:none}button.danger{background:#ffe8e8;color:#9b1c1c;box-shadow:none}.actions,.row-actions{display:flex;gap:10px;flex-wrap:wrap}.row-actions button{padding:8px 10px;border-radius:10px;font-size:12px;box-shadow:none}.tiny{font-size:12px;color:var(--muted)}.goal{border:1px solid var(--border);background:var(--panel2);border-radius:18px;padding:14px;margin-bottom:10px}.goal-top{display:flex;justify-content:space-between;gap:10px;margin-bottom:8px;font-weight:700}.meter{width:100%;height:10px;background:rgba(79,124,255,.12);border-radius:999px;overflow:hidden}.meter span{display:block;height:100%;background:linear-gradient(90deg,#4f7cff,#7c4dff)}table{width:100%;border-collapse:collapse;margin-top:8px}th,td{text-align:left;padding:12px 10px;border-bottom:1px solid rgba(23,32,51,.08);vertical-align:top;font-size:14px}th{font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:var(--muted)}.pill{display:inline-flex;padding:6px 10px;border-radius:999px;background:var(--panel2);color:#415888;font-size:12px;font-weight:700}.amount-positive{color:var(--good);font-weight:800}.amount-negative{color:var(--bad);font-weight:800}.msg{padding:12px 14px;border-radius:14px;margin-top:12px;font-weight:700}.msg.ok{background:#e9fff3;color:#0d7a47}.msg.err{background:#fff0f0;color:#a22}.muted{opacity:.7}@media (max-width:920px){.hero,.grid,.row-2{grid-template-columns:1fr}.balance{font-size:44px}}
</style>
</head>
<body>
<div class="wrap">
  <section class="card hero">
    <div>
      <h1>AM/AZ Bank</h1>
      <p class="sub">Shared on your home network. Parent accounts can manage entries. Child accounts can log in and view only.</p>
      <div class="chips">
        <div class="chip">LAN shared</div>
        <div class="chip">Parent accounts = full control</div>
        <div class="chip">Child accounts = read-only</div>
        <div class="chip">Seeded with $5</div>
      </div>
      <div class="box">
        ${user ? `
          <div class="row">
            <div><strong>Logged in as ${escapeHtml(user.label)}</strong><div class="tiny">${canManage ? 'Parent access: full control.' : 'Read-only access.'}</div></div>
            <form method="POST" action="/logout"><button type="submit" class="secondary">Log out</button></form>
          </div>
        ` : `
          <form method="POST" action="/login" class="row">
            <div class="field min">
              <label>User</label>
              <select name="username">
                ${loginOptions}
              </select>
            </div>
            <div class="field min">
              <label>PIN</label>
              <input type="password" name="pin" placeholder="Enter PIN" />
            </div>
            <div class="actions"><button type="submit">Log in</button></div>
          </form>
          <div class="tiny" style="margin-top:10px;">Default demo PINs: ${escapeHtml(demoPinsText(accounts))}.</div>
        `}
        ${message ? `<div class="msg ok">${escapeHtml(message)}</div>` : ''}
        ${error ? `<div class="msg err">${escapeHtml(error)}</div>` : ''}
      </div>
      ${showChangePin ? `
      <div class="box">
        <div style="margin-bottom:10px;"><strong>Change ${escapeHtml(primaryParentLabel)} PIN</strong><div class="tiny">Replace the default demo PIN now.</div></div>
        <form method="POST" action="/change-pin" class="row">
          <div class="field min"><label>Current PIN</label><input type="password" name="currentPin" /></div>
          <div class="field min"><label>New PIN</label><input type="password" name="newPin" /></div>
          <div class="field min"><label>Confirm new PIN</label><input type="password" name="confirmPin" /></div>
          <div class="actions"><button type="submit">Change PIN</button></div>
        </form>
      </div>` : ''}
    </div>
    <div class="balance-box">
      <div>
        <div class="eyebrow">Current balance</div>
        <div class="balance">${money(current)}</div>
        <div>${current >= 25 ? 'Momentum. Keep it going.' : 'Small incentives. Real leverage.'}</div>
      </div>
      <div class="tiny" style="color:rgba(255,255,255,.9)">Open this from another device on your network using your Mac's LAN IP and port ${PORT}.</div>
    </div>
  </section>

  <div class="grid">
    <section class="card panel">
      <h2>${editEntry ? 'Edit entry' : 'Add entry'}</h2>
      <div class="tiny">${canManage ? 'Parent access: full control.' : 'Only parent accounts can add, edit, or delete entries.'}</div>
      ${canManage ? `
      <form method="POST" action="${editEntry ? `/entries/${editEntry.id}/update` : '/entries'}">
        <div class="field"><label>What happened?</label><input name="title" value="${escapeHtml(editEntry?.title || '')}" required /></div>
        <div class="row-2">
          <div class="field"><label>Amount ($)</label><input name="amount" type="number" step="0.01" value="${escapeHtml(editEntry?.amount || '')}" required /></div>
          <div class="field"><label>Type</label>
            <select name="type">
              ${['earn','penalty','spend'].map(type => `<option value="${type}" ${editEntry?.type === type ? 'selected' : ''}>${type === 'earn' ? 'Earn' : type === 'penalty' ? 'Negative earning' : 'Spend'}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="row-2">
          <div class="field"><label>Category</label>
            <select name="category">
              ${['Chore','Learning','Kindness','Exercise','Responsibility','Curiosity','Bad behavior','Bad language','Missed reading','Spending'].map(cat => `<option ${editEntry?.category === cat ? 'selected' : ''}>${cat}</option>`).join('')}
            </select>
          </div>
          <div class="field"><label>Date</label><input name="date" type="date" value="${escapeHtml(editEntry?.date || today)}" required /></div>
        </div>
        <div class="field"><label>Notes</label><textarea name="notes">${escapeHtml(editEntry?.notes || '')}</textarea></div>
        <div class="actions"><button type="submit">${editEntry ? 'Update entry' : 'Save entry'}</button>${editEntry ? '<a href="/" style="align-self:center;color:#27417d;font-weight:700;text-decoration:none">Cancel</a>' : ''}</div>
      </form>` : '<div class="box muted">Read-only mode.</div>'}
    </section>

    <section class="card panel">
      ${goalsHtml(entries)}
      <h2 style="margin-top:20px;">Ledger</h2>
      ${user ? `
      <table>
        <thead><tr><th>Date</th><th>What happened</th><th>Category</th><th>Amount</th>${canManage ? '<th>Actions</th>' : ''}</tr></thead>
        <tbody>
          ${sorted.map(entry => `
            <tr>
              <td>${escapeHtml(entry.date)}</td>
              <td><strong>${escapeHtml(entry.title)}</strong><br><span class="tiny">${escapeHtml(entry.notes || '—')}</span></td>
              <td><span class="pill">${escapeHtml(entry.category)}</span></td>
              <td class="${entry.type === 'earn' ? 'amount-positive' : 'amount-negative'}">${entry.type === 'earn' ? '+' : '-'}${money(entry.amount)}</td>
              ${canManage ? `<td><div class="row-actions"><a href="/?edit=${entry.id}" style="text-decoration:none"><button type="button" class="secondary">Edit</button></a><form method="POST" action="/entries/${entry.id}/delete" onsubmit="return confirm('Delete this entry?')"><button type="submit" class="danger">Delete</button></form></div></td>` : ''}
            </tr>`).join('')}
        </tbody>
      </table>` : '<div class="box muted">Log in to view entries.</div>'}
    </section>
  </div>
</div>
</body>
</html>`;
}

function redirect(res, location, cookie) {
  const headers = { Location: location, 'Cache-Control': 'no-store' };
  if (cookie) headers['Set-Cookie'] = cookie;
  res.writeHead(302, headers);
  res.end();
}

function sendHtml(res, html) {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(html);
}

function renderHome(req, res, data, user, params = {}) {
  const editId = params.edit || new URL(req.url, `http://${req.headers.host}`).searchParams.get('edit');
  const editEntry = user && user.role === 'parent' && editId ? data.entries.find(entry => entry.id === editId) : null;
  const primaryParent = getPrimaryParent(data);
  sendHtml(res, pageTemplate({
    user,
    entries: data.entries,
    accounts: getAccounts(data),
    message: params.message,
    error: params.error,
    editEntry,
    showChangePin: Boolean(primaryParent && user && user.username === primaryParent.username && shouldForcePrimaryPinChange(data)),
    primaryParentLabel: primaryParent?.label || 'Primary parent'
  }));
}

function requireParent(user, res, data, req) {
  if (!user || user.role !== 'parent') {
    renderHome(req, res, data, user, { error: 'Parent access required.' });
    return false;
  }
  return true;
}

const server = http.createServer(async (req, res) => {
  const data = loadData();
  const user = getSessionUser(req, data);
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  try {
    if (req.method === 'GET' && url.pathname === '/') {
      return renderHome(req, res, data, user);
    }

    if (req.method === 'POST' && url.pathname === '/login') {
      const body = await parseBody(req);
      const username = String(body.username || '').trim().toLowerCase();
      const pin = String(body.pin || '');
      const target = data.users[username];
      if (!target || target.pin !== pin) return renderHome(req, res, data, null, { error: 'Wrong PIN.' });
      const token = crypto.randomUUID();
      data.sessions[token] = username;
      saveData(data);
      return redirect(res, '/', `session=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax`);
    }

    if (req.method === 'POST' && url.pathname === '/logout') {
      if (user?.token) delete data.sessions[user.token];
      saveData(data);
      return redirect(res, '/', 'session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax');
    }

    if (req.method === 'POST' && url.pathname === '/change-pin') {
      if (!user) return renderHome(req, res, data, null, { error: 'Please log in.' });
      const body = await parseBody(req);
      const currentPin = String(body.currentPin || '');
      const newPin = String(body.newPin || '');
      const confirmPin = String(body.confirmPin || '');
      const target = data.users[user.username];
      const primaryParent = getPrimaryParent(data);
      if (!target || target.pin !== currentPin) return renderHome(req, res, data, user, { error: 'Current PIN is wrong.' });
      if (newPin.length < 4) return renderHome(req, res, data, user, { error: 'New PIN must be at least 4 characters.' });
      if (newPin !== confirmPin) return renderHome(req, res, data, user, { error: 'New PINs do not match.' });
      target.pin = newPin;
      if (primaryParent && user.username === primaryParent.username) clearPrimaryPinChange(data);
      saveData(data);
      return renderHome(req, res, data, user, { message: 'PIN changed.' });
    }

    if (req.method === 'POST' && url.pathname === '/entries') {
      if (!requireParent(user, res, data, req)) return;
      const body = await parseBody(req);
      const entry = {
        id: crypto.randomUUID(),
        title: String(body.title || '').trim(),
        amount: Number(body.amount || 0),
        type: String(body.type || 'earn'),
        category: String(body.category || 'Chore'),
        date: String(body.date || '').slice(0, 10),
        notes: String(body.notes || '').trim()
      };
      if (!entry.title || !entry.amount || entry.amount <= 0 || !entry.date) return renderHome(req, res, data, user, { error: 'Missing required fields.' });
      data.entries.push(entry);
      saveData(data);
      return redirect(res, '/');
    }

    const updateMatch = url.pathname.match(/^\/entries\/([^/]+)\/update$/);
    if (req.method === 'POST' && updateMatch) {
      if (!requireParent(user, res, data, req)) return;
      const body = await parseBody(req);
      const entry = data.entries.find(item => item.id === updateMatch[1]);
      if (!entry) return renderHome(req, res, data, user, { error: 'Entry not found.' });
      entry.title = String(body.title || '').trim();
      entry.amount = Number(body.amount || 0);
      entry.type = String(body.type || 'earn');
      entry.category = String(body.category || 'Chore');
      entry.date = String(body.date || '').slice(0, 10);
      entry.notes = String(body.notes || '').trim();
      if (!entry.title || !entry.amount || entry.amount <= 0 || !entry.date) return renderHome(req, res, data, user, { error: 'Missing required fields.', edit: entry.id });
      saveData(data);
      return redirect(res, '/');
    }

    const deleteMatch = url.pathname.match(/^\/entries\/([^/]+)\/delete$/);
    if (req.method === 'POST' && deleteMatch) {
      if (!requireParent(user, res, data, req)) return;
      data.entries = data.entries.filter(item => item.id !== deleteMatch[1]);
      saveData(data);
      return redirect(res, '/');
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end('Not found');
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(`Server error: ${err.message}`);
  }
});

server.listen(PORT, HOST, () => {
  console.log(`AM/AZ Bank running on http://${HOST}:${PORT}`);
});
