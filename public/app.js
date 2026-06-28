const PRIMARY_PARENT_USERNAME = 'parent1';

const state = {
  token: localStorage.getItem('family-tracker-token') || '',
  user: null,
  entries: [],
  goals: [],
  editingId: '',
  forcePrimaryPinChange: true
};

const $ = (id) => document.getElementById(id);
const money = (value) => `$${Number(value || 0).toFixed(2)}`;
const today = new Date().toISOString().slice(0, 10);

function canManage() {
  return state.user?.role === 'parent';
}

function signedAmount(entry) {
  return entry.type === 'earn' ? Number(entry.amount) : -Number(entry.amount);
}

function currentBalance() {
  return state.entries.reduce((sum, entry) => sum + signedAmount(entry), 0);
}

async function api(path, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(path, { ...options, headers, signal: controller.signal, cache: 'no-store' });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Request failed');
    return data;
  } catch (err) {
    if (err.name === 'AbortError') throw new Error('Request timed out.');
    throw err;
  } finally {
    clearTimeout(timeout);
  }
}

function syncLoginFields() {
  $('newPinField').classList.add('hidden');
  $('confirmPinField').classList.add('hidden');
  $('loginButton').textContent = 'Log in';
}

function clearForm() {
  state.editingId = '';
  $('editEntryId').value = '';
  $('entryForm').reset();
  $('entryDate').value = today;
  $('entryType').value = 'earn';
  $('entryCategory').value = 'Chore';
  $('saveButton').textContent = 'Save entry';
  $('cancelEditButton').classList.add('hidden');
  $('entryError').textContent = '';
}

function fillForm(entry) {
  state.editingId = entry.id;
  $('editEntryId').value = entry.id;
  $('entryTitle').value = entry.title;
  $('entryAmount').value = entry.amount;
  $('entryType').value = entry.type;
  $('entryCategory').value = entry.category;
  $('entryDate').value = entry.date;
  $('entryNotes').value = entry.notes || '';
  $('saveButton').textContent = 'Update entry';
  $('cancelEditButton').classList.remove('hidden');
}

function renderGoals() {
  const balance = currentBalance();
  $('goals').innerHTML = state.goals.map(goal => {
    const pct = Math.max(0, Math.min(100, (balance / goal.target) * 100));
    return `
      <div class="goal">
        <div class="goal-top">
          <span>${goal.label}</span>
          <span>${money(balance)} / ${money(goal.target)}</span>
        </div>
        <div class="meter"><span style="width:${pct}%"></span></div>
        <div class="tiny" style="margin-top:8px;">${pct >= 100 ? 'Goal unlocked.' : `${money(goal.target - balance)} to go.`}</div>
      </div>
    `;
  }).join('');
}

function renderLedger() {
  if (!state.user) {
    $('ledgerWrap').textContent = 'Log in to view entries.';
    return;
  }
  const canEdit = canManage();
  const rows = [...state.entries].sort((a, b) => new Date(b.date) - new Date(a.date));
  $('ledgerWrap').innerHTML = `
    <table>
      <thead>
        <tr>
          <th>Date</th>
          <th>What happened</th>
          <th>Category</th>
          <th>Amount</th>
          ${canEdit ? '<th>Actions</th>' : ''}
        </tr>
      </thead>
      <tbody>
        ${rows.map(entry => `
          <tr>
            <td>${entry.date}</td>
            <td><strong>${entry.title}</strong><br><span class="tiny">${entry.notes || '—'}</span></td>
            <td><span class="pill">${entry.category}</span></td>
            <td class="${entry.type === 'earn' ? 'amount-positive' : 'amount-negative'}">${entry.type === 'earn' ? '+' : '-'}${money(entry.amount)}</td>
            ${canEdit ? `<td><div class="row-actions"><button class="secondary" data-action="edit" data-id="${entry.id}">Edit</button><button class="danger" data-action="delete" data-id="${entry.id}">Delete</button></div></td>` : ''}
          </tr>
        `).join('')}
      </tbody>
    </table>
  `;
}

function renderSummary() {
  const balance = currentBalance();
  $('balanceDisplay').textContent = money(balance);
  $('heroNote').textContent = balance >= 25 ? 'Momentum. Keep it going.' : 'Small incentives. Real leverage.';
  $('viewerLabel').textContent = state.user ? `${state.user.label} logged in` : 'Waiting for login';
  $('viewerNote').textContent = state.user
    ? (canManage() ? 'Parent access: full control.' : 'Read-only access.')
    : 'State loads after login.';
  $('authTitle').textContent = state.user ? `Logged in as ${state.user.label}` : 'Not logged in';
  $('authText').textContent = state.user
    ? (canManage() ? 'You can add, edit, and delete entries.' : 'You can view entries only.')
    : 'Log in to continue.';
  $('entryAccessNote').textContent = canManage()
    ? 'Parent access: full control.'
    : 'Only parent accounts can add, edit, or delete entries.';
  $('networkHint').textContent = `${location.origin}`;
  const shouldShowChangePin = Boolean(state.user && state.user.username === PRIMARY_PARENT_USERNAME && state.forcePrimaryPinChange);
  $('changePinCard').classList.toggle('hidden', !shouldShowChangePin);

  const disabled = !canManage();
  ['entryTitle','entryAmount','entryType','entryCategory','entryDate','entryNotes','saveButton'].forEach(id => { $(id).disabled = disabled; });
  $('cancelEditButton').disabled = disabled;
  if (disabled) clearForm();
}

