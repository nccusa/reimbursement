'use strict';
/*
 * 國立政治大學學生會｜財務部線上報帳與核銷系統（前端）
 *
 * 這個檔案是公開的：裡面只有 Supabase 的專案網址和「可公開的 publishable key」，
 * 沒有任何密碼或私鑰。資料能不能讀寫，全部由資料庫的權限規則（RLS）和後端函式決定。
 */

const SUPABASE_URL = 'https://elcphnjrswnclggxjlbd.supabase.co';
const SUPABASE_KEY = 'sb_publishable_kULscWLJwcFp4rNsN-0YVg_bp7OLCRK';
const API_URL = `${SUPABASE_URL}/functions/v1/rb-api`;

const WEEKDAY_NAMES = ['週日', '週一', '週二', '週三', '週四', '週五', '週六'];
const DEPARTMENTS = ['會長', '副會長', '研學會', '秘書部', '財務部', '公關部', '權益部', '活動部', '學術部', '社團部', '國際事務部', '會計單位', '選委會', '學生議會', '評委會'];
const EMAIL_STATUS = {
  pending_approval: { text: '待核准', cls: 'bg-amber-100 text-amber-900' },
  approved: { text: '排隊中', cls: 'bg-amber-100 text-amber-900' },
  sending: { text: '寄送中', cls: 'bg-sky-100 text-sky-900' },
  sent: { text: '✓ 已寄出', cls: 'bg-emerald-100 text-emerald-900' },
  failed: { text: '✗ 寄送失敗', cls: 'bg-red-100 text-red-900' },
  blocked: { text: '已擋下', cls: 'bg-red-100 text-red-900' },
  cancelled: { text: '已取消', cls: 'bg-slate-200 text-slate-600' },
};
const EMAIL_TYPE = {
  record_submitted: '送出報帳確認信',
  record_cancelled: '取消報帳通知',
  password_reset: '忘記密碼安全驗證碼',
  summary: '財務部報帳總表彙整',
  test: '系統測試信',
};

const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, storageKey: 'nccusa-reimbursement-auth' },
});

const state = {
  portal: 'user',
  settings: null,
  profile: null,
  myRecords: [],
  taken: [],
  admin: { records: [], users: [], emails: [], emailsLeft: null, loaded: false },
  pending: { cancelId: null, deleteRecordId: null, deleteUserId: null, setPasswordUserId: null, resetEmail: '' },
};

// ==================== 小工具 ====================
function $(id) { return document.getElementById(id); }

