const STORAGE_KEY = 'leaveflow_token';

const state = {
  token: localStorage.getItem(STORAGE_KEY) || '',
  user: null,
  balance: null,
  statusFilter: ''
};

const TYPE_LABELS = { annual: 'ลาพักร้อน', sick: 'ลาป่วย', personal: 'ลากิจ' };
const STATUS_LABELS = { pending: 'รออนุมัติ', approved: 'อนุมัติแล้ว', rejected: 'ไม่อนุมัติ', cancelled: 'ยกเลิกแล้ว' };
const BASE_BAR_CLASS = { annual: 'bar-indigo', sick: 'bar-emerald', personal: 'bar-sky' };

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getInitials(fullName) {
  const parts = String(fullName || 'LF').trim().split(/\s+/);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return parts[0].slice(0, 2).toUpperCase();
}

function showToast(message, type = 'success') {
  const container = document.getElementById('toast-container');
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.textContent = message;
  container.appendChild(toast);

  setTimeout(() => {
    toast.classList.add('toast-out');
    setTimeout(() => toast.remove(), 220);
  }, 3000);
}

async function apiFetch(url, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  if (state.token) {
    headers.Authorization = `Bearer ${state.token}`;
  }
  const res = await fetch(url, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

function showFeedback(msg, isError = false) {
  const el = document.getElementById('form-feedback');
  el.textContent = msg;
  el.className = `feedback ${isError ? 'err' : 'ok'}`;
  el.classList.remove('hidden');
}

function clearFeedback() {
  const el = document.getElementById('form-feedback');
  if (!el) return;
  el.textContent = '';
  el.classList.add('hidden');
}

function renderBalance(balance) {
  for (const key of ['annual', 'sick', 'personal']) {
    const item = balance[key];
    document.getElementById(`q-${key}-rem`).textContent = item.remaining;
    document.getElementById(`q-${key}-max`).textContent = item.quota;
    document.getElementById(`q-${key}-used`).textContent = item.used;

    const pct = item.quota > 0 ? Math.max(0, Math.min(100, Math.round((item.remaining / item.quota) * 100))) : 0;
    const bar = document.getElementById(`q-${key}-bar`);
    bar.style.width = `${pct}%`;
    bar.className = 'progress-fill';
    if (item.remaining <= 0) {
      bar.classList.add('bar-danger');
    } else if (pct <= 25) {
      bar.classList.add('bar-warn');
    } else {
      bar.classList.add(BASE_BAR_CLASS[key]);
    }
  }
}

function getLocalTodayISO() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addDaysLocalISO(deltaDays) {
  const now = new Date();
  now.setDate(now.getDate() + deltaDays);
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function syncDateConstraints() {
  const typeVal = document.getElementById('leave-type').value;
  const startInput = document.getElementById('start-date');
  const endInput = document.getElementById('end-date');
  const minDate = typeVal === 'sick' ? addDaysLocalISO(-7) : getLocalTodayISO();
  startInput.min = minDate;
  endInput.min = startInput.value && startInput.value > minDate ? startInput.value : minDate;
}

function updateDaysPreview() {
  syncDateConstraints();
  const startVal = document.getElementById('start-date').value;
  const endVal = document.getElementById('end-date').value;
  const typeVal = document.getElementById('leave-type').value;
  const badge = document.getElementById('days-preview');

  if (!startVal || !endVal) {
    badge.classList.add('hidden');
    return;
  }

  const start = new Date(`${startVal}T00:00:00`);
  const end = new Date(`${endVal}T00:00:00`);
  const diffDays = Math.round((end - start) / 86400000) + 1;

  badge.classList.remove('hidden', 'is-warn');

  const todayISO = getLocalTodayISO();
  if ((typeVal === 'annual' || typeVal === 'personal') && startVal < todayISO) {
    badge.textContent = 'ลาพักร้อนและลากิจไม่สามารถยื่นย้อนหลังได้';
    badge.classList.add('is-warn');
    return;
  }
  if (typeVal === 'sick' && startVal < addDaysLocalISO(-7)) {
    badge.textContent = 'ลาป่วยย้อนหลังได้ไม่เกิน 7 วัน';
    badge.classList.add('is-warn');
    return;
  }

  if (diffDays <= 0) {
    badge.textContent = 'วันที่สิ้นสุดต้องไม่น้อยกว่าวันเริ่มลา';
    badge.classList.add('is-warn');
    return;
  }

  const rem = state.balance?.[typeVal]?.remaining;
  if (typeof rem === 'number' && diffDays > rem) {
    badge.textContent = `รวม ${diffDays} วัน (เกินโควตาคงเหลือ ${rem} วัน)`;
    badge.classList.add('is-warn');
  } else {
    badge.textContent = `รวม ${diffDays} วัน`;
  }
}

async function loadProfile() {
  const data = await apiFetch('/api/auth/me');
  state.user = data.user;
  state.balance = data.balance;

  document.getElementById('user-name').textContent = state.user.full_name;
  document.getElementById('user-dept').textContent = `${state.user.employee_code} • ${state.user.department}`;

  const roleBadge = document.getElementById('user-role-badge');
  const isMgr = state.user.role === 'manager';
  roleBadge.textContent = isMgr ? 'Manager' : 'Employee';
  roleBadge.classList.toggle('is-manager', isMgr);

  const avatar = document.getElementById('user-avatar');
  avatar.textContent = getInitials(state.user.full_name);
  avatar.className = `avatar avatar-sm ${isMgr ? 'av-emerald' : 'av-indigo'}`;

  document.getElementById('table-title').textContent =
    isMgr ? 'รายการใบลาของพนักงานทั้งหมด' : 'รายการใบลาของฉัน';

  renderBalance(state.balance);
  updateDaysPreview();
}

async function loadSummaryIfManager() {
  const panel = document.getElementById('manager-summary');
  if (!state.user || state.user.role !== 'manager') {
    panel.classList.add('hidden');
    return;
  }
  const summary = await apiFetch('/api/leaves/summary');
  panel.classList.remove('hidden');
  const container = document.getElementById('summary-pills');
  container.innerHTML = summary.by_status
    .map((s) => `<div class="pill"><strong>${escapeHtml(STATUS_LABELS[s.status] || s.status)}:</strong> ${s.request_count} รายการ (${s.total_days} วัน)</div>`)
    .join('');
}

async function loadLeaves() {
  const query = state.statusFilter ? `?status=${encodeURIComponent(state.statusFilter)}` : '';
  const { data } = await apiFetch(`/api/leaves${query}`);
  const tbody = document.getElementById('leave-tbody');
  document.getElementById('table-count').textContent = `${data.length} รายการ`;

  if (!data.length) {
    tbody.innerHTML = '<tr><td colspan="8" class="empty-row">ยังไม่มีรายการใบลาในเงื่อนไขนี้</td></tr>';
    return;
  }

  tbody.innerHTML = data.map((row) => {
    let actions = '<span style="color:#94a3b8;">—</span>';
    if (row.status === 'pending') {
      if (state.user.role === 'manager') {
        actions = `
          <div class="action-group">
            <button class="btn-sm btn-approve" data-action="approved" data-id="${row.id}">อนุมัติ</button>
            <button class="btn-sm btn-reject" data-action="rejected" data-id="${row.id}">ไม่อนุมัติ</button>
          </div>`;
      } else if (row.user_id === state.user.id) {
        actions = `<button class="btn-sm btn-cancel" data-action="cancel" data-id="${row.id}">ยกเลิก</button>`;
      }
    }

    return `
      <tr>
        <td>#${row.id}</td>
        <td><strong>${escapeHtml(row.full_name)}</strong></td>
        <td>${escapeHtml(TYPE_LABELS[row.leave_type] || row.leave_type)}</td>
        <td>${escapeHtml(row.start_date)} ถึง ${escapeHtml(row.end_date)}</td>
        <td>${row.days} วัน</td>
        <td>${escapeHtml(row.reason)}</td>
        <td><span class="status-badge st-${escapeHtml(row.status)}">${escapeHtml(STATUS_LABELS[row.status] || row.status)}</span></td>
        <td>${actions}</td>
      </tr>`;
  }).join('');
}

async function refreshAll() {
  await loadProfile();
  await Promise.all([loadLeaves(), loadSummaryIfManager()]);
}

function enterApp() {
  clearFeedback();
  document.getElementById('login-view').classList.add('hidden');
  document.getElementById('app-view').classList.remove('hidden');
}

function exitApp() {
  state.token = '';
  state.user = null;
  state.statusFilter = '';
  localStorage.removeItem(STORAGE_KEY);
  clearFeedback();
  document.querySelectorAll('.filter-pill').forEach((p) => p.classList.toggle('active', p.dataset.status === ''));
  document.getElementById('app-view').classList.add('hidden');
  document.getElementById('login-view').classList.remove('hidden');
}

async function loginWith(email, password) {
  const errEl = document.getElementById('login-error');
  errEl.classList.add('hidden');

  try {
    const res = await apiFetch('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password })
    });
    state.token = res.token;
    localStorage.setItem(STORAGE_KEY, res.token);
    enterApp();
    await refreshAll();
    showToast(`เข้าสู่ระบบสำเร็จ (${state.user.full_name})`, 'success');
  } catch (err) {
    errEl.textContent = err.message;
    errEl.classList.remove('hidden');
  }
}

document.getElementById('fill-employee').addEventListener('click', () => {
  document.getElementById('login-email').value = 'employee@leaveflow.local';
  document.getElementById('login-password').value = 'emp1234';
  loginWith('employee@leaveflow.local', 'emp1234');
});

document.getElementById('fill-manager').addEventListener('click', () => {
  document.getElementById('login-email').value = 'manager@leaveflow.local';
  document.getElementById('login-password').value = 'mgr1234';
  loginWith('manager@leaveflow.local', 'mgr1234');
});

document.getElementById('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = document.getElementById('login-email').value.trim();
  const password = document.getElementById('login-password').value;
  await loginWith(email, password);
});

document.getElementById('reset-demo-btn').addEventListener('click', async () => {
  const ok = window.confirm('ต้องการล้างใบลาที่ทดลองทั้งหมดและคืนค่าข้อมูลตัวอย่างเริ่มต้นใช่หรือไม่?');
  if (!ok) return;
  try {
    await apiFetch('/api/demo/reset', { method: 'POST' });
    clearFeedback();
    showToast('รีเซ็ตข้อมูล Demo กลับค่าเริ่มต้นแล้ว', 'success');
    await refreshAll();
  } catch (err) {
    showToast(err.message, 'error');
  }
});

document.getElementById('logout-btn').addEventListener('click', () => {
  exitApp();
  showToast('ออกจากระบบเรียบร้อยแล้ว', 'success');
});

document.getElementById('status-pills').addEventListener('click', (e) => {
  const pill = e.target.closest('.filter-pill');
  if (!pill) return;
  state.statusFilter = pill.dataset.status;
  document.querySelectorAll('.filter-pill').forEach((p) => p.classList.toggle('active', p === pill));
  loadLeaves();
});

['start-date', 'end-date', 'leave-type'].forEach((id) => {
  document.getElementById(id).addEventListener('change', updateDaysPreview);
});

document.getElementById('leave-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await apiFetch('/api/leaves', {
      method: 'POST',
      body: JSON.stringify({
        leave_type: document.getElementById('leave-type').value,
        start_date: document.getElementById('start-date').value,
        end_date: document.getElementById('end-date').value,
        reason: document.getElementById('leave-reason').value.trim()
      })
    });
    e.target.reset();
    document.getElementById('days-preview').classList.add('hidden');
    showFeedback('ส่งคำขอลาลงฐานข้อมูลเรียบร้อยแล้ว', false);
    showToast('ส่งคำขอลาเรียบร้อยแล้ว', 'success');
    await refreshAll();
  } catch (err) {
    showFeedback(`ไม่สำเร็จ: ${err.message}`, true);
    showToast(err.message, 'error');
  }
});

document.getElementById('leave-tbody').addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-action]');
  if (!btn) return;
  const id = btn.dataset.id;
  const action = btn.dataset.action;

  try {
    if (action === 'cancel') {
      await apiFetch(`/api/leaves/${id}`, { method: 'DELETE' });
      showToast(`ยกเลิกใบลา #${id} แล้ว`, 'success');
    } else {
      await apiFetch(`/api/leaves/${id}/decision`, {
        method: 'PATCH',
        body: JSON.stringify({ decision: action, review_note: action === 'approved' ? 'อนุมัติผ่านระบบ' : 'ไม่อนุมัติ' })
      });
      showToast(action === 'approved' ? `อนุมัติใบลา #${id} แล้ว` : `ไม่อนุมัติใบลา #${id} แล้ว`, 'success');
    }
    await refreshAll();
  } catch (err) {
    showToast(err.message, 'error');
  }
});

// Auto-restore session if token exists
syncDateConstraints();
(async () => {
  if (state.token) {
    try {
      enterApp();
      await refreshAll();
    } catch {
      exitApp();
    }
  }
})();