async function loadSessionMeta() {
  const data = await api('/api/session', { headers: state.token ? {} : {} });
  state.forcePrimaryPinChange = Boolean(data.forcePrimaryPinChange);
  syncLoginFields();
}

async function loadState() {
  if (!state.token) {
    state.user = null;
    state.entries = [];
    state.goals = [];
    renderSummary();
    renderGoals();
    renderLedger();
    return;
  }
  try {
    const data = await api('/api/state');
    state.user = data.user;
    state.entries = data.entries;
    state.goals = data.goals;
  } catch (err) {
    if (String(err.message || '').includes('Please log in')) {
      state.token = '';
      state.user = null;
      localStorage.removeItem('family-tracker-token');
    } else {
      throw err;
    }
  }
  renderSummary();
  renderGoals();
  renderLedger();
}

$('loginForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('authError').textContent = '';
  try {
    const payload = {
      username: $('loginUser').value,
      pin: $('loginPin').value
    };
    const data = await api('/api/login', { method: 'POST', body: JSON.stringify(payload) });
    state.token = data.token;
    localStorage.setItem('family-tracker-token', state.token);
    state.forcePrimaryPinChange = Boolean(data.mustChangePin);
    $('loginPin').value = '';
    $('newPin').value = '';
    $('confirmPin').value = '';
    clearForm();
    await loadState();
  } catch (err) {
    $('authError').textContent = err.message;
  }
});

$('logoutButton').addEventListener('click', async () => {
  try {
    if (state.token) await api('/api/logout', { method: 'POST', body: JSON.stringify({}) });
  } catch (_) {}
  state.token = '';
  state.user = null;
  localStorage.removeItem('family-tracker-token');
  clearForm();
  await loadSessionMeta();
  await loadState();
});

$('loginUser').addEventListener('change', syncLoginFields);

$('changePinForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('changePinError').textContent = '';
  try {
    await api('/api/change-pin', {
      method: 'POST',
      body: JSON.stringify({
        currentPin: $('currentPinChange').value,
        newPin: $('newPinChange').value,
        confirmPin: $('confirmPinChange').value
      })
    });
    state.forcePrimaryPinChange = false;
    $('currentPinChange').value = '';
    $('newPinChange').value = '';
    $('confirmPinChange').value = '';
    renderSummary();
  } catch (err) {
    $('changePinError').textContent = err.message;
  }
});

$('entryForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('entryError').textContent = '';
  if (!canManage()) return;
  const payload = {
    title: $('entryTitle').value.trim(),
    amount: Number($('entryAmount').value),
    type: $('entryType').value,
    category: $('entryCategory').value,
    date: $('entryDate').value,
    notes: $('entryNotes').value.trim()
  };
  try {
    if (state.editingId) {
      await api(`/api/entries/${state.editingId}`, { method: 'PUT', body: JSON.stringify(payload) });
    } else {
      await api('/api/entries', { method: 'POST', body: JSON.stringify(payload) });
    }
    clearForm();
    await loadState();
  } catch (err) {
    $('entryError').textContent = err.message;
  }
});

$('cancelEditButton').addEventListener('click', () => clearForm());
$('ledgerWrap').addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-action]');
  if (!button || !canManage()) return;
  const entry = state.entries.find(item => item.id === button.dataset.id);
  if (!entry) return;
  if (button.dataset.action === 'edit') {
    fillForm(entry);
    return;
  }
  if (button.dataset.action === 'delete') {
    try {
      await api(`/api/entries/${entry.id}`, { method: 'DELETE' });
      clearForm();
      await loadState();
    } catch (err) {
      $('entryError').textContent = err.message;
    }
  }
});

window.addEventListener('error', (event) => {
  $('authError').textContent = event.message || 'App error.';
});

window.addEventListener('unhandledrejection', (event) => {
  $('authError').textContent = event.reason?.message || 'Network error.';
});

(async function init() {
  $('entryDate').value = today;
  syncLoginFields();
  clearForm();
  try {
    await loadSessionMeta();
    await loadState();
  } catch (err) {
    $('authError').textContent = err.message;
  }
})();