function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// 全形轉半形、去頭尾空白、連續空白縮成一個（和資料庫的 rb_clean_text 一樣）
function cleanText(v) {
  return String(v ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim();
}

function hasBadChars(s) {
  return /[<>\u0000-\u001f\u007f]/.test(s);
}

function hhmm(t) { return String(t || '').slice(0, 5); }

function money(n) { return Number(n || 0).toLocaleString('en-US'); }

function formatDateYMD(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function weekdayOf(ymd) {
  return WEEKDAY_NAMES[new Date(ymd + 'T00:00:00').getDay()] || '';
}

function formatTs(ts) {
  if (!ts) return '';
  return new Date(ts).toLocaleString('sv-SE', { timeZone: 'Asia/Taipei' }).slice(0, 16);
}

function friendlyError(err) {
  const msg = (err && (err.message || err.error_description || err.error)) || String(err || '');
  if (/Invalid login credentials/i.test(msg)) return '信箱或密碼不正確';
  if (/Failed to fetch|NetworkError|Load failed/i.test(msg)) return '無法連線到伺服器，請檢查網路後再試';
  if (/JWT|session|token/i.test(msg) && /expired|invalid|missing/i.test(msg)) return '登入已失效，請重新登入';
  if (/rate limit|too many/i.test(msg)) return '嘗試次數太多，請稍後再試';
  if (/violates check constraint/i.test(msg)) return '資料格式不正確，請檢查欄位內容';
  if (/permission denied|row-level security/i.test(msg)) return '沒有權限執行這個操作';
  if (/should be different from the old password/i.test(msg)) return '新密碼不能和舊密碼相同';
  if (/Password should be at least/i.test(msg)) return '密碼至少需要 8 個字元';
  return msg || '發生錯誤，請稍後再試';
}

async function callApi(action, payload = {}) {
  const { data } = await sb.auth.getSession();
  const token = data?.session?.access_token;
  const res = await fetch(API_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${token || SUPABASE_KEY}`,
    },
    body: JSON.stringify({ action, ...payload }),
  });
  let body = {};
  try { body = await res.json(); } catch (_) { /* ignore */ }
  if (!res.ok) throw new Error(body.error || `系統錯誤（${res.status}）`);
  return body;
}

async function fetchAll(makeQuery) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await makeQuery().range(from, from + 999);
    if (error) throw error;
    out.push(...data);
    if (data.length < 1000) break;
  }
  return out;
}

async function withBusy(btn, fn) {
  if (btn && btn.disabled) return;
  if (btn) btn.disabled = true;
  try {
    return await fn();
  } finally {
    if (btn) btn.disabled = false;
  }
}

function showToast(message, type = 'info') {
  const container = $('toast-container');
  if (!container) return;
  const colors = {
    success: 'bg-navy-900 text-white border-emerald-500/60',
    error: 'bg-red-950 text-red-100 border-red-500/60',
    warning: 'bg-amber-950 text-amber-100 border-amber-500/60',
    info: 'bg-navy-800 text-slate-100 border-slate-500/60',
  };
  const toast = document.createElement('div');
  toast.className = `pointer-events-auto rounded-xl border px-4 py-3 text-xs sm:text-sm font-medium shadow-lg fade-in ${colors[type] || colors.info}`;
  toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
  toast.textContent = message;
  container.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transition = 'opacity 0.25s ease';
    setTimeout(() => toast.remove(), 260);
  }, type === 'error' ? 6000 : 3600);
}

function openModal(id) {
  const m = $(id);
  m.classList.remove('hidden');
  m.classList.add('flex');
  const first = m.querySelector('input:not([type=hidden]), textarea, button');
  if (first) setTimeout(() => first.focus(), 30);
}

function closeModal(id) {
  const m = $(id);
  m.classList.add('hidden');
  m.classList.remove('flex');
}

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  document.querySelectorAll('[role="dialog"].flex').forEach((m) => closeModal(m.id));
});

function openConfirm({ title, html, okText = '確認', danger = false, onOk }) {
  $('confirm-title').textContent = title;
  $('confirm-body').innerHTML = html;
  const ok = $('confirm-ok-btn');
  ok.textContent = okText;
  ok.className = `px-5 py-2 rounded-xl text-white text-xs font-bold shadow-sm cursor-pointer disabled:opacity-60 ${danger ? 'bg-red-900 hover:bg-red-800' : 'bg-navy-900 hover:bg-navy-800'}`;
  ok.onclick = () => withBusy(ok, async () => {
    try {
      await onOk();
      closeModal('confirm-modal');
    } catch (err) {
      showToast(friendlyError(err), 'error');
    }
  });
  openModal('confirm-modal');
}

function setConnection(ok, text) {
  $('cloud-sync-dot').className = `w-2 h-2 rounded-full ${ok ? 'bg-emerald-400' : 'bg-red-400'}`;
  $('cloud-sync-text').textContent = text;
}

function fillDepartmentSelect(select, { placeholder, allLabel } = {}) {
  select.innerHTML = '';
  if (placeholder) select.add(new Option(placeholder, ''));
  if (allLabel) select.add(new Option(allLabel, 'ALL'));
  DEPARTMENTS.forEach((d) => select.add(new Option(d, d)));
}

// ==================== 設定與時鐘 ====================
async function loadSettings() {
  const { data, error } = await sb.from('rb_settings').select('*').eq('id', 1).single();
  if (error) throw error;
  ['regular_start', 'regular_end', 'special_start', 'special_end'].forEach((k) => { data[k] = hhmm(data[k]); });
  state.settings = data;
  return data;
}

function updateClockUI() {
  const now = new Date();
  $('sim-clock-display').textContent =
    `${formatDateYMD(now)} (${WEEKDAY_NAMES[now.getDay()]}) ${now.toTimeString().slice(0, 8)}`;
}

function renderSettingsText() {
  const s = state.settings;
  if (!s) return;
  $('header-semester-badge').textContent = s.semester_name;
  $('header-semester-badge').classList.add('sm:inline-block');
  $('auth-semester-title').textContent = `${s.semester_name} 報帳時段公告`;
  $('auth-schedule-desc').innerHTML =
    `學期截止日：<strong class="text-navy-900">${esc(s.end_date.replace(/-/g, '/'))}</strong>｜報帳時段：<strong class="text-navy-900">每${esc(WEEKDAY_NAMES[Number(s.regular_day)])} ${esc(s.regular_start)} - ${esc(s.regular_end)}</strong>`;
}

// ==================== 登入狀態 ====================
async function loadProfile() {
  const { data: { user } } = await sb.auth.getUser();
  if (!user) {
    state.profile = null;
    return null;
  }
  const { data, error } = await sb.from('rb_profiles').select('*').eq('id', user.id).maybeSingle();
  if (error) throw error;
  state.profile = data || null;
  return state.profile;
}

function updateHeaderUserPill() {
  const pill = $('current-user-pill');
  const logoutBtn = $('logout-btn');
  const p = state.profile;
  if (p) {
    pill.textContent = state.portal === 'admin' && p.is_admin
      ? `財務部管理員｜${p.full_name}`
      : `${p.department}｜${p.position} ${p.full_name}`;
    pill.classList.remove('hidden');
    logoutBtn.classList.remove('hidden');
  } else {
    pill.classList.add('hidden');
    logoutBtn.classList.add('hidden');
  }
}

async function switchPortalMode(mode) {
  state.portal = mode === 'admin' ? 'admin' : 'user';
  const isAdmin = state.portal === 'admin';
  try {
    history.replaceState(null, '', isAdmin ? '#admin' : location.pathname + location.search);
  } catch (_) { /* ignore */ }

  $('user-portal-container').classList.toggle('hidden', isAdmin);
  $('admin-portal-container').classList.toggle('hidden', !isAdmin);
  const on = 'px-3 py-1 rounded-lg text-xs font-bold bg-slate-200 text-navy-950 shadow-sm transition cursor-pointer';
  const off = 'px-3 py-1 rounded-lg text-xs font-semibold text-slate-300 hover:text-white transition cursor-pointer';
  $('portal-switch-admin').className = isAdmin ? on : off;
  $('portal-switch-user').className = isAdmin ? off : on;
  $('header-logo-badge').textContent = isAdmin ? '管' : '財';
  $('header-main-title').textContent = isAdmin ? '國立政治大學學生會｜財務部管理後台' : '國立政治大學學生會｜財務部報帳系統';
  $('header-sub-title').textContent = isAdmin
    ? 'NCCUSA Department of Finance ・ 內部核銷審查與系統管理後台'
    : 'NCCUSA Department of Finance ・ 線上報帳預約與核銷管理平台';

  if (isAdmin) {
    if (state.profile && state.profile.is_admin) {
      $('admin-auth-section').classList.add('hidden');
      $('admin-dashboard').classList.remove('hidden');
      loadSettingsToForm();
      await loadAdminData();
    } else {
      $('admin-dashboard').classList.add('hidden');
      $('admin-auth-section').classList.remove('hidden');
      const notice = $('admin-auth-notice');
      if (state.profile) {
        notice.textContent = `目前登入的帳號（${state.profile.full_name}）沒有財務部管理權限；請改用管理員帳號登入。`;
        notice.classList.remove('hidden');
      } else {
        notice.classList.add('hidden');
      }
    }
  } else if (state.profile) {
    $('auth-section').classList.add('hidden');
    $('member-dashboard').classList.remove('hidden');
    await refreshMemberDashboard();
  } else {
    $('member-dashboard').classList.add('hidden');
    $('auth-section').classList.remove('hidden');
  }
  updateHeaderUserPill();
}

async function handleGlobalLogout() {
  await sb.auth.signOut({ scope: 'local' });
  state.profile = null;
  state.myRecords = [];
  state.admin = { records: [], users: [], emails: [], emailsLeft: null, loaded: false };
  $('login-password').value = '';
  $('admin-pass-input').value = '';
  await switchPortalMode(state.portal);
  showToast('已登出系統', 'info');
}

async function refreshAll(showMessage = false) {
  try {
    await loadSettings();
    renderSettingsText();
    if (state.profile) await loadProfile();
    if (state.portal === 'admin' && state.profile?.is_admin) {
      await loadAdminData();
    } else if (state.portal === 'user' && state.profile) {
      await refreshMemberDashboard();
    }
    setConnection(true, '雲端資料庫已連線');
    if (showMessage) showToast('已載入最新資料', 'success');
  } catch (err) {
    setConnection(false, '連線失敗，點擊重試');
    if (showMessage) showToast(friendlyError(err), 'error');
  }
}

// ==================== 前台：登入、註冊、密碼 ====================
function switchAuthTab(tab) {
  const on = 'flex-1 py-3.5 text-sm font-bold text-navy-900 border-b-2 border-navy-900 bg-slate-50 transition cursor-pointer';
  const off = 'flex-1 py-3.5 text-sm font-semibold text-slate-500 hover:text-navy-900 transition cursor-pointer';
  const isLogin = tab === 'login';
  $('tab-member-login').className = isLogin ? on : off;
  $('tab-member-register').className = isLogin ? off : on;
  $('form-member-login').classList.toggle('hidden', !isLogin);
  $('form-member-register').classList.toggle('hidden', isLogin);
  if (!isLogin) loadTakenPositions();
}

async function loadTakenPositions() {
  try {
    const { data, error } = await sb.rpc('rb_taken_positions');
    if (error) throw error;
    state.taken = data || [];
  } catch (_) {
    state.taken = [];
  }
  onRegisterDepartmentChange();
}

function takenCount(dept, pos) {
  const row = state.taken.find((t) => t.department === dept && t.position === pos);
  return row ? Number(row.taken) : 0;
}

function onRegisterDepartmentChange() {
  const dept = $('reg-department').value;
  const posEl = $('reg-position');
  const prev = posEl.value;
  posEl.innerHTML = '';
  if (!dept) {
    posEl.add(new Option('請先選擇部門 / 單位', ''));
    return;
  }
  let positions;
  if (dept === '會長') positions = [['會長', 1]];
  else if (dept === '副會長') positions = [['副會長', 2]];
  else if (dept === '學生議會') positions = [['議長', 1], ['副議長', 1], ['議員', 0]];
  else if (dept === '評委會') positions = [['主席', 1], ['副主席', 1], ['委員', 0]];
  else if (dept === '選委會') positions = [['主委', 1], ['副主委', 1], ['委員', 0]];
  else positions = [['部長', 1], ['次長', 1], ['部員', 0]];

  let firstEnabled = '';
  positions.forEach(([pos, limit]) => {
    const used = limit ? takenCount(dept, pos) : 0;
    const full = limit > 0 && used >= limit;
    let label = pos;
    if (full) label = `${pos}（已額滿・限 ${limit} 名）`;
    else if (limit > 1) label = `${pos}（剩餘 ${limit - used} 名）`;
    const opt = new Option(label, pos);
    opt.disabled = full;
    posEl.add(opt);
    if (!full && !firstEnabled) firstEnabled = pos;
  });
  const stillOk = positions.some(([pos]) => pos === prev) && !posEl.querySelector(`option[value="${CSS.escape(prev)}"]`)?.disabled;
  posEl.value = stillOk ? prev : firstEnabled;
}

async function handleMemberLogin(e) {
  e.preventDefault();
  const btn = e.submitter || e.target.querySelector('button[type=submit]');
  await withBusy(btn, async () => {
    const email = cleanText($('login-email').value).replace(/\s/g, '').toLowerCase();
    const password = $('login-password').value;
    const { error } = await sb.auth.signInWithPassword({ email, password });
    if (error) {
      showToast(friendlyError(error), 'error');
      return;
    }
    const prof = await loadProfile().catch(() => null);
    if (!prof) {
      await sb.auth.signOut({ scope: 'local' });
      showToast('這個帳號不是報帳系統的帳號，請先建立報帳帳號', 'error');
      return;
    }
    $('login-password').value = '';
    await switchPortalMode('user');
    showToast(`歡迎回來，${prof.department} ${prof.full_name}！`, 'success');
  });
}

async function handleMemberRegister(e) {
  e.preventDefault();
  const btn = e.submitter || e.target.querySelector('button[type=submit]');
  await withBusy(btn, async () => {
    const department = $('reg-department').value;
    const position = $('reg-position').value;
    const fullName = cleanText($('reg-fullname').value);
    const email = cleanText($('reg-email').value).replace(/\s/g, '').toLowerCase();
    const password = $('reg-password').value;
    const confirm = $('reg-password-confirm').value;

    if (!department || !position) return showToast('請完整選擇部門與職位', 'error');
    if (fullName.length < 1 || fullName.length > 30 || hasBadChars(fullName)) {
      return showToast('姓名格式不正確（1～30 字，不能包含 < 或 >）', 'error');
    }
    if (password.length < 8) return showToast('密碼至少需要 8 個字元', 'error');
    if (password !== confirm) return showToast('兩次輸入的密碼不一致', 'error');

    try {
      await callApi('register', { fullName, email, password, department, position });
    } catch (err) {
      showToast(friendlyError(err), 'error');
      loadTakenPositions();
      return;
    }
    const { error } = await sb.auth.signInWithPassword({ email, password });
    if (error) {
      showToast('帳號已建立，請用剛剛的信箱和密碼登入', 'success');
      switchAuthTab('login');
      $('login-email').value = email;
      return;
    }
    await loadProfile();
    ['reg-fullname', 'reg-email', 'reg-password', 'reg-password-confirm'].forEach((id) => { $(id).value = ''; });
    await switchPortalMode('user');
    showToast('報帳帳號已建立並自動登入！之後用常用信箱和密碼登入', 'success');
  });
}

function openForgotPasswordModal() {
  ['forgot-email-input', 'reset-token-input', 'reset-new-password', 'reset-confirm-password'].forEach((id) => { $(id).value = ''; });
  $('forgot-email-input').value = cleanText($('login-email').value);
  $('forgot-step-1').classList.remove('hidden');
  $('forgot-step-2').classList.add('hidden');
  openModal('forgot-password-modal');
}

async function sendPasswordResetEmail() {
  await withBusy($('forgot-send-btn'), async () => {
    const email = cleanText($('forgot-email-input').value).replace(/\s/g, '').toLowerCase();
    if (!email) return showToast('請輸入註冊時填寫的電子信箱', 'error');
    try {
      const res = await callApi('reset-request', { email });
      state.pending.resetEmail = email;
      $('reset-target-email').textContent = email;
      $('forgot-step-1').classList.add('hidden');
      $('forgot-step-2').classList.remove('hidden');
      showToast(res.message || '已送出驗證碼寄送要求', 'success');
    } catch (err) {
      showToast(friendlyError(err), 'error');
    }
  });
}

async function confirmPasswordReset() {
  await withBusy($('forgot-confirm-btn'), async () => {
    const code = cleanText($('reset-token-input').value).replace(/\s/g, '');
    const newPassword = $('reset-new-password').value;
    if (!/^[0-9]{6}$/.test(code)) return showToast('請輸入信件中的 6 位數驗證碼', 'error');
    if (newPassword.length < 8) return showToast('新密碼至少需要 8 個字元', 'error');
    if (newPassword !== $('reset-confirm-password').value) return showToast('兩次輸入的新密碼不一致', 'error');
    try {
      await callApi('reset-confirm', { email: state.pending.resetEmail, code, newPassword });
      closeModal('forgot-password-modal');
      $('login-email').value = state.pending.resetEmail;
      $('login-password').value = '';
      showToast('密碼重設成功！請使用新密碼登入', 'success');
    } catch (err) {
      showToast(friendlyError(err), 'error');
    }
  });
}

function openChangePasswordModal() {
  $('change-new-password').value = '';
  $('change-confirm-password').value = '';
  openModal('change-password-modal');
}

async function confirmChangePassword() {
  await withBusy($('change-password-btn'), async () => {
    const pw = $('change-new-password').value;
    if (pw.length < 8) return showToast('新密碼至少需要 8 個字元', 'error');
    if (pw !== $('change-confirm-password').value) return showToast('兩次輸入的新密碼不一致', 'error');
    const { error } = await sb.auth.updateUser({ password: pw });
    if (error) return showToast(friendlyError(error), 'error');
    closeModal('change-password-modal');
    showToast('密碼已更新！下次請用新密碼登入', 'success');
  });
}

// ==================== 前台：報帳日期、送出、取消 ====================
function getAvailableReimbursementDates() {
  const s = state.settings;
  const p = state.profile;
  if (!s || !p) return [];
  const now = new Date();
  const start = new Date(s.start_date + 'T00:00:00');
  const end = new Date(s.end_date + 'T23:59:59');
  const regularDay = Number(s.regular_day);
  const specialDay = Number(s.special_day);
  const results = [];
  for (const cursor = new Date(start); cursor <= end; cursor.setDate(cursor.getDate() + 1)) {
    const dow = cursor.getDay();
    let startTime = null;
    let endTime = null;
    if (dow === regularDay) {
      startTime = s.regular_start; endTime = s.regular_end;
    } else if (p.can_special && dow === specialDay) {
      startTime = s.special_start; endTime = s.special_end;
    } else {
      continue;
    }
    // 每週日 23:59 截止次週的報帳登記
    const cutoff = new Date(cursor);
    cutoff.setDate(cursor.getDate() - dow);
    cutoff.setHours(23, 59, 59, 999);
    if (now <= cutoff) {
      results.push({ date: formatDateYMD(cursor), weekday: WEEKDAY_NAMES[dow], startTime, endTime, cutoff });
    }
  }
  return results;
}

async function refreshMemberDashboard() {
  const p = state.profile;
  if (!p) return;
  $('mem-card-info').textContent = `${p.department}｜${p.position} ${p.full_name}`;
  $('mem-card-email').textContent = p.email || '-';
  if (!$('f-payee').value) $('f-payee').value = p.full_name;
  if (!$('f-department').dataset.touched) $('f-department').value = p.department;

  const dates = getAvailableReimbursementDates();
  const select = $('f-date');
  const prev = select.value;
  select.innerHTML = '';
  if (dates.length === 0) {
    select.add(new Option('本學期目前無可登記之報帳日', ''));
    $('mem-available-dates-summary').textContent = '目前無開放日期';
    $('mem-deadline-countdown').textContent = '本學期開放登記時段已結束，若有特殊需求請聯繫財務部。';
  } else {
    dates.forEach((d) => {
      const opt = new Option(`${d.date} (${d.weekday}) ${d.startTime} - ${d.endTime}`, d.date);
      opt.dataset.start = d.startTime;
      opt.dataset.end = d.endTime;
      select.add(opt);
    });
    if (dates.some((d) => d.date === prev)) select.value = prev;
    $('mem-available-dates-summary').textContent = `最近開放：${dates[0].date} (${dates[0].weekday})，共 ${dates.length} 個時段可選`;
    $('mem-deadline-countdown').textContent = `最近場次（${dates[0].date}）將於 ${formatDateYMD(dates[0].cutoff)} 23:59 截止登記。`;
    onReimbursementDateChange();
  }
  await loadMyRecords();
}

function onReimbursementDateChange() {
  const select = $('f-date');
  const opt = select.options[select.selectedIndex];
  if (!opt || !opt.dataset.start) return;
  const timeInput = $('f-time');
  timeInput.min = opt.dataset.start;
  timeInput.max = opt.dataset.end;
  if (!timeInput.value || timeInput.value < opt.dataset.start || timeInput.value > opt.dataset.end) {
    timeInput.value = opt.dataset.start;
  }
  $('f-time-hint').textContent = `限定時段：${opt.dataset.start} - ${opt.dataset.end}`;
}

function handleCategoryBoxInput(el, idx) {
  let val = el.value.normalize('NFKC').toUpperCase();
  val = idx === 2 ? val.replace(/[^0-9R]/g, '') : val.replace(/[^0-9]/g, '');
  if (idx === 2 && val.includes('R')) val = 'R';
  el.value = val.slice(0, 2);
  if ((el.value.length >= 2 || el.value === 'R') && idx < 4) {
    const next = $(`f-cat-${idx + 1}`);
    if (next) next.focus();
  }
}

function handleCategoryBoxKeydown(e, idx) {
  if (e.key === 'Backspace' && e.target.value === '' && idx > 1) {
    const prev = $(`f-cat-${idx - 1}`);
    if (prev) prev.focus();
  }
}

function resetReimbursementForm() {
  ['f-cat-1', 'f-cat-2', 'f-cat-3', 'f-cat-4', 'f-account-name', 'f-amount'].forEach((id) => { $(id).value = ''; });
  if (state.profile) {
    $('f-payee').value = state.profile.full_name;
    $('f-department').value = state.profile.department;
    delete $('f-department').dataset.touched;
  }
  document.querySelector('input[name="f-flow-type"][value="支出"]').checked = true;
  $('f-method').value = '預先登記';
  onReimbursementDateChange();
}

async function handleReimbursementSubmit(e) {
  e.preventDefault();
  if (!state.profile) return;
  await withBusy($('submit-reimbursement-btn'), async () => {
    const select = $('f-date');
    const opt = select.options[select.selectedIndex];
    if (!select.value || !opt || !opt.dataset.start) return showToast('目前無可選擇的報帳日期', 'error');
    const arrival = $('f-time').value;
    if (!arrival || arrival < opt.dataset.start || arrival > opt.dataset.end) {
      return showToast(`到達時間必須介於 ${opt.dataset.start} 至 ${opt.dataset.end} 之間`, 'error');
    }
    const cats = [1, 2, 3, 4].map((i) => $(`f-cat-${i}`).value.normalize('NFKC').toUpperCase().trim());
    const catOk = /^[0-9]{1,2}$/.test(cats[0]) && /^([0-9]{1,2}|R)$/.test(cats[1]) && /^[0-9]{1,2}$/.test(cats[2]) && /^[0-9]{1,2}$/.test(cats[3]);
    if (!catOk) return showToast('類款科目格式不正確：每格 1～2 位數字，第 2 格可填 R', 'error');
    const payee = cleanText($('f-payee').value);
    if (payee.length < 1 || payee.length > 30 || hasBadChars(payee)) {
      return showToast('實際領錢人姓名格式不正確（1～30 字，不能包含 < 或 >）', 'error');
    }
    const accountName = cleanText($('f-account-name').value);
    if (accountName.length < 1 || accountName.length > 60 || hasBadChars(accountName)) {
      return showToast('科目名稱格式不正確（1～60 字，不能包含 < 或 >）', 'error');
    }
    const amount = Number($('f-amount').value);
    if (!Number.isInteger(amount) || amount < 1 || amount > 10000000) {
      return showToast('報帳金額需為 1～10,000,000 的整數', 'error');
    }

    const { data, error } = await sb.rpc('rb_submit_record', {
      p_date: select.value,
      p_time: arrival,
      p_payee: payee,
      p_department: $('f-department').value,
      p_category_code: cats.join('-'),
      p_account_name: accountName,
      p_flow_type: document.querySelector('input[name="f-flow-type"]:checked').value,
      p_method: $('f-method').value,
      p_amount: amount,
    });
    if (error) return showToast(friendlyError(error), 'error');

    callApi('kick').catch(() => {});
    ['f-cat-1', 'f-cat-2', 'f-cat-3', 'f-cat-4', 'f-account-name', 'f-amount'].forEach((id) => { $(id).value = ''; });
    showToast(`報帳登記已送出（單號 ${data.id}），確認信會寄到 ${state.profile.email}`, 'success');
    await loadMyRecords();
  });
}

async function loadMyRecords() {
  if (!state.profile) return;
  try {
    state.myRecords = await fetchAll(() => sb.from('rb_records').select('*')
      .eq('submitter_id', state.profile.id).order('created_at', { ascending: false }));
    renderMyRecords();
    setConnection(true, '雲端資料庫已連線');
  } catch (err) {
    setConnection(false, '連線失敗，點擊重試');
  }
}

function renderMyRecords() {
  const tbody = $('my-records-tbody');
  const list = state.myRecords;
  $('my-records-count').textContent = `${list.length} 筆紀錄`;
  if (list.length === 0) {
    tbody.innerHTML = '<tr><td colspan="9" class="py-8 text-center text-slate-400 text-xs">您目前尚未送出任何報帳紀錄</td></tr>';
    return;
  }
  tbody.innerHTML = list.map((r) => {
    const actual = r.actual_amount !== null && r.actual_amount !== undefined
      ? `NT$ ${money(r.actual_amount)}`
      : '<span class="text-slate-400 font-normal">尚未核定</span>';
    let status;
    if (r.is_cancelled) status = '<span class="px-2.5 py-1 rounded-full text-xs font-bold bg-slate-200 text-slate-600">已取消（無效）</span>';
    else if (r.is_completed) status = '<span class="px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-900">✓ 已完成報帳</span>';
    else status = '<span class="px-2.5 py-1 rounded-full text-xs font-bold bg-amber-100 text-amber-900">待現場核銷</span>';
    const cancelBtn = !r.is_cancelled && !r.is_completed
      ? `<button type="button" data-id="${esc(r.id)}" onclick="openCancelModal(this.dataset.id)"
          class="px-3 py-1 rounded-lg bg-red-50 hover:bg-red-900 text-red-800 hover:text-white border border-red-200 text-xs font-bold transition cursor-pointer">取消報帳</button>`
      : '<span class="text-xs text-slate-400">-</span>';
    return `
      <tr class="${r.is_cancelled ? 'bg-slate-100/70 text-slate-400' : 'hover:bg-slate-50'}">
        <td class="py-3 px-4 font-semibold">${esc(r.reimbursement_date)} (${esc(weekdayOf(r.reimbursement_date))})<div class="text-xs font-mono text-slate-400 font-normal">${esc(r.id)}</div></td>
        <td class="py-3 px-4 font-mono text-xs">${esc(hhmm(r.arrival_time))}</td>
        <td class="py-3 px-4">${esc(r.payee)}</td>
        <td class="py-3 px-4">
          <div class="font-semibold text-navy-900">${esc(r.department)}｜<span class="font-mono">${esc(r.category_code)}</span></div>
          <div class="text-xs text-slate-500">${esc(r.account_name)}</div>
        </td>
        <td class="py-3 px-4 text-xs">${esc(r.flow_type)} / ${esc(r.method)}</td>
        <td class="py-3 px-4 text-right font-mono font-semibold">NT$ ${money(r.amount)}</td>
        <td class="py-3 px-4 text-right font-mono font-bold bg-slate-50">${actual}</td>
        <td class="py-3 px-4 text-center bg-slate-50">${status}</td>
        <td class="py-3 px-4 text-center">${cancelBtn}</td>
      </tr>`;
  }).join('');
}

function openCancelModal(recordId) {
  const r = state.myRecords.find((x) => x.id === recordId);
  if (!r) return;
  state.pending.cancelId = recordId;
  $('cancel-reason-input').value = '';
  $('cancel-record-summary').innerHTML = `
    <div><strong>報帳單號：</strong>${esc(r.id)}</div>
    <div><strong>報帳日期：</strong>${esc(r.reimbursement_date)} ${esc(hhmm(r.arrival_time))}</div>
    <div><strong>科目與金額：</strong>[${esc(r.category_code)}] ${esc(r.account_name)}（NT$ ${money(r.amount)}）</div>`;
  openModal('cancel-modal');
}

async function confirmCancelRecord() {
  const id = state.pending.cancelId;
  if (!id) return;
  await withBusy($('cancel-confirm-btn'), async () => {
    const reason = cleanText($('cancel-reason-input').value);
    if (hasBadChars(reason)) return showToast('取消原因不能包含 < 或 >', 'error');
    const { error } = await sb.rpc('rb_cancel_record', { p_id: id, p_reason: reason });
    if (error) return showToast(friendlyError(error), 'error');
    callApi('kick').catch(() => {});
    closeModal('cancel-modal');
    state.pending.cancelId = null;
    showToast(`已取消單號 ${id}，系統會寄信通知財務部與您`, 'warning');
    await loadMyRecords();
  });
}

// ==================== 後台：登入與分頁 ====================
async function handleAdminLogin(e) {
  e.preventDefault();
  const btn = e.submitter || e.target.querySelector('button[type=submit]');
  await withBusy(btn, async () => {
    const email = cleanText($('admin-email-input').value).replace(/\s/g, '').toLowerCase();
    const password = $('admin-pass-input').value;
    const { error } = await sb.auth.signInWithPassword({ email, password });
    if (error) return showToast(friendlyError(error), 'error');
    const prof = await loadProfile().catch(() => null);
    if (!prof || !prof.is_admin) {
      await sb.auth.signOut({ scope: 'local' });
      state.profile = null;
      updateHeaderUserPill();
      return showToast('這個帳號沒有財務部管理權限', 'error');
    }
    $('admin-pass-input').value = '';
    await switchPortalMode('admin');
    showToast('已成功登入學生會財務部管理後台', 'success');
  });
}

function switchAdminTab(tab) {
  ['records', 'permissions', 'settings', 'email'].forEach((t) => {
    const active = t === tab;
    $(`admin-panel-${t}`).classList.toggle('hidden', !active);
    $(`admin-tab-btn-${t}`).className = active
      ? 'flex-1 sm:flex-none px-5 py-2.5 rounded-xl text-sm font-bold bg-navy-900 text-slate-100 transition cursor-pointer'
      : 'flex-1 sm:flex-none px-5 py-2.5 rounded-xl text-sm font-semibold text-slate-600 hover:bg-slate-200/70 transition cursor-pointer';
  });
  if (tab === 'settings') loadSettingsToForm();
}

async function loadAdminData() {
  if (!state.profile?.is_admin) return;
  try {
    const [records, users, emails, left] = await Promise.all([
      fetchAll(() => sb.from('rb_records').select('*').order('created_at', { ascending: false })),
      fetchAll(() => sb.from('rb_profiles').select('*').order('created_at', { ascending: true })),
      sb.from('rb_email_queue').select('id, template_key, to_email, subject, body, status, error, sent_at, created_at')
        .order('created_at', { ascending: false }).limit(100),
      sb.rpc('rb_emails_left_24h'),
    ]);
    if (emails.error) throw emails.error;
    state.admin.records = records;
    state.admin.users = users.sort((a, b) => DEPARTMENTS.indexOf(a.department) - DEPARTMENTS.indexOf(b.department));
    state.admin.emails = emails.data || [];
    state.admin.emailsLeft = left.error ? null : left.data;
    state.admin.loaded = true;
    populateDateFilter();
    renderAdminTable();
    renderAdminUsersTable();
    renderEmailLogs();
    setConnection(true, '雲端資料庫已連線');
  } catch (err) {
    setConnection(false, '連線失敗，點擊重試');
    showToast(friendlyError(err), 'error');
  }
}

// ==================== 後台：報帳總表 ====================
function populateDateFilter() {
  const select = $('filter-date');
  const current = select.value;
  const dates = Array.from(new Set(state.admin.records.map((r) => r.reimbursement_date))).sort();
  select.innerHTML = '';
  select.add(new Option('所有報帳日期', 'ALL'));
  dates.forEach((d) => select.add(new Option(`${d} (${weekdayOf(d)})`, d)));
  select.value = dates.includes(current) ? current : 'ALL';
}

function filteredAdminRecords() {
  const fDate = $('filter-date').value;
  const fDept = $('filter-dept').value;
  const fStatus = $('filter-status').value;
  return state.admin.records.filter((r) => {
    if (fDate !== 'ALL' && r.reimbursement_date !== fDate) return false;
    if (fDept !== 'ALL' && r.department !== fDept) return false;
    if (fStatus === 'VALID' && r.is_cancelled) return false;
    if (fStatus === 'COMPLETED' && (r.is_cancelled || !r.is_completed)) return false;
    if (fStatus === 'PENDING' && (r.is_cancelled || r.is_completed)) return false;
    if (fStatus === 'CANCELLED' && !r.is_cancelled) return false;
    return true;
  });
}

function renderAdminTable() {
  const valid = state.admin.records.filter((r) => !r.is_cancelled);
  $('stat-total-count').textContent = valid.length;
  $('stat-expense-sum').textContent = `NT$ ${money(valid.filter((r) => r.flow_type === '支出').reduce((s, r) => s + Number(r.amount || 0), 0))}`;
  $('stat-actual-sum').textContent = `NT$ ${money(valid.filter((r) => r.actual_amount !== null).reduce((s, r) => s + Number(r.actual_amount || 0), 0))}`;
  $('stat-completed-ratio').textContent = `${valid.filter((r) => r.is_completed).length} / ${valid.length}`;

  const tbody = $('admin-records-tbody');
  const list = filteredAdminRecords();
  if (list.length === 0) {
    tbody.innerHTML = '<tr><td colspan="13" class="py-10 text-center text-slate-400 text-sm">目前沒有符合篩選條件的報帳資料</td></tr>';
    return;
  }
  tbody.innerHTML = list.map((r) => {
    const rowBg = r.is_cancelled ? 'bg-slate-100/80 text-slate-400' : (r.is_completed ? 'bg-slate-50/70' : 'hover:bg-slate-100/50');
    const flow = r.flow_type === '收入'
      ? '<span class="px-2 py-0.5 rounded text-xs font-bold bg-emerald-100 text-emerald-900">收入</span>'
      : '<span class="px-2 py-0.5 rounded text-xs font-bold bg-red-100 text-red-900">支出</span>';
    const actualVal = r.actual_amount !== null && r.actual_amount !== undefined ? r.actual_amount : '';
    const statusCell = r.is_cancelled
      ? `<span class="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-bold bg-slate-300 text-slate-700" title="${esc(r.cancel_reason || '申請人已取消')}">已取消（無效）</span>`
      : `<button type="button" data-id="${esc(r.id)}" onclick="toggleRecordCompleted(this.dataset.id, this)"
          class="px-3 py-1 rounded-full text-xs font-bold transition cursor-pointer disabled:opacity-60 ${r.is_completed ? 'bg-navy-900 text-slate-100 shadow-sm' : 'bg-white border border-slate-400 text-slate-700 hover:bg-slate-100'}">
          ${r.is_completed ? '✓ 已完成報帳' : '未完成（點擊核銷）'}</button>`;
    return `
      <tr class="${rowBg} transition">
        <td class="py-3 px-3 font-semibold ${r.is_cancelled ? 'line-through' : 'text-navy-900'}">${esc(r.reimbursement_date)} <span class="text-xs text-slate-500">(${esc(weekdayOf(r.reimbursement_date))})</span><div class="text-xs font-mono font-normal text-slate-400 no-underline">${esc(r.id)}</div></td>
        <td class="py-3 px-3 font-mono text-xs">${esc(hhmm(r.arrival_time))}</td>
        <td class="py-3 px-3">
          <div class="font-semibold ${r.is_cancelled ? '' : 'text-navy-900'}">${esc(r.submitter_name)} <span class="text-xs text-slate-500">(${esc(r.submitter_position)})</span></div>
          <div class="text-xs text-slate-500 font-mono">${esc(r.submitter_email)}</div>
        </td>
        <td class="py-3 px-3 font-medium">${esc(r.payee)}</td>
        <td class="py-3 px-3">${esc(r.department)}</td>
        <td class="py-3 px-3 font-mono font-bold text-navy-800">${esc(r.category_code)}</td>
        <td class="py-3 px-3 max-w-xs truncate" title="${esc(r.account_name)}">${esc(r.account_name)}</td>
        <td class="py-3 px-3">${flow}</td>
        <td class="py-3 px-3 text-xs">${esc(r.method)}</td>
        <td class="py-3 px-3 text-right font-mono font-semibold ${r.is_cancelled ? 'line-through' : 'text-navy-900'}">NT$ ${money(r.amount)}</td>
        <td class="py-3 px-3 text-right bg-slate-100/80">
          <input type="number" min="0" max="100000000" step="1" value="${esc(actualVal)}" ${r.is_cancelled ? 'disabled' : ''} placeholder="輸入實際金額"
            data-id="${esc(r.id)}" onchange="updateActualAmount(this.dataset.id, this.value, this)" aria-label="單號 ${esc(r.id)} 實際金額"
            class="w-28 text-right font-mono font-bold rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs text-navy-900 focus:outline-none focus:ring-2 focus:ring-slate-500 disabled:bg-slate-200 disabled:text-slate-400" />
        </td>
        <td class="py-3 px-3 text-center bg-slate-200/40">${statusCell}</td>
        <td class="py-3 px-3 text-center">
          <button type="button" data-id="${esc(r.id)}" onclick="openAdminDeleteModal(this.dataset.id)"
            class="px-2.5 py-1 rounded-lg bg-red-50 hover:bg-red-900 text-red-800 hover:text-white border border-red-200 hover:border-red-900 text-xs font-bold transition cursor-pointer">刪除</button>
        </td>
      </tr>`;
  }).join('');
}

async function updateActualAmount(recordId, val, input) {
  const r = state.admin.records.find((x) => x.id === recordId);
  if (!r || r.is_cancelled) return;
  const raw = String(val ?? '').normalize('NFKC').trim();
  const amount = raw === '' ? null : Number(raw);
  if (amount !== null && (!Number.isInteger(amount) || amount < 0 || amount > 100000000)) {
    showToast('實際金額需為 0 以上的整數', 'error');
    if (input) input.value = r.actual_amount ?? '';
    return;
  }
  const { data, error } = await sb.from('rb_records').update({ actual_amount: amount }).eq('id', recordId).select().single();
  if (error) {
    showToast(friendlyError(error), 'error');
    if (input) input.value = r.actual_amount ?? '';
    return;
  }
  Object.assign(r, data);
  renderAdminTable();
  showToast(`已更新單號 ${recordId} 之實際金額`, 'success');
}

async function toggleRecordCompleted(recordId, btn) {
  const r = state.admin.records.find((x) => x.id === recordId);
  if (!r || r.is_cancelled) return;
  await withBusy(btn, async () => {
    const next = !r.is_completed;
    const patch = { is_completed: next };
    if (next && (r.actual_amount === null || r.actual_amount === undefined)) patch.actual_amount = Number(r.amount);
    const { data, error } = await sb.from('rb_records').update(patch).eq('id', recordId).select().single();
    if (error) return showToast(friendlyError(error), 'error');
    Object.assign(r, data);
    renderAdminTable();
    showToast(`單號 ${recordId} 已標記為「${next ? '已完成報帳' : '未完成報帳'}」`, 'info');
  });
}

function openAdminDeleteModal(recordId) {
  const r = state.admin.records.find((x) => x.id === recordId);
  if (!r) return;
  state.pending.deleteRecordId = recordId;
  $('admin-delete-record-summary').innerHTML = `
    <div><strong>報帳單號：</strong>${esc(r.id)}</div>
    <div><strong>報帳日期：</strong>${esc(r.reimbursement_date)} ${esc(hhmm(r.arrival_time))}</div>
    <div><strong>部門與填報人：</strong>${esc(r.department)}｜${esc(r.submitter_name)}（領錢人：${esc(r.payee)}）</div>
    <div><strong>科目與金額：</strong>[${esc(r.category_code)}] ${esc(r.account_name)}（NT$ ${money(r.amount)}）</div>`;
  openModal('admin-delete-modal');
}

async function confirmAdminDeleteRecord() {
  const id = state.pending.deleteRecordId;
  if (!id) return;
  await withBusy($('admin-delete-confirm-btn'), async () => {
    const { error } = await sb.from('rb_records').delete().eq('id', id);
    if (error) return showToast(friendlyError(error), 'error');
    state.admin.records = state.admin.records.filter((r) => r.id !== id);
    closeModal('admin-delete-modal');
    state.pending.deleteRecordId = null;
    populateDateFilter();
    renderAdminTable();
    showToast(`已永久刪除單號 ${id}`, 'warning');
  });
}

// ==================== 後台：人員與權限 ====================
function renderAdminUsersTable() {
  const tbody = $('admin-users-tbody');
  const users = state.admin.users;
  if (users.length === 0) {
    tbody.innerHTML = '<tr><td colspan="8" class="py-8 text-center text-slate-400 text-xs">目前尚無已註冊人員</td></tr>';
    return;
  }
  const me = state.profile?.id;
  tbody.innerHTML = users.map((u) => {
    const self = u.id === me;
    return `
      <tr class="hover:bg-slate-50 transition">
        <td class="py-3.5 px-5 font-semibold text-navy-900">${esc(u.full_name)}${self ? ' <span class="text-xs text-slate-400">（你）</span>' : ''}</td>
        <td class="py-3.5 px-5 font-mono text-xs text-slate-600">${esc(u.email)}</td>
        <td class="py-3.5 px-5">${esc(u.department)}</td>
        <td class="py-3.5 px-5">
          <span class="px-2.5 py-0.5 rounded-full text-xs font-semibold ${u.position === '部長' ? 'bg-navy-900 text-slate-100' : 'bg-slate-200 text-slate-700'}">${esc(u.position)}</span>
        </td>
        <td class="py-3.5 px-5 text-center">
          <button type="button" data-id="${esc(u.id)}" onclick="toggleUserSpecial(this.dataset.id, this)"
            class="px-3.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer disabled:opacity-60 ${u.can_special ? 'bg-navy-800 text-slate-100 hover:bg-navy-700' : 'bg-slate-200 text-slate-600 hover:bg-slate-300'}">
            ${u.can_special ? '已開啟特別時段權限' : '一般權限（點擊開啟）'}</button>
        </td>
        <td class="py-3.5 px-5 text-center">
          <button type="button" data-id="${esc(u.id)}" onclick="toggleUserAdmin(this.dataset.id)" ${self ? 'disabled title="不能修改自己的管理權限"' : ''}
            class="px-3.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${u.is_admin ? 'bg-emerald-800 text-white hover:bg-emerald-700' : 'bg-slate-200 text-slate-600 hover:bg-slate-300'}">
            ${u.is_admin ? '✓ 管理員' : '一般成員'}</button>
        </td>
        <td class="py-3.5 px-5 text-center">
          <button type="button" data-id="${esc(u.id)}" onclick="openAdminSetPasswordModal(this.dataset.id)"
            class="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-navy-800 text-xs font-bold cursor-pointer">重設密碼</button>
        </td>
        <td class="py-3.5 px-5 text-center">
          <button type="button" data-id="${esc(u.id)}" onclick="openAdminDeleteUserModal(this.dataset.id)" ${self ? 'disabled title="不能刪除自己"' : ''}
            class="px-3 py-1.5 rounded-lg bg-red-50 hover:bg-red-900 text-red-800 hover:text-white border border-red-200 hover:border-red-900 text-xs font-bold transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed">刪除</button>
        </td>
      </tr>`;
  }).join('');
}

async function toggleUserSpecial(userId, btn) {
  const u = state.admin.users.find((x) => x.id === userId);
  if (!u) return;
  await withBusy(btn, async () => {
    const { data, error } = await sb.from('rb_profiles').update({ can_special: !u.can_special }).eq('id', userId).select().single();
    if (error) return showToast(friendlyError(error), 'error');
    Object.assign(u, data);
    renderAdminUsersTable();
    showToast(`已更新「${u.full_name}」的例會報帳權限`, 'success');
  });
}

function toggleUserAdmin(userId) {
  const u = state.admin.users.find((x) => x.id === userId);
  if (!u || u.id === state.profile?.id) return;
  const next = !u.is_admin;
  openConfirm({
    title: next ? '開通財務部管理權限？' : '關閉財務部管理權限？',
    html: next
      ? `<p>開通後，<strong>${esc(u.full_name)}</strong>（${esc(u.department)} ${esc(u.position)}）可以看到所有人的報帳資料、核銷、刪除單據與管理人員。</p><p class="mt-2 text-xs text-slate-500">請只開給財務部負責核銷的人。</p>`
      : `<p>關閉後，<strong>${esc(u.full_name)}</strong> 將無法再進入財務部管理後台。</p>`,
    okText: next ? '確認開通' : '確認關閉',
    danger: !next,
    onOk: async () => {
      const { data, error } = await sb.from('rb_profiles').update({ is_admin: next }).eq('id', userId).select().single();
      if (error) throw error;
      Object.assign(u, data);
      renderAdminUsersTable();
      showToast(`已${next ? '開通' : '關閉'}「${u.full_name}」的管理權限`, 'success');
    },
  });
}

function openAdminSetPasswordModal(userId) {
  const u = state.admin.users.find((x) => x.id === userId);
  if (!u) return;
  state.pending.setPasswordUserId = userId;
  $('admin-new-password').value = '';
  $('admin-set-password-summary').innerHTML = `
    <div><strong>姓名：</strong>${esc(u.full_name)}</div>
    <div><strong>部門與職位：</strong>${esc(u.department)}｜${esc(u.position)}</div>
    <div><strong>常用信箱：</strong>${esc(u.email)}</div>`;
  openModal('admin-set-password-modal');
}

async function confirmAdminSetPassword() {
  const userId = state.pending.setPasswordUserId;
  if (!userId) return;
  await withBusy($('admin-set-password-btn'), async () => {
    const pw = $('admin-new-password').value;
    if (pw.length < 8) return showToast('臨時密碼至少需要 8 個字元', 'error');
    try {
      await callApi('admin-set-password', { userId, newPassword: pw });
      closeModal('admin-set-password-modal');
      $('admin-new-password').value = '';
      state.pending.setPasswordUserId = null;
      showToast('已設定臨時密碼，請私下告知本人並請對方登入後修改', 'success');
    } catch (err) {
      showToast(friendlyError(err), 'error');
    }
  });
}

function openAdminDeleteUserModal(userId) {
  const u = state.admin.users.find((x) => x.id === userId);
  if (!u || u.id === state.profile?.id) return;
  state.pending.deleteUserId = userId;
  $('admin-delete-user-summary').innerHTML = `
    <div><strong>姓名：</strong>${esc(u.full_name)}</div>
    <div><strong>部門與職位：</strong>${esc(u.department)}｜${esc(u.position)}</div>
    <div><strong>常用信箱：</strong>${esc(u.email)}</div>
    <div><strong>報帳單據：</strong>${state.admin.records.filter((r) => r.submitter_id === u.id).length} 筆會一起刪除</div>`;
  openModal('admin-delete-user-modal');
}

async function confirmAdminDeleteUser() {
  const userId = state.pending.deleteUserId;
  if (!userId) return;
  await withBusy($('admin-delete-user-confirm-btn'), async () => {
    const u = state.admin.users.find((x) => x.id === userId);
    try {
      await callApi('admin-delete-user', { userId });
    } catch (err) {
      return showToast(friendlyError(err), 'error');
    }
    closeModal('admin-delete-user-modal');
    state.pending.deleteUserId = null;
    await loadAdminData();
    showToast(`已永久刪除人員「${u ? u.full_name : ''}」及其所有報帳資料`, 'warning');
  });
}

// ==================== 後台：學期設定 ====================
function loadSettingsToForm() {
  const s = state.settings;
  if (!s) return;
  $('set-semester-name').value = s.semester_name;
  $('set-start-date').value = s.start_date;
  $('set-end-date').value = s.end_date;
  $('set-regular-day').value = String(s.regular_day);
  $('set-regular-start').value = s.regular_start;
  $('set-regular-end').value = s.regular_end;
  $('set-special-day').value = String(s.special_day);
  $('set-special-start').value = s.special_start;
  $('set-special-end').value = s.special_end;
}

async function handleSaveSettings(e) {
  e.preventDefault();
  const btn = e.submitter || e.target.querySelector('button[type=submit]');
  await withBusy(btn, async () => {
    const patch = {
      semester_name: cleanText($('set-semester-name').value),
      start_date: $('set-start-date').value,
      end_date: $('set-end-date').value,
      regular_day: Number($('set-regular-day').value),
      regular_start: $('set-regular-start').value,
      regular_end: $('set-regular-end').value,
      special_day: Number($('set-special-day').value),
      special_start: $('set-special-start').value,
      special_end: $('set-special-end').value,
    };
    if (!patch.semester_name || patch.semester_name.length > 50 || hasBadChars(patch.semester_name)) {
      return showToast('學期名稱格式不正確（1～50 字，不能包含 < 或 >）', 'error');
    }
    if (patch.end_date < patch.start_date) return showToast('學期結束日期不能早於開始日期', 'error');
    if (patch.regular_end <= patch.regular_start || patch.special_end <= patch.special_start) {
      return showToast('結束時間必須晚於開始時間', 'error');
    }
    const { error } = await sb.from('rb_settings').update(patch).eq('id', 1);
    if (error) return showToast(friendlyError(error), 'error');
    await loadSettings();
    renderSettingsText();
    loadSettingsToForm();
    showToast('學期區間與報帳時段設定已儲存！前台會立即套用', 'success');
  });
}

function applyNextSemesterPreset() {
  $('set-semester-name').value = '115學年度第二學期';
  $('set-start-date').value = '2027-02-22';
  $('set-end-date').value = '2027-06-18';
  $('set-regular-day').value = '1';
  $('set-regular-start').value = '19:00';
  $('set-regular-end').value = '21:00';
  $('set-special-day').value = '2';
  $('set-special-start').value = '19:00';
  $('set-special-end').value = '21:00';
  showToast('已帶入 115-2 下學期範例設定，請點擊「儲存學期與報帳時間設定」套用', 'info');
}

// ==================== 後台：寄信紀錄 ====================
function renderEmailLogs() {
  const container = $('email-logs-list');
  const left = state.admin.emailsLeft;
  $('email-quota-badge').textContent = left === null || left === undefined
    ? '● 學生會 Gmail 寄出'
    : `● 學生會 Gmail 寄出・今天還可寄 ${left} 封`;
  const logs = state.admin.emails;
  if (!logs.length) {
    container.innerHTML = '<div class="bg-white rounded-xl border border-slate-300 p-8 text-center text-slate-400 text-xs">目前尚無系統寄信紀錄</div>';
    return;
  }
  container.innerHTML = logs.map((log, idx) => {
    const st = EMAIL_STATUS[log.status] || { text: log.status, cls: 'bg-slate-200 text-slate-700' };
    return `
      <div class="bg-white rounded-xl border border-slate-300 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div class="space-y-1 min-w-0">
          <div class="flex flex-wrap items-center gap-2">
            <span class="px-2 py-0.5 rounded bg-navy-900 text-slate-100 text-xs font-bold">${esc(EMAIL_TYPE[log.template_key] || log.template_key)}</span>
            <span class="px-2 py-0.5 rounded text-xs font-bold ${st.cls}">${esc(st.text)}</span>
            <span class="text-xs font-mono text-slate-500">${esc(formatTs(log.sent_at || log.created_at))}</span>
          </div>
          <div class="text-sm font-bold text-navy-900 break-all">${esc(log.subject)}</div>
          <div class="text-xs text-slate-600">收件信箱：<span class="font-mono font-semibold">${esc(log.to_email)}</span></div>
          ${log.error ? `<div class="text-xs text-red-800 break-all">原因：${esc(log.error)}</div>` : ''}
        </div>
        <button type="button" onclick="previewEmailLog(${idx})"
          class="shrink-0 px-3.5 py-2 rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-200 text-navy-900 text-xs font-bold cursor-pointer">檢視信件內文</button>
      </div>`;
  }).join('');
}

function showEmailModal(log, title) {
  const st = EMAIL_STATUS[log.status] || { text: log.status };
  $('modal-email-badge').textContent = EMAIL_TYPE[log.template_key] || '系統寄信';
  $('modal-email-title').textContent = title;
  $('modal-email-recipient').textContent = log.to_email;
  $('modal-email-time').textContent = formatTs(log.sent_at || log.created_at);
  $('modal-email-status').textContent = st.text + (log.error ? `（${log.error}）` : '');
  $('modal-email-subject').textContent = log.subject;
  $('modal-email-body').value = log.body;
  openModal('email-modal');
}

function previewEmailLog(index) {
  const log = state.admin.emails[index];
  if (log) showEmailModal(log, '信件內容檢視');
}

async function copyEmailBody() {
  const text = $('modal-email-body').value;
  try {
    await navigator.clipboard.writeText(text);
  } catch (_) {
    $('modal-email-body').select();
    document.execCommand('copy');
  }
  showToast('已複製信件內容至剪貼簿', 'success');
}

function emailResultToast(res) {
  if (res.skipped) showToast('信件已排入佇列；Gmail 授權完成後會自動寄出', 'warning');
  else if (res.sent > 0) showToast(`已寄出 ${res.sent} 封信`, 'success');
  else if (res.failed > 0) showToast('寄送失敗，請到「系統寄信紀錄中心」查看原因', 'error');
  else showToast('信件已排入佇列，今天的寄信額度可能已用完', 'warning');
}

async function openWeeklyEmailModal(evt) {
  const btn = evt?.currentTarget || document.activeElement;
  await withBusy(btn instanceof HTMLButtonElement ? btn : null, async () => {
    try {
      const res = await callApi('admin-summary-email');
      if (res.email) showEmailModal(res.email, `總表彙整信（寄至 ${res.email.to_email}）`);
      emailResultToast(res);
      await loadAdminData();
    } catch (err) {
      showToast(friendlyError(err), 'error');
    }
  });
}

async function sendTestRealEmail() {
  const btn = document.activeElement instanceof HTMLButtonElement ? document.activeElement : null;
  await withBusy(btn, async () => {
    try {
      const res = await callApi('admin-test-email');
      emailResultToast(res);
      await loadAdminData();
    } catch (err) {
      showToast(friendlyError(err), 'error');
    }
  });
}

async function retryFailedEmails() {
  const ids = state.admin.emails.filter((m) => m.status === 'failed' && m.template_key !== 'password_reset').map((m) => m.id);
  if (!ids.length) return showToast('目前沒有寄送失敗的信', 'info');
  const btn = document.activeElement instanceof HTMLButtonElement ? document.activeElement : null;
  await withBusy(btn, async () => {
    const { data, error } = await sb.rpc('rb_admin_retry_emails', { p_ids: ids });
    if (error) return showToast(friendlyError(error), 'error');
    try { emailResultToast(await callApi('kick')); } catch (_) { showToast(`已重新排入 ${data} 封信`, 'info'); }
    await loadAdminData();
  });
}

// ==================== 後台：匯出 CSV ====================
function csvCell(v) {
  let s = String(v ?? '');
  // 避免 Excel 把開頭是 = + - @ 的內容當成公式執行
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

function exportRecordsToCSV() {
  const headers = ['單號', '報帳日期', '到達時間', '填報人', '職位', '常用信箱', '實際領錢人', '部門別', '類款科目', '科目名稱', '收支', '報帳方式', '報帳金額', '實際金額', '是否報帳完成', '單據狀態', '取消原因', '送出時間'];
  const rows = filteredAdminRecords().map((r) => [
    r.id, r.reimbursement_date, hhmm(r.arrival_time), r.submitter_name, r.submitter_position, r.submitter_email,
    r.payee, r.department, r.category_code, r.account_name, r.flow_type, r.method, r.amount,
    r.actual_amount ?? '', r.is_completed ? '是' : '否', r.is_cancelled ? '已取消（無效）' : '有效',
    r.cancel_reason || '', formatTs(r.created_at),
  ]);
  const csv = '﻿' + [headers, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `政大學生會報帳核銷總表_${formatDateYMD(new Date())}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  showToast(`已匯出 ${rows.length} 筆（依目前篩選條件）`, 'success');
}

// ==================== 啟動 ====================
async function boot() {
  fillDepartmentSelect($('reg-department'), { placeholder: '請選擇部門 / 單位' });
  fillDepartmentSelect($('f-department'));
  fillDepartmentSelect($('filter-dept'), { allLabel: '所有部門' });
  $('f-department').addEventListener('change', (e) => { e.target.dataset.touched = '1'; });

  updateClockUI();
  setInterval(updateClockUI, 1000);

  // 先把畫面框架切好；有登入紀錄的人在資料載入完之前不顯示登入表單，避免畫面閃一下
  const initialMode = location.hash === '#admin' ? 'admin' : 'user';
  const { data: sess } = await sb.auth.getSession().catch(() => ({ data: null }));
  if (sess && sess.session) {
    $('auth-section').classList.add('hidden');
    $('admin-auth-section').classList.add('hidden');
    $('user-portal-container').classList.toggle('hidden', initialMode === 'admin');
    $('admin-portal-container').classList.toggle('hidden', initialMode !== 'admin');
  } else {
    await switchPortalMode(initialMode);
  }

  try {
    await loadSettings();
    renderSettingsText();
    await loadProfile();
    setConnection(true, '雲端資料庫已連線');
  } catch (err) {
    setConnection(false, '連線失敗，點擊重試');
    showToast(friendlyError(err), 'error');
  }
  await switchPortalMode(initialMode);

  sb.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT') {
      setTimeout(async () => {
        if (!state.profile) return;
        state.profile = null;
        await switchPortalMode(state.portal);
      }, 0);
    }
  });

  // 每 30 秒自動更新（分頁在背景、或正在輸入實際金額時不更新）
  setInterval(() => {
    if (document.visibilityState !== 'visible' || !state.profile) return;
    const active = document.activeElement;
    if (active && active.closest && active.closest('#admin-records-tbody, form, [role="dialog"]')) return;
    if (state.portal === 'admin' && state.profile.is_admin) loadAdminData();
    else if (state.portal === 'user') loadMyRecords();
  }, 30000);
  setInterval(() => {
    if (document.visibilityState === 'visible') loadSettings().then(renderSettingsText).catch(() => {});
  }, 5 * 60 * 1000);
}

boot();
