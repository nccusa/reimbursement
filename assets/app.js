/* 政大學生會財務部 線上報帳：前端（共用工具＋成員端）
 * 資料都在 Supabase：資料表有 RLS，所有寫入都走資料庫函式（RPC）再檢查一次。
 * 這裡的檢查只是讓使用者早點看到錯誤，不是安全防線。
 * 後台（財務部／會計單位／管理員）在 assets/admin.js。
 */
'use strict';

const SUPABASE_URL = 'https://elcphnjrswnclggxjlbd.supabase.co';
const SUPABASE_KEY = 'sb_publishable_kULscWLJwcFp4rNsN-0YVg_bp7OLCRK';
const API_URL = `${SUPABASE_URL}/functions/v1/rb-api`;
const AUTH_KEY = 'nccusa-reimbursement-auth';
const PUBLIC_FLAG = 'rb-public-computer';
const FINANCE_MAIL = 'nccusafd@gmail.com';
const IDLE_LIMIT_MS = 30 * 60 * 1000;
// 「用 Google 登入」（2026-12-10 起試用，說明見 assets/google-login.js）
// 用戶端編號是 Google Cloud「NCCUSA Cadre Login」的網頁用戶端，公開資訊、不是密碼。
// GOOGLE_PILOT = true：只有網址加過 ?google=1 的裝置看得到按鈕；測好改成 false 就給所有人用。
const GOOGLE_CLIENT_ID = '1022079593950-e914avq2iv5u5a687ira7oa6s7a2e2kg.apps.googleusercontent.com';
const GOOGLE_PILOT = false;   // 2026-12-27 會長決定開放給所有幹部

const DEPARTMENTS = ['會長', '副會長', '研學會', '秘書部', '財務部', '公關部', '權益部', '活動部', '學術部', '社團部', '國際事務部', '會計單位', '選委會', '學生議會', '評委會'];
const WEEK = ['日', '一', '二', '三', '四', '五', '六'];
const KINDS = [
  { key: 'reimburse', label: '事後報帳', desc: '自己先付了，帶發票或收據來領錢' },
  { key: 'advance', label: '預先支用', desc: '活動前先領錢，用完再補單據' },
  { key: 'transfer', label: '匯款申請', desc: '請財務部直接匯款給廠商' },
  { key: 'income', label: '報收入', desc: '收到的錢交回學生會' },
];
const KIND_NAME = { reimburse: '事後報帳', advance: '預先支用', transfer: '匯款申請', income: '報收入' };
const STATUS = {
  submitted: { label: '待審核', hint: '會計單位會在報帳日前審核' },
  approved: { label: '待撥款', hint: '審核通過，報帳當天到會辦完成' },
  returned: { label: '退件待修改', hint: '請依退件原因修改後重新送出' },
  done: { label: '已完成', hint: '' },
  cancelled: { label: '已取消', hint: '' },
  void: { label: '已作廢', hint: '' },
};
// 2026-12-28 會長決定的叫法：系統管理員、審核撥款、會計、一般成員（和幹部入口「我的帳號」一致）
const ROLE_LABEL = { member: '一般成員', accountant: '會計', finance: '審核撥款', admin: '系統管理員' };
const ROLE_PERMS = {
  finance: ['view', 'pay', 'onsite', 'export', 'mail'],
  accountant: ['view', 'review', 'onsite', 'export', 'mail', 'budget'],
};
const SINGLE_SEAT = ['會長', '部長', '主委', '副主委', '議長', '副議長', '秘書長', '主席', '副主席'];

/* ---------------- 小工具 ---------------- */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
const money = (n) => { const v = Number(n || 0); return `${v < 0 ? '−' : ''}NT$${Math.abs(v).toLocaleString('zh-TW', { maximumFractionDigits: 1 })}`; };
const clean = (v) => String(v ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim();
const normCode = (v) => String(v ?? '').normalize('NFKC').replace(/\s/g, '').toUpperCase();
const isEmail = (v) => /^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$/.test(v) && v.length <= 120;
const hhmm = (t) => String(t || '').slice(0, 5);
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function taipeiToday() {
  return new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Taipei' }).slice(0, 10);
}
const parseDay = (s) => new Date(`${s}T00:00:00Z`);
const dayStr = (d) => d.toISOString().slice(0, 10);
function addDays(s, n) {
  const d = parseDay(s);
  d.setUTCDate(d.getUTCDate() + n);
  return dayStr(d);
}
const dow = (s) => parseDay(s).getUTCDay();
const cutoffOf = (s) => addDays(s, -dow(s)); // 報帳日前一個週日（資料庫 rb_cutoff_date 同一套）
// 加開的報帳日有自己的登記截止日（資料庫 rb_day_cutoff 同一套）
const dayCutoff = (d) => S.extra?.get(d)?.cutoff_date || cutoffOf(d);
function fmtDay(s, withYear = false) {
  if (!s) return '';
  const d = parseDay(s);
  return `${withYear ? d.getUTCFullYear() + '/' : ''}${d.getUTCMonth() + 1}/${d.getUTCDate()}（${WEEK[d.getUTCDay()]}）`;
}
function fmtTime(ts) {
  if (!ts) return '';
  return new Date(ts).toLocaleString('zh-TW', {
    timeZone: 'Asia/Taipei', hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  });
}
function toMin(t) {
  const [h, m] = hhmm(t).split(':').map(Number);
  return h * 60 + m;
}
const fromMin = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
function parseAmount(v) {
  const s = String(v ?? '').normalize('NFKC').replace(/[\s,]/g, '');
  if (!/^\d{1,8}$/.test(s)) return 0;
  const n = Number(s);
  return n >= 1 && n <= 10000000 ? n : 0;
}
function kindLabel(r) {
  if (r.kind === 'income') return `報收入（${r.income_channel === 'transfer' ? '匯款' : '現金'}）`;
  return KIND_NAME[r.kind] || r.kind;
}
function titleOf(p) {
  if (!p) return '';
  return p.department === p.position ? p.position : `${p.department}${p.position}`;
}
function totalsText(list, amountOf = (x) => x.amount) {
  let out = 0, inc = 0;
  for (const x of list) {
    const n = Number(amountOf(x)) || 0;
    if (x.kind === 'income') inc += n; else out += n;
  }
  if (out && inc) return `支出 ${money(out)}・收入 ${money(inc)}`;
  if (inc) return `收入 ${money(inc)}`;
  return `合計 ${money(out)}`;
}
const loadingHtml = '<p class="py-10 text-center text-ink-2" role="status">載入中…</p>';
const emptyHtml = (msg) => `<div class="card card-pad text-center text-ink-2">${msg}</div>`;

function validPositions(dept) {
  if (dept === '會長') return ['會長'];
  if (dept === '副會長') return ['副會長'];
  if (dept === '學生議會') return ['議長', '副議長', '秘書長', '議員', '秘書處'];
  if (dept === '評委會') return ['主委', '副主委', '委員'];
  if (dept === '選委會') return ['主委', '副主委', '委員'];
  if (DEPARTMENTS.includes(dept)) return ['部長', '次長', '部員'];
  return [];
}
function positionLimit(dept, pos) {
  if (dept === '副會長' && pos === '副會長') return 2;
  if (pos === '次長') return 4; // 每個部門最多 4 位次長
  return SINGLE_SEAT.includes(pos) ? 1 : null;
}

/* ---------------- 錯誤訊息、提示、對話框 ---------------- */

function errText(e) {
  const m = (e && (e.message || e.error_description || e.msg)) || String(e || '');
  if (/jwt|token/i.test(m) && /expired|invalid/i.test(m)) return '登入已失效，請重新登入';
  if (/Failed to fetch|NetworkError|Load failed|network/i.test(m)) return '連不上伺服器，請檢查網路後再試';
  if (/permission denied|row-level security/i.test(m)) return '沒有權限做這個操作';
  if (/duplicate key/i.test(m)) return '資料重複，請檢查後再試';
  if (/rate limit|too many requests/i.test(m)) return '操作太頻繁了，請稍等一下再試';
  if (/timeout|timed out|\b50[234]\b|Service Unavailable|Bad Gateway/i.test(m)) return '伺服器忙碌或連線逾時，請稍後再試';
  if (/check constraint|invalid input syntax|out of range|violates not-null/i.test(m)) return '資料格式不正確，請檢查後再試';
  if (/value too long/i.test(m)) return '內容太長，請縮短後再試';
  if (/foreign key/i.test(m)) return '相關資料不存在或已被刪除，請重新整理後再試';
  if (/Unexpected token|JSON/i.test(m)) return '伺服器回應異常，請重新整理後再試';
  // 資料庫自己寫的中文訊息直接顯示；其他英文訊息不要原文丟給使用者
  if (m && /[\u4e00-\u9fff]/.test(m)) return m;
  if (m) console.warn('未翻譯的錯誤訊息：', m);
  return '系統發生錯誤，請稍後再試；一直發生的話請截圖給財務部';
}

function toast(msg, type = 'ok') {
  const box = document.createElement('div');
  const cls = type === 'error' ? 'notice-error' : type === 'warn' ? 'notice-warn' : 'notice-ok';
  box.className = `${cls} shadow-lg fade-in flex items-start justify-between gap-3`;
  if (type === 'error') box.setAttribute('role', 'alert');
  box.innerHTML = `<p class="flex-1 pt-1.5">${esc(msg)}</p><button type="button" class="icon-btn -my-1 -mr-2" aria-label="關閉通知">✕</button>`;
  box.querySelector('button').addEventListener('click', () => box.remove());
  $('#toast-region').appendChild(box);
  setTimeout(() => box.remove(), type === 'error' ? 10000 : 6000);
}

function addDescribedBy(el, id) {
  const ids = (el.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
  if (!ids.includes(id)) ids.push(id);
  el.setAttribute('aria-describedby', ids.join(' '));
}
function setFieldError(el, msg) {
  if (!el) return;
  const id = `${el.id || 'field'}-err`;
  let p = document.getElementById(id);
  if (!p) {
    p = document.createElement('p');
    p.id = id;
    p.className = 'field-err mt-1.5 text-base font-semibold text-red-800';
    const host = el.tagName === 'FIELDSET' ? el : (el.closest('[data-wrap]') || el.parentElement);
    host.appendChild(p);
  }
  p.textContent = msg;
  if (el.matches('input, select, textarea')) {
    el.setAttribute('aria-invalid', 'true');
    addDescribedBy(el, id);
  }
}
// 改了某一格，就把那一格的錯誤訊息拿掉（不用等下次送出）
function clearFieldError(el) {
  if (!el) return;
  document.getElementById(`${el.id || 'field'}-err`)?.remove();
  if (el.getAttribute('aria-invalid') === 'true') {
    el.removeAttribute('aria-invalid');
    const ids = (el.getAttribute('aria-describedby') || '').split(/\s+/).filter((x) => x && !x.endsWith('-err'));
    if (ids.length) el.setAttribute('aria-describedby', ids.join(' ')); else el.removeAttribute('aria-describedby');
  }
}
function clearErrors(root = document) {
  $$('.field-err, .form-alert', root).forEach((p) => p.remove());
  $$('[aria-invalid="true"]', root).forEach((el) => {
    el.removeAttribute('aria-invalid');
    const ids = (el.getAttribute('aria-describedby') || '').split(/\s+/).filter((x) => x && !x.endsWith('-err'));
    if (ids.length) el.setAttribute('aria-describedby', ids.join(' ')); else el.removeAttribute('aria-describedby');
  });
}
function formAlert(container, msg) {
  $$('.form-alert', container).forEach((x) => x.remove());
  const d = document.createElement('div');
  d.className = 'notice-error form-alert';
  d.setAttribute('role', 'alert');
  d.textContent = msg;
  container.prepend(d);
}
function showErrors(errs) {
  errs.forEach(([el, msg]) => setFieldError(el, msg));
  if (!errs.length) return true;
  const [el, , focusEl] = errs[0];
  (focusEl || el)?.focus?.({ preventScroll: true });
  el?.scrollIntoView?.({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
  return false;
}

async function withBusy(btn, fn) {
  if (!btn) return fn();
  if (btn.dataset.busy) return false;
  btn.dataset.busy = '1';
  const html = btn.innerHTML;
  btn.disabled = true;
  btn.setAttribute('aria-busy', 'true');
  btn.textContent = '處理中…';
  try {
    return await fn();
  } finally {
    btn.disabled = false;
    btn.removeAttribute('aria-busy');
    btn.innerHTML = html;
    delete btn.dataset.busy;
  }
}

// 置中對話框：onSubmit 回傳 false 代表留在對話框（例如欄位有錯）
function modal(opts) {
  const dlg = $('#dlg-modal');
  // 從一個對話框裡再開另一個（例如科目明細裡按「刪除」）：等前一個完全關掉再開，前一個的收尾才不會清掉新的設定
  if (dlg.open) {
    return new Promise((res) => {
      dlg.addEventListener('close', () => setTimeout(() => res(modal(opts)), 0), { once: true });
      dlg.close();
    });
  }
  const { title, body, submitLabel = '確定', submitKind = 'primary', cancelLabel = '取消', onSubmit, onOpen, size = '' } = opts;
  return new Promise((resolve) => {
    const form = $('#modal-form');
    form.classList.toggle('modal-wide', size === 'wide');
    let result = false;
    $('#modal-title').textContent = title;
    $('#modal-body').innerHTML = body;
    $('#modal-foot').innerHTML =
      (cancelLabel ? `<button type="button" class="btn-secondary" data-action="close-dialog">${esc(cancelLabel)}</button>` : '') +
      (submitLabel ? `<button type="submit" class="btn-${submitKind}">${esc(submitLabel)}</button>` : '');
    form.onsubmit = async (e) => {
      e.preventDefault();
      clearErrors(form);
      try {
        const r = await withBusy(form.querySelector('button[type=submit]'), () => (onSubmit ? onSubmit(form) : true));
        if (r === false) return;
        result = r === undefined ? true : r;
        dlg.close();
      } catch (err) {
        formAlert($('#modal-body'), errText(err));
      }
    };
    dlg.onclose = () => {
      form.onsubmit = null;
      dlg.onclose = null;
      resolve(result);
    };
    dlg.showModal();
    onOpen?.(form);
    const bodyEl = $('#modal-body');
    const usable = (el) => !el.disabled && el.getClientRects().length > 0;
    if (bodyEl.querySelector('a[href], button, input, select, textarea, summary, [tabindex]')) bodyEl.removeAttribute('tabindex');
    else bodyEl.setAttribute('tabindex', '0');
    const first = [...bodyEl.querySelectorAll('input:not([type=hidden]):not([readonly]), select, textarea')].find(usable);
    const foot = [...form.querySelectorAll('#modal-foot button')].filter(usable);
    (first || foot.find((b) => b.type === 'submit') || foot[foot.length - 1] || form.querySelector('.modal-head button'))?.focus();
  });
}

function openSheet({ kicker = '', title, body, foot = '' }) {
  $('#sheet-kicker').textContent = kicker;
  $('#sheet-title').textContent = title;
  $('#sheet-body').innerHTML = body;
  $('#sheet-foot').innerHTML = foot;
  $('#sheet-foot').hidden = !foot;
  const d = $('#dlg-sheet');
  if (!d.open) d.showModal();
  $('#sheet-body').scrollTop = 0;
}

function tabsHtml(prefix, tabs, current, panelId) {
  return tabs.map((t) => `<button type="button" role="tab" class="tab" id="${prefix}-${t.key}" data-tab="${t.key}"
    aria-selected="${t.key === current}" aria-controls="${panelId}" tabindex="${t.key === current ? 0 : -1}">${esc(t.label)}${
    t.count != null ? ` <span class="count">${t.count}</span>` : ''}</button>`).join('');
}
function bindTabs(el, onSelect) {
  const pick = (btn) => {
    const id = btn.id;
    onSelect(btn.dataset.tab);
    document.getElementById(id)?.focus();
  };
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[role=tab]');
    if (b) pick(b);
  });
  el.addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    const tabs = $$('[role=tab]', el);
    let i = tabs.indexOf(document.activeElement);
    if (i < 0) return;
    e.preventDefault();
    if (e.key === 'Home') i = 0;
    else if (e.key === 'End') i = tabs.length - 1;
    else i = (i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
    pick(tabs[i]);
  });
}

/* ---------------- Supabase ---------------- */

// 「公用電腦」登入時，登入狀態只存在這個分頁（關掉瀏覽器就登出）
const authStorage = {
  getItem(k) {
    try { return sessionStorage.getItem(k) ?? localStorage.getItem(k); } catch (_) { return null; }
  },
  setItem(k, v) {
    try {
      if (sessionStorage.getItem(PUBLIC_FLAG) === '1') {
        sessionStorage.setItem(k, v);
        localStorage.removeItem(k);
      } else {
        localStorage.setItem(k, v);
      }
    } catch (_) { /* 瀏覽器不給存就算了 */ }
  },
  removeItem(k) {
    try { sessionStorage.removeItem(k); localStorage.removeItem(k); } catch (_) { /* ignore */ }
  },
};
function setPublic(flag) {
  try { if (flag) sessionStorage.setItem(PUBLIC_FLAG, '1'); else sessionStorage.removeItem(PUBLIC_FLAG); } catch (_) { /* ignore */ }
}

const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, storageKey: AUTH_KEY, storage: authStorage },
});

async function api(action, payload = {}, withAuth = true) {
  let token = '';
  if (withAuth) {
    const { data } = await sb.auth.getSession();
    token = data?.session?.access_token || '';
  }
  let res;
  try {
    res = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY, Authorization: `Bearer ${token || SUPABASE_KEY}` },
      body: JSON.stringify({ action, ...payload }),
    });
  } catch (_) {
    throw new Error('連不上伺服器，請檢查網路後再試');
  }
  let body = {};
  try { body = await res.json(); } catch (_) { /* ignore */ }
  if (!res.ok) throw new Error(body.error || `系統錯誤（${res.status}）`);
  return body;
}
async function rpc(name, args) {
  const { data, error } = await sb.rpc(name, args);
  if (error) throw new Error(errText(error));
  return data;
}
async function q(builder) {
  const { data, error } = await builder;
  if (error) throw new Error(errText(error));
  return data;
}
const kickMail = () => api('kick').catch(() => {});

/* ---------------- 狀態 ---------------- */

const S = {
  session: null,
  profile: null,
  settings: null,
  paused: new Map(),
  extra: new Map(), // 加開的報帳日：day → { start_time, end_time, cutoff_date, open_to, reason }
  taken: null,
  budget: null,
  budgetAt: 0,
  mine: null,
  homeTab: 'active',
  lastBatch: null,
  lastBatchFor: null, // 後台代為登記時：幫誰登記、有沒有寄信
  dirty: false,
  lastActive: Date.now(),
};

function perm(p) {
  const pr = S.profile;
  if (!pr || pr.status !== 'active') return false;
  if (pr.role === 'admin') return true;
  return (ROLE_PERMS[pr.role] || []).includes(p);
}
const isStaff = () => perm('view');
// 部門主管可以看自己部門的預算（唯讀）
const HEAD_POS = ['部長', '會長', '副會長', '議長', '主委'];
const isHead = () => S.profile?.status === 'active' && HEAD_POS.includes(S.profile.position);
const isAdmin = () => S.profile?.status === 'active' && S.profile?.role === 'admin';

function setOnline(ok) {
  const el = $('#sys-status');
  el.innerHTML = ok
    ? '<span aria-hidden="true" class="w-2.5 h-2.5 rounded-full bg-green-600"></span>系統正常運作中'
    : '<span aria-hidden="true" class="w-2.5 h-2.5 rounded-full bg-red-600"></span>連線異常，請稍後重新整理';
}

async function loadPublic() {
  try {
    const [settings, paused, extra] = await Promise.all([
      q(sb.from('rb_settings').select('*').eq('id', 1).single()),
      q(sb.from('rb_paused_dates').select('day, reason').order('day')),
      q(sb.from('rb_extra_dates').select('day, start_time, end_time, cutoff_date, open_to, reason').order('day')).catch(() => []),
    ]);
    S.settings = settings;
    S.paused = new Map((paused || []).map((p) => [p.day, p.reason]));
    S.extra = new Map((extra || []).map((x) => [x.day, x]));
    $('#header-semester').textContent = settings?.semester_name ? `・${settings.semester_name}` : '';
    setOnline(true);
  } catch (e) {
    setOnline(false);
    toast(`讀不到報帳設定：${errText(e)}`, 'error');
  }
}
async function loadProfile() {
  if (!S.session) { S.profile = null; return; }
  const { data, error } = await sb.from('rb_profiles').select('*').eq('id', S.session.user.id).maybeSingle();
  if (error) throw new Error(errText(error));
  S.profile = data || null;
}
async function loadMine(force = false) {
  if (S.mine && !force) return;
  S.mine = await q(sb.from('rb_records').select('*').eq('submitter_id', S.profile.id)
    .order('reimbursement_date', { ascending: false }).order('arrival_time', { ascending: true }).limit(500));
}
async function ensureBudget(force = false) {
  if (!force && S.budget && Date.now() - S.budgetAt < 120000) return;
  try {
    S.budget = (await rpc('rb_budget_overview')) || [];
    S.budgetAt = Date.now();
  } catch (_) {
    S.budget = S.budget || [];
  }
}
const budgetById = (id) => (id ? (S.budget || []).find((b) => String(b.id) === String(id)) : null);
function budgetDepts() {
  const out = [];
  for (const b of S.budget || []) if (!out.includes(b.department)) out.push(b.department);
  return out;
}
// 行政費（預算書的類 5）不屬於任何部門，是依職位給每個人的額度，登記時另外列在科目清單最下面
const FEE_DEPT = '行政費';
const formDepts = () => budgetDepts().filter((d) => d !== FEE_DEPT);
const defaultBDept = (dept) => (formDepts().includes(dept) ? dept : formDepts()[0] || '');

// 列出接下來可以選的報帳日（含暫停、已截止的日子，標成不能選）
function slotDays({ special = false, limit = 10 } = {}) {
  const s = S.settings;
  if (!s) return [];
  const today = taipeiToday();
  const out = [];
  let d = today > s.start_date ? today : s.start_date;
  for (let i = 0; d <= s.end_date && out.length < limit && i < 400; i += 1, d = addDays(d, 1)) {
    const w = dow(d);
    const x = S.extra.get(d);
    let type = null;
    if (x && (x.open_to === 'all' || special)) type = 'extra';
    else if (w === s.regular_day) type = 'regular';
    else if (special && w === s.special_day) type = 'special';
    if (!type) continue;
    const paused = S.paused.get(d) || '';
    const closed = today > dayCutoff(d);
    out.push({
      d, type, paused, closed, ok: !paused && !closed, reason: type === 'extra' ? x.reason || '' : '',
      win: type === 'extra' ? [x.start_time, x.end_time] : type === 'regular' ? [s.regular_start, s.regular_end] : [s.special_start, s.special_end],
    });
  }
  return out;
}

// 後台代為登記：今天＋接下來的一般和例會授權報帳日，已截止、暫停中的也能選；另外可以挑學期內任何一天
function staffDay(d) {
  const s = S.settings;
  const w = dow(d);
  const x = S.extra.get(d);
  const type = x ? 'extra' : w === s.regular_day ? 'regular' : w === s.special_day ? 'special' : 'other';
  return {
    d, type, ok: true, paused: S.paused.get(d) || '', closed: taipeiToday() > dayCutoff(d), reason: x ? x.reason || '' : '',
    win: x ? [x.start_time, x.end_time] : type === 'special' ? [s.special_start, s.special_end] : [s.regular_start, s.regular_end],
  };
}
function staffDays(preset) {
  const s = S.settings;
  if (!s) return [];
  const today = taipeiToday();
  const out = [];
  const add = (d) => { if (d >= s.start_date && d <= s.end_date && !out.some((o) => o.d === d)) out.push(staffDay(d)); };
  if (/^\d{4}-\d{2}-\d{2}$/.test(preset || '')) add(preset);
  add(today);
  let d = today > s.start_date ? today : s.start_date;
  for (let i = 0; d <= s.end_date && out.length < 11 && i < 120; i += 1, d = addDays(d, 1)) {
    const w = dow(d);
    if (w === s.regular_day || w === s.special_day || S.extra.has(d)) add(d);
  }
  return out.sort((a, b) => a.d.localeCompare(b.d));
}

// 依類型組出「當天要帶」清單（和資料庫 rb_carry_text 同一套規則）
function carryList(items) {
  const c = S.settings?.carry_list || {};
  const lines = [...(c.common || [])];
  for (const k of ['advance', 'reimburse', 'transfer', 'income']) {
    if (items.some((x) => x.kind === k)) lines.push(...(c[k] || []));
  }
  if (items.some((x) => /餐/.test(x.name || x.account_name || ''))) lines.push(...(c.meal || []));
  return [...new Set(lines)];
}
// 分成「要帶的東西」和「記得」兩組純文字，不用方框（方框看起來像可以勾，但其實不能點）
const isRule = (x) => /不能|代簽|本人到場/.test(x) && !/^系統印好/.test(x);
function carryHtml(lines) {
  const bring = lines.filter((x) => !isRule(x)), rules = lines.filter(isRule);
  const col = (title, arr, cls) => arr.length ? `<div class="carry-col"><p class="carry-h">${title}</p><${cls === 'ol' ? 'ol' : 'ul'} class="carry-list carry-${cls}">${
    arr.map((x) => `<li>${esc(x)}</li>`).join('')}</${cls === 'ol' ? 'ol' : 'ul'}></div>` : '';
  return `<div class="carry">${col('要帶的東西', bring, 'ol')}${col('記得', rules, 'ul')}</div>`;
}

/* ---------------- 畫面切換 ---------------- */

const VIEWS = ['loading', 'auth', 'home', 'form', 'success', 'dept', 'admin-records', 'admin-day', 'admin-users', 'admin-budget', 'admin-settings', 'admin-mail', 'admin-log'];

function renderHeader(view) {
  const box = $('#header-actions');
  if (!S.session || !S.profile) { box.innerHTML = ''; return; }
  let html = '';
  if (!isStaff() && isHead()) {
    html += view === 'dept'
      ? '<a class="btn-ghost btn-sm" href="#/"><span class="min-[400px]:hidden">我的</span><span class="hidden min-[400px]:inline">我的報帳</span></a>'
      : '<a class="btn-ghost btn-sm" href="#/dept"><span class="min-[400px]:hidden">預算</span><span class="hidden min-[400px]:inline">部門預算</span></a>';
  }
  if (isStaff()) {
    // 很窄的手機（例如 320px）用短一點的字，避免整頁被撐寬
    html += view.startsWith('admin')
      ? '<a class="btn-ghost btn-sm" href="#/"><span class="min-[400px]:hidden">我的</span><span class="hidden min-[400px]:inline">我的報帳</span></a>'
      : '<a class="btn-ghost btn-sm" href="#/admin"><span class="min-[400px]:hidden">後台</span><span class="hidden min-[400px]:inline">財務後台</span></a>';
  }
  // 2026-12-28 加：回幹部入口（三個後台共用登入，過去不用再登入）
  html += '<a class="btn-ghost btn-sm" href="/admin/"><span class="min-[400px]:hidden">入口</span><span class="hidden min-[400px]:inline">幹部入口</span></a>';
  html += `<span class="hidden md:inline text-base text-ink-2 px-1">${esc(S.profile.full_name)}</span>`;
  html += '<button type="button" class="btn-secondary btn-sm" data-action="logout">登出</button>';
  box.innerHTML = html;
}

function showView(name, title) {
  for (const v of VIEWS) {
    const el = document.getElementById(`view-${v}`);
    if (el) el.hidden = v !== name;
  }
  const admin = name.startsWith('admin-');
  // 後台資料多、登記表右邊有紙本預覽，用寬版；其他前台頁面維持好讀的寬度
  const wide = admin || name === 'form';
  for (const el of $$('[data-wide]')) {
    el.classList.toggle('max-w-6xl', !wide);
    el.classList.toggle('max-w-[1680px]', wide);
  }
  document.body.classList.toggle('auth-bg', name === 'auth');   // 登入／註冊頁才有背景圖
  $('#admin-rail').classList.toggle('lg:block', admin);
  $('#admin-mobile-nav').hidden = !admin;
  renderHeader(name);
  document.title = `${title ? `${title}｜` : ''}政大學生會 財務部線上報帳`;
}

function go(hash) {
  if (location.hash === hash || (!location.hash && hash === '#/')) route();
  else location.hash = hash;
}

let firstRoute = true;
async function route() {
  let h = (location.hash || '#/').slice(1) || '/';
  if (!h.startsWith('/')) h = `/${h}`; // 舊版網址 #admin 也能用
  keepDraft();
  for (const d of $$('dialog')) if (d.open) d.close();
  try {
    if (!S.session) return renderAuth('login');
    if (!S.profile) await loadProfile();
    if (!S.profile) return renderAuth('missing');
    if (S.profile.status !== 'active') return renderAuth('waiting');
    if (h === '/') return await renderHome();
    if (h === '/new') return await renderForm(null);
    if (h.startsWith('/edit/')) return await renderForm(decodeURIComponent(h.slice(6)));
    if (h === '/done') return renderSuccess();
    if (h === '/dept') {
      if (!isHead()) { location.replace('#/'); return undefined; }
      return await window.RBAdmin.renderDept();
    }
    if (h === '/admin/new' || h.startsWith('/admin/new?')) {
      if (!perm('onsite')) { location.replace('#/admin'); return undefined; }
      const qs = new URLSearchParams(h.split('?')[1] || '');
      return await renderForm(null, { proxy: true, date: qs.get('date') || '' });
    }
    if (h.startsWith('/admin')) {
      if (!isStaff()) { location.replace('#/'); return undefined; }
      return await window.RBAdmin.render(h.slice(6) || '/records');
    }
    location.replace('#/');
  } catch (e) {
    setOnline(!/連不上/.test(errText(e)));
    toast(errText(e), 'error');
  } finally {
    if (!firstRoute) {
      window.scrollTo({ top: 0, behavior: 'auto' });
      $('#main').focus({ preventScroll: true });
    }
    firstRoute = false;
  }
  return undefined;
}

/* ---------------- 登入／註冊 ---------------- */

function renderAuthSchedule() {
  const s = S.settings;
  const box = $('#auth-schedule');
  if (!s) {
    box.innerHTML = '<p class="text-ink-2">暫時讀不到報帳時間，請稍後重新整理。</p>';
    return;
  }
  const today = taipeiToday();
  const next = slotDays({ limit: 12 }).find((o) => o.ok);
  const paused = [...S.paused].filter(([d]) => d >= today && d <= s.end_date).slice(0, 5);
  const extra = [...S.extra.values()].filter((x) => x.day >= today && x.day <= s.end_date).slice(0, 5);
  box.innerHTML = `
    <h2 class="text-lg font-bold">${esc(s.semester_name)} 報帳時間</h2>
    <dl class="grid grid-cols-[auto_1fr] gap-x-5 gap-y-2">
      <dt class="text-ink-2">一般報帳</dt><dd>每週${WEEK[s.regular_day]} ${hhmm(s.regular_start)}–${hhmm(s.regular_end)}</dd>
      <dt class="text-ink-2">例會授權</dt><dd>每週${WEEK[s.special_day]} ${hhmm(s.special_start)}–${hhmm(s.special_end)}<span class="text-ink-2">（經財務部授權）</span></dd>
      <dt class="text-ink-2">登記截止</dt><dd>報帳日前一個週日 23:59</dd>
      <dt class="text-ink-2">學期期間</dt><dd>${fmtDay(s.start_date, true)}–${fmtDay(s.end_date, true)}</dd>
      ${extra.length ? `<dt class="text-ink-2">加開報帳</dt><dd>${extra.map((x) => `${fmtDay(x.day)} ${hhmm(x.start_time)}–${hhmm(x.end_time)}${
        x.reason ? `（${esc(x.reason)}）` : ''}${x.open_to === 'special' ? '・經財務部授權' : ''}`).join('<br>')}</dd>` : ''}
      ${next ? `<dt class="text-ink-2">下一個報帳日</dt><dd><strong>${fmtDay(next.d)}</strong>・${fmtDay(dayCutoff(next.d))} 23:59 前登記</dd>` : ''}
    </dl>
    ${paused.length ? `<div class="notice-warn"><strong>暫停報帳：</strong>${paused.map(([d, r]) => `${fmtDay(d)}${esc(r)}`).join('、')}</div>` : ''}`;
}

function renderAuth(mode = 'login') {
  showView('auth', mode === 'register' ? '建立帳號' : mode === 'login' ? '登入' : '帳號狀態');
  renderAuthSchedule();
  $('#auth-login').hidden = mode !== 'login';
  $('#auth-register').hidden = mode !== 'register';
  $('#auth-waiting').hidden = !['waiting', 'missing'].includes(mode);
  if (mode === 'login') refreshGoogleLogin();
  if (mode === 'register') {
    const sel = $('#reg-department');
    if (!sel.options.length) {
      sel.innerHTML = `<option value="">請選擇</option>${DEPARTMENTS.map((d) => `<option>${esc(d)}</option>`).join('')}`;
    }
    $('#privacy-text').textContent = S.settings?.privacy_notice || '個人資料只用在學生會報帳業務。';
  }
  if (mode === 'waiting') {
    const p = S.profile;
    if (p.status === 'pending') {
      $('#waiting-title').textContent = '帳號審核中';
      $('#waiting-text').textContent = `${p.full_name}（${titleOf(p)}），你的帳號正在等財務部核准。核准後會寄信到 ${p.email}，到時候按「重新檢查」就能開始登記報帳。`;
    } else {
      $('#waiting-title').textContent = '帳號已停用';
      $('#waiting-text').textContent = `這個帳號已停用${p.disabled_reason ? `（${p.disabled_reason}）` : ''}。如果是誤會，請寄信到 ${FINANCE_MAIL}。`;
    }
  }
  if (mode === 'missing') {
    $('#waiting-title').textContent = '找不到報帳資料';
    $('#waiting-text').textContent = `這個登入帳號還沒有幹部資料。請先登出，聯絡會長或你的部長幫你開通；報帳相關問題請寄信到 ${FINANCE_MAIL}。`;
  }
}

async function drawPositions() {
  const dept = $('#reg-department').value;
  const box = $('#reg-positions');
  if (!dept) { box.innerHTML = '<p class="hint mt-0">先選部門</p>'; return; }
  if (!S.taken) S.taken = await rpc('rb_taken_positions').catch(() => []);
  box.innerHTML = validPositions(dept).map((p, i) => {
    const lim = positionLimit(dept, p);
    const n = (S.taken.find((t) => t.department === dept && t.position === p) || {}).taken || 0;
    const full = lim && n >= lim;
    return `<label class="chip"><input type="radio" class="sr-only" name="reg-position" id="reg-pos-${i}" value="${esc(p)}" ${full ? 'disabled' : ''}>${esc(p)}${
      full ? `<span class="text-[13px] font-normal">（${lim === 1 ? '已有人' : `已滿 ${lim} 人`}）</span>` : ''}</label>`;
  }).join('');
}

// 新密碼的規則（2026-12-28 會長決定提高強度）。後端 rb-api 的 checkPassword 要一樣。舊密碼不受影響
function pwProblem(pw) {
  if (pw.length < 10) return '密碼至少需要 10 個字元';
  if (pw.length > 72) return '密碼最多 72 個字元';
  if (/^\d+$/.test(pw)) return '密碼不能全部是數字，請加上英文字母';
  return '';
}

function loginErr(error) {
  const m = error?.message || '';
  if (/invalid login credentials/i.test(m)) return '信箱或密碼不正確';
  if (/banned/i.test(m)) return `這個帳號已停用，如有疑問請寄信到 ${FINANCE_MAIL}`;
  if (window.NccusaLoginCaptcha && window.NccusaLoginCaptcha.isError(m)) return window.NccusaLoginCaptcha.MSG;
  if (/rate limit|too many/i.test(m)) return '嘗試太多次了，請稍等幾分鐘再試';
  return errText(error);
}

async function onLogin(e) {
  e.preventDefault();
  const form = e.currentTarget;
  clearErrors(form);
  const email = $('#login-email').value.trim().toLowerCase();
  const pw = $('#login-password').value;
  const errs = [];
  if (!isEmail(email)) errs.push([$('#login-email'), '請填註冊時的信箱']);
  if (!pw) errs.push([$('#login-password'), '請填密碼']);
  if (!showErrors(errs)) return;
  await withBusy(form.querySelector('[type=submit]'), async () => {
    setPublic($('#login-public').checked);
    const cap = window.NccusaLoginCaptcha;
    const captchaToken = cap ? await cap.token() : undefined;
    const { data, error } = await sb.auth.signInWithPassword({ email, password: pw, options: { captchaToken } });
    if (cap) cap.reset();
    if (error) { formAlert(form, loginErr(error)); return; }
    $('#login-password').value = '';
    // 兩步驟驗證（2026-12-28）：有開的人要再輸入 6 碼；按登出就回登入頁
    if (window.NccusaMfaGate && !(await window.NccusaMfaGate.check(sb))) { S.session = null; renderAuth('login'); return; }
    S.session = (await sb.auth.getSession()).data.session;
    S.profile = null;
    S.lastActive = Date.now();
    try { await loadProfile(); } catch (err) { toast(errText(err), 'error'); }
    go('#/');
  });
}

// 「用 Google 登入」按鈕。勾「這是會辦或公用電腦」時不顯示：
// 用 Google 登入後就算登出報帳系統，那台電腦的瀏覽器還是登入著他的 Google，下一個人可能一鍵就登入成他。
function refreshGoogleLogin() {
  const G = window.NccusaGoogleLogin;
  const o = { box: $('#login-google'), or: $('#login-google-or'), note: $('#login-google-note') };
  if (window.NccusaLoginCaptcha) window.NccusaLoginCaptcha.mount($('#login-captcha'));
  if (!G || !o.box) return;
  if (!G.enabled(GOOGLE_CLIENT_ID, GOOGLE_PILOT)) { G.hide(o); return; }
  if ($('#login-public').checked) {
    G.hide(o);
    o.note.textContent = '公用電腦請用信箱和密碼登入：用 Google 登入的話，登出報帳系統後，這台電腦的瀏覽器還是登入著你的 Google 帳號。';
    o.note.hidden = false;
    return;
  }
  G.mount({
    ...o,
    sb,
    clientId: GOOGLE_CLIENT_ID,
    contact: FINANCE_MAIL,
    before: () => setPublic(false),
    onDone: async (session) => {
      clearErrors($('#form-login'));
      S.session = session;
      S.profile = null;
      S.lastActive = Date.now();
      try { await loadProfile(); } catch (err) { toast(errText(err), 'error'); }
      go('#/');
    },
    onError: (msg) => formAlert($('#form-login'), msg),
  });
}

async function onRegister(e) {
  e.preventDefault();
  const form = e.currentTarget;
  clearErrors(form);
  const dept = $('#reg-department').value;
  const pos = form.querySelector('input[name=reg-position]:checked')?.value || '';
  const name = clean($('#reg-fullname').value);
  const email = $('#reg-email').value.trim().toLowerCase();
  const pw = $('#reg-password').value;
  const pw2 = $('#reg-password2').value;
  const errs = [];
  if (!dept) errs.push([$('#reg-department'), '請選擇部門／單位']);
  if (dept && !pos) errs.push([$('#reg-positions').closest('fieldset'), '請選擇職位', form.querySelector('input[name=reg-position]:not(:disabled)')]);
  if (!name || name.length > 30 || /[<>]/.test(name)) errs.push([$('#reg-fullname'), '請填真實姓名（1～30 字，不能包含 < 或 >）']);
  if (!isEmail(email)) errs.push([$('#reg-email'), 'Email 格式不正確']);
  if (pwProblem(pw)) errs.push([$('#reg-password'), pwProblem(pw)]);
  else if (pw !== pw2) errs.push([$('#reg-password2'), '兩次輸入的密碼不一樣']);
  if (!$('#reg-consent').checked) errs.push([$('#reg-consent'), '請先閱讀並同意個人資料蒐集告知']);
  if (!showErrors(errs)) return;
  await withBusy(form.querySelector('[type=submit]'), async () => {
    try {
      await api('register', { fullName: name, email, password: pw, department: dept, position: pos, consent: true }, false);
    } catch (err) {
      formAlert(form, err.message);
      form.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
      return;
    }
    S.taken = null;
    setPublic(false);
    const { data, error } = await sb.auth.signInWithPassword({ email, password: pw });
    form.reset();
    drawPositions();
    if (error) {
      toast('帳號已建立，等財務部核准後就能登入');
      renderAuth('login');
      return;
    }
    S.session = data.session;
    await loadProfile().catch(() => {});
    toast('帳號已建立，等財務部核准');
    go('#/');
  });
}

async function openForgot() {
  const email0 = $('#login-email').value.trim();
  const cap = window.NccusaLoginCaptcha;   // 人機驗證：擋掉用程式一直觸發寄信（2026-12-28）
  let email = '';
  const sent = await modal({
    title: '重設密碼',
    body: `<p class="text-ink-2">輸入註冊時的信箱，系統會寄 6 位數驗證碼給你（15 分鐘內有效）。</p>
      <div><label class="label" for="m-reset-email">常用信箱</label>
      <input class="input" id="m-reset-email" type="email" autocomplete="email" inputmode="email" value="${esc(email0)}"></div>
      <div id="m-reset-captcha"></div>`,
    submitLabel: '寄驗證碼',
    onOpen: () => cap?.mount($('#m-reset-captcha')),
    onSubmit: async () => {
      email = $('#m-reset-email').value.trim().toLowerCase();
      if (!isEmail(email)) { setFieldError($('#m-reset-email'), '請填正確的信箱'); return false; }
      const captchaToken = cap ? await cap.token() : undefined;
      let r;
      try { r = await api('reset-request', { email, captchaToken }, false); } finally { cap?.reset(); }   // 一個驗證碼只能用一次
      toast(r.message || '驗證碼已寄出');
      return true;
    },
  });
  cap?.mount($('#login-captcha'));   // 驗證框搬回登入畫面
  if (!sent) return;
  const done = await modal({
    title: '設定新密碼',
    body: `<p class="text-ink-2">驗證碼寄到 <strong class="text-ink">${esc(email)}</strong>；沒收到請看垃圾郵件匣。</p>
      <div><label class="label" for="m-reset-code">6 位數驗證碼</label>
      <input class="input tracking-[0.3em]" id="m-reset-code" inputmode="numeric" autocomplete="one-time-code" maxlength="6"></div>
      <div><label class="label" for="m-reset-pw">新密碼</label>
      <input class="input" id="m-reset-pw" type="password" autocomplete="new-password" maxlength="72" aria-describedby="m-reset-pw-hint">
      <p class="hint" id="m-reset-pw-hint">至少 10 個字元，不能全是數字。用一句自己記得住的話最好記。</p></div>
      <div><label class="label" for="m-reset-pw2">再輸入一次</label>
      <input class="input" id="m-reset-pw2" type="password" autocomplete="new-password" maxlength="72"></div>`,
    submitLabel: '更新密碼',
    onSubmit: async () => {
      const code = $('#m-reset-code').value.normalize('NFKC').replace(/\s/g, '');
      const pw = $('#m-reset-pw').value;
      const errs = [];
      if (!/^\d{6}$/.test(code)) errs.push([$('#m-reset-code'), '驗證碼是 6 位數字']);
      if (pwProblem(pw)) errs.push([$('#m-reset-pw'), pwProblem(pw)]);
      else if (pw !== $('#m-reset-pw2').value) errs.push([$('#m-reset-pw2'), '兩次輸入的密碼不一樣']);
      if (!showErrors(errs)) return false;
      await api('reset-confirm', { email, code, newPassword: pw }, false);
      return true;
    },
  });
  if (done) {
    $('#login-email').value = email;
    $('#login-password').value = '';
    $('#login-password').focus();
    toast('密碼已更新，請用新密碼登入');
  }
}

async function openChangePassword() {
  const ok = await modal({
    title: '修改密碼',
    body: `<div><label class="label" for="m-pw">新密碼</label>
      <input class="input" id="m-pw" type="password" autocomplete="new-password" maxlength="72" aria-describedby="m-pw-hint">
      <p class="hint" id="m-pw-hint">至少 10 個字元，不能全是數字，不要和其他網站相同。用一句自己記得住的話最好記。</p></div>
      <div><label class="label" for="m-pw2">再輸入一次</label>
      <input class="input" id="m-pw2" type="password" autocomplete="new-password" maxlength="72"></div>`,
    submitLabel: '更新密碼',
    onSubmit: async () => {
      const pw = $('#m-pw').value;
      const errs = [];
      if (pwProblem(pw)) errs.push([$('#m-pw'), pwProblem(pw)]);
      else if (pw !== $('#m-pw2').value) errs.push([$('#m-pw2'), '兩次輸入的密碼不一樣']);
      if (!showErrors(errs)) return false;
      const { error } = await sb.auth.updateUser({ password: pw });
      if (error) {
        if (/at least \d+ characters|weak/i.test(error.message)) { setFieldError($('#m-pw'), '這組密碼太簡單，請換長一點的'); return false; }
        if (/different from the old/i.test(error.message)) { setFieldError($('#m-pw'), '新密碼不能和舊密碼一樣'); return false; }
        throw error;
      }
      return true;
    },
  });
  if (ok) toast('密碼已更新');
}

function resetState() {
  DRAFT = null;
  Object.assign(S, { session: null, profile: null, mine: null, budget: null, budgetAt: 0, lastBatch: null, lastBatchFor: null, dirty: false, homeTab: 'active' });
  window.RBAdmin?.reset?.();
  $$('form').forEach((f) => f.reset());
  clearErrors();
}

async function logout(msg) {
  resetState();
  try { await sb.auth.signOut(); } catch (_) { /* 離線也照樣清掉本機狀態 */ }
  authStorage.removeItem(AUTH_KEY);
  setPublic(false);
  go('#/');
  if (msg) toast(msg, 'warn');
}

/* ---------------- 我的報帳 ---------------- */

const HOME_TABS = [
  { key: 'active', label: '進行中', match: (r) => ['submitted', 'approved', 'returned'].includes(r.status) },
  { key: 'done', label: '已完成', match: (r) => r.status === 'done' },
  { key: 'closed', label: '已取消', match: (r) => ['cancelled', 'void'].includes(r.status) },
  { key: 'all', label: '全部', match: () => true },
];
const canEdit = (r) => r.status === 'returned' || (r.status === 'submitted' && taipeiToday() <= dayCutoff(r.reimbursement_date));
const canCancel = (r) => ['submitted', 'approved', 'returned'].includes(r.status);

async function renderHome() {
  showView('home', '我的報帳');
  const p = S.profile;
  $('#home-greeting').textContent = `${p.full_name}・${titleOf(p)}・每週日 23:59 截止下週的登記`;
  $('#home-account').textContent = `${p.full_name}（${titleOf(p)}・${ROLE_LABEL[p.role] || p.role}）`;
  $('#home-account-email').textContent = p.email;
  if (!S.mine) $('#home-list').innerHTML = loadingHtml;
  await loadMine(true);
  drawHome();
}

function drawHomeNext() {
  const today = taipeiToday();
  const mine = S.mine || [];
  const returned = mine.filter((r) => r.status === 'returned');
  const upcoming = mine.filter((r) => ['submitted', 'approved'].includes(r.status) && r.reimbursement_date >= today)
    .sort((a, b) => (a.reimbursement_date + a.arrival_time).localeCompare(b.reimbursement_date + b.arrival_time));
  const next = slotDays({ special: S.profile.can_special, limit: 12 }).find((o) => o.ok);
  $('#home-new').hidden = !next;
  let html = '';
  if (returned.length) {
    html += `<div class="notice-error mb-3"><strong>有 ${returned.length} 筆被退件</strong>，請看下面的退件原因，修改後重新送出。</div>`;
  }
  if (upcoming.length) {
    const first = upcoming[0];
    const same = upcoming.filter((r) => r.reimbursement_date === first.reimbursement_date);
    const times = [...new Set(same.map((r) => hhmm(r.arrival_time)))].join('、');
    const payees = [...new Set(same.map((r) => r.payee))].join('、');
    html += `<div class="rounded-ctl border border-line bg-white px-4 py-3">
      <p><span class="text-ink-2">下一次報帳</span>　<strong class="text-lg tabular-nums">${fmtDay(first.reimbursement_date)} ${esc(times)}</strong></p>
      <p class="text-[15px] text-ink-2 mt-0.5">${same.length} 筆・<span class="tabular-nums">${totalsText(same)}</span>・領錢人 ${esc(payees)}</p>
      <div class="flex flex-wrap items-center gap-x-5"><button type="button" class="btn-secondary btn-sm" data-action="print-forms-next">列印報帳單</button>
      <details class="mt-0"><summary class="cursor-pointer font-semibold min-h-[44px] inline-flex items-center">當天要帶的東西</summary>
        <div class="mb-2">${carryHtml(carryList(same))}</div></details></div></div>`;
    S.nextBatch = same;
  } else {
    html += `<div class="rounded-ctl border border-line bg-white px-4 py-3"><p>目前沒有要來報帳的單。<span class="text-ink-2">${next
      ? `下一個可以登記的報帳日是 <strong class="text-ink">${fmtDay(next.d)}</strong>，${fmtDay(dayCutoff(next.d))} 23:59 截止登記。`
      : '本學期已經沒有可以登記的報帳日；有急需請直接聯繫財務部。'}</span></p></div>`;
  }
  $('#home-next').innerHTML = html;
}

function recordRow(r) {
  const actions = [];
  if (canEdit(r)) actions.push(`<a class="btn-secondary btn-sm" href="#/edit/${encodeURIComponent(r.id)}">${r.status === 'returned' ? '修改後重新送出' : '修改'}</a>`);
  if (canCancel(r)) actions.push(`<button type="button" class="btn-ghost btn-sm" data-action="cancel-record" data-id="${esc(r.id)}">取消報帳</button>`);
  let note = '';
  if (r.status === 'returned' && r.review_note) note = `<p class="mt-1.5 text-[15px] text-red-900"><strong>退件原因：</strong>${esc(r.review_note)}</p>`;
  else if (r.review_note && ['submitted', 'approved', 'done'].includes(r.status)) note = `<p class="mt-1.5 text-[15px]"><strong>財務部備註：</strong>${esc(r.review_note)}</p>`;
  if (r.status === 'cancelled') note += `<p class="mt-1 text-[15px] text-ink-2">取消原因：${esc(r.cancel_reason || '—')}</p>`;
  if (r.status === 'void') note += `<p class="mt-1 text-[15px] text-ink-2">作廢原因：${esc(r.void_reason || '—')}</p>`;
  const actual = r.actual_amount != null && Number(r.actual_amount) !== Number(r.amount) ? `<span class="block text-[14px] font-normal text-ink-2">實際 ${money(r.actual_amount)}</span>` : '';
  return `<div class="px-4 py-3${r.status === 'returned' ? ' bg-red-50/60' : ''}">
    <div class="ls-line"><span class="font-semibold min-w-0 break-words">${esc(r.account_name)}</span><span class="font-semibold tabular-nums text-right whitespace-nowrap">${money(r.amount)}${actual}</span></div>
    <div class="ls-line text-[15px] mt-0.5"><span class="text-ink-2 min-w-0 tabular-nums">${hhmm(r.arrival_time)}・${esc(r.id)}・${esc(kindLabel(r))}・${esc(r.category_code)}・領錢人 ${esc(r.payee)}</span>
      <span class="st st-${esc(r.status)}">${esc(STATUS[r.status]?.label || r.status)}</span></div>
    ${note}
    ${actions.length ? `<div class="mt-2 flex flex-wrap gap-2">${actions.join('')}</div>` : ''}
  </div>`;
}

function drawHome() {
  drawHomeNext();
  const mine = S.mine || [];
  const tabs = HOME_TABS.map((t) => ({ ...t, count: mine.filter(t.match).length }));
  $('#home-tabs').innerHTML = tabsHtml('home-tab', tabs, S.homeTab, 'home-list');
  const list = $('#home-list');
  list.setAttribute('role', 'tabpanel');
  list.setAttribute('aria-labelledby', `home-tab-${S.homeTab}`);
  const tab = HOME_TABS.find((t) => t.key === S.homeTab);
  const rows = mine.filter(tab.match);
  if (!rows.length) { list.innerHTML = emptyHtml(S.homeTab === 'active' ? '沒有進行中的報帳。' : '這裡還沒有紀錄。'); return; }
  const asc = S.homeTab === 'active';
  const byDay = (a, b) => (asc ? 1 : -1) * a.reimbursement_date.localeCompare(b.reimbursement_date) || a.arrival_time.localeCompare(b.arrival_time) || a.id.localeCompare(b.id);
  // 退件的放最上面一組，其他依報帳日分組
  const groups = [];
  const ret = rows.filter((r) => r.status === 'returned').sort(byDay);
  if (asc && ret.length) groups.push({ label: '要修改', items: ret });
  for (const r of rows.filter((x) => !(asc && x.status === 'returned')).sort(byDay)) {
    const last = groups[groups.length - 1];
    if (last && last.d === r.reimbursement_date) last.items.push(r);
    else groups.push({ d: r.reimbursement_date, label: fmtDay(r.reimbursement_date, true), items: [r] });
  }
  list.innerHTML = `<div class="ls">${groups.map((g) => `<div class="ls-grp"><span>${esc(g.label)}・${g.items.length} 筆</span><span class="tabular-nums">${totalsText(g.items)}</span></div>${
    g.items.map(recordRow).join('')}`).join('')}</div>`;
}

async function cancelRecord(id) {
  const r = (S.mine || []).find((x) => x.id === id);
  if (!r) return;
  const ok = await modal({
    title: '取消這筆報帳？',
    body: `<p><strong>${esc(r.account_name)}</strong>・${money(r.amount)}<br><span class="text-ink-2">${fmtDay(r.reimbursement_date)} ${hhmm(r.arrival_time)}・${esc(r.id)}</span></p>
      <p class="text-ink-2">取消後不能復原，財務部會收到通知；之後需要再重新登記。</p>
      <div><label class="label" for="m-cancel-reason">取消原因<span class="optional">選填</span></label>
      <input class="input" id="m-cancel-reason" maxlength="200" autocomplete="off"></div>`,
    submitLabel: '取消這筆報帳',
    submitKind: 'danger',
    cancelLabel: '先不要',
    onSubmit: async () => {
      const reason = clean($('#m-cancel-reason').value);
      if (/[<>]/.test(reason)) { setFieldError($('#m-cancel-reason'), '不能包含 < 或 >'); return false; }
      await rpc('rb_cancel_record', { p_id: id, p_reason: reason });
      return true;
    },
  });
  if (!ok) return;
  kickMail();
  S.budget = null;
  toast('已取消，財務部會收到通知');
  await loadMine(true);
  drawHome();
}

/* ---------------- 登記／修改報帳 ---------------- */

const F = { editing: null, date: '', time: '', payee: '', department: '', note: '', items: [], seq: 0, days: [], proxyMode: false, proxy: null, people: [], fee: null };
// 登記到一半離開（例如不小心按到返回鍵），先記在這個分頁的記憶體裡，回到「登記報帳」時恢復；送出成功、登出就清掉
let DRAFT = null;
function keepDraft() {
  if ($('#view-form').hidden || F.editing || !S.dirty || !S.profile) return;
  DRAFT = { owner: S.profile.id, mode: F.proxyMode ? 'proxy' : 'self', proxyId: F.proxy?.id || '', date: F.date, time: F.time, payee: F.payee,
    department: F.department, note: F.note, items: F.items.map((it) => ({ ...it })), seq: F.seq };
}
const newItem = (over = {}) => ({ uid: ++F.seq, kind: '', channel: '', bdept: '', showDept: false, budgetId: '', manual: false, code: '', name: '', amount: '', ...over });
// 類型和「錢怎麼交回」合成一個選單
const KIND_OPTS = [
  { v: 'reimburse', label: '事後報帳', kind: 'reimburse', channel: '', desc: '自己先付了，帶發票或收據來領錢' },
  { v: 'advance', label: '預先支用', kind: 'advance', channel: '', desc: '活動前先領錢，用完再補單據' },
  { v: 'transfer', label: '匯款申請', kind: 'transfer', channel: '', desc: '請財務部直接匯款給廠商' },
  { v: 'income-cash', label: '報收入（現金）', kind: 'income', channel: 'cash', desc: '收到的現金帶來交回學生會' },
  { v: 'income-transfer', label: '報收入（匯款）', kind: 'income', channel: 'transfer', desc: '收到的錢匯進學生會帳戶' },
];
const kindVal = (it) => (it.kind === 'income' ? (it.channel ? `income-${it.channel}` : '') : it.kind);
const hasBudget = () => Boolean(S.budget && S.budget.length);
const isManual = (it) => it.manual || !hasBudget();
function itemName(it) {
  const n = clean(it.name);
  if (n) return n;
  const b = !isManual(it) ? budgetById(it.budgetId) : null;
  return b ? b.name : '';
}
function remainingFor(b) {
  let rem = Number(b.remaining) || 0;
  const r = F.editing;
  if (r && r.status === 'submitted' && String(r.budget_item_id) === String(b.id)) rem += Number(r.amount) || 0;
  return rem;
}

// 行政費個人額度：一級幹部 1,000、次長 500（規則在資料庫 rb_admin_fee_rules）；沒有額度的人回傳 null
async function loadFee(uid) {
  try {
    const rows = await rpc('rb_admin_fee_status', { p_user: uid || null });
    const f = (rows || [])[0];
    return f && Number(f.quota) > 0 && f.budget_item_id ? f : null;
  } catch (_) {
    return null;
  }
}
const feeItem = () => (F.fee ? budgetById(F.fee.budget_item_id) : null);
const isFeeItem = (it) => Boolean(F.fee && !isManual(it) && it.budgetId && String(it.budgetId) === String(F.fee.budget_item_id));
function feeAvail() {
  if (!F.fee) return 0;
  let a = Number(F.fee.remaining) || 0;
  const r = F.editing;
  if (r && r.status === 'submitted' && r.category_code === F.fee.category_code) a += Number(r.amount) || 0;
  return a;
}
const feeTotal = () => F.items.filter(isFeeItem).reduce((s, it) => s + (parseAmount(it.amount) || 0), 0);
const feeWho = () => (F.proxyMode ? (F.proxy?.full_name || '他') : '你');
// 代為登記換人時重新查額度；原本選了上一位的行政費科目就清掉
async function refreshFee() {
  const old = F.fee;
  F.fee = F.proxy ? await loadFee(F.proxy.id) : null;
  if (old && (!F.fee || String(F.fee.budget_item_id) !== String(old.budget_item_id))) {
    F.items.forEach((it) => { if (String(it.budgetId) === String(old.budget_item_id)) it.budgetId = ''; });
  }
  drawItems();
  drawSummary();
}

// 後台「代為登記」用：已核准的成員
async function loadPeople() {
  const list = await q(sb.from('rb_profiles').select('id, full_name, department, position, email, status').eq('status', 'active'));
  F.people = (list || []).sort((a, b) => DEPARTMENTS.indexOf(a.department) - DEPARTMENTS.indexOf(b.department)
    || a.full_name.localeCompare(b.full_name, 'zh-Hant'));
}
function drawProxy() {
  const groups = DEPARTMENTS.map((d) => [d, F.people.filter((u) => u.department === d)]).filter(([, l]) => l.length);
  $('#f-proxy').innerHTML = `<option value="">請選擇</option>${groups.map(([d, l]) => `<optgroup label="${esc(d)}">${
    l.map((u) => `<option value="${esc(u.id)}" ${F.proxy?.id === u.id ? 'selected' : ''}>${esc(u.full_name)}（${esc(u.position)}）</option>`).join('')}</optgroup>`).join('')}`;
}
const deptOptions = () => `${F.department ? '' : '<option value="">請先選申請人</option>'}${
  DEPARTMENTS.map((d) => `<option ${d === F.department ? 'selected' : ''}>${esc(d)}</option>`).join('')}`;

async function renderForm(editId, opts = {}) {
  const proxyMode = !editId && Boolean(opts.proxy);
  showView('form', editId ? '修改報帳' : proxyMode ? '代為登記報帳' : '登記報帳');
  $('#items').innerHTML = loadingHtml;
  const [, , fee] = await Promise.all([ensureBudget(true), proxyMode ? loadPeople() : loadMine(), proxyMode ? null : loadFee(null)]);
  F.fee = fee || null;
  F.editing = null;
  F.seq = 0;
  F.proxyMode = proxyMode;
  F.proxy = null;
  let restored = false;
  $('#form-notice').innerHTML = '';
  if (editId) {
    const r = (S.mine || []).find((x) => x.id === editId);
    if (!r || !canEdit(r)) {
      toast(r ? '這筆報帳單目前不能修改' : '找不到這筆報帳單', 'error');
      location.replace('#/');
      return;
    }
    F.editing = r;
    const b = budgetById(r.budget_item_id);
    Object.assign(F, { date: r.reimbursement_date, time: hhmm(r.arrival_time), payee: r.payee, department: r.department, note: '' });
    F.items = [newItem({
      kind: r.kind, channel: r.income_channel || '', bdept: b && formDepts().includes(b.department) ? b.department : defaultBDept(r.department),
      budgetId: b ? String(b.id) : '', manual: !b, code: b ? '' : r.category_code,
      name: b && r.account_name === b.name ? '' : r.account_name, amount: String(r.amount),
    })];
    if (r.status === 'returned' && r.review_note) {
      $('#form-notice').innerHTML = `<div class="notice-error mb-6"><strong>退件原因：</strong>${esc(r.review_note)}</div>`;
    }
  } else if (DRAFT && DRAFT.owner === S.profile.id && (DRAFT.mode || 'self') === (proxyMode ? 'proxy' : 'self')) {
    Object.assign(F, { date: DRAFT.date, time: DRAFT.time, payee: DRAFT.payee, department: DRAFT.department, note: DRAFT.note || '', seq: DRAFT.seq });
    F.items = DRAFT.items.map((it) => ({ ...it }));
    if (proxyMode) F.proxy = F.people.find((u) => u.id === DRAFT.proxyId) || null;
    if (proxyMode && F.proxy) F.fee = await loadFee(F.proxy.id);
    restored = true;
    $('#form-notice').innerHTML = `<div class="notice-warn mb-6 flex flex-wrap items-center justify-between gap-3"><p>已恢復你剛剛還沒送出的內容。</p>
      <button type="button" class="btn-secondary btn-sm" data-action="draft-clear">清空重填</button></div>`;
  } else if (proxyMode) {
    Object.assign(F, { date: opts.date || '', time: '', payee: '', department: '', note: '' });
    F.items = [newItem({ bdept: defaultBDept('') })];
  } else {
    Object.assign(F, { date: '', time: '', payee: S.profile.full_name, department: S.profile.department, note: '' });
    F.items = [newItem({ bdept: defaultBDept(S.profile.department) })];
  }
  $('#form-title').textContent = F.editing ? `修改報帳 ${F.editing.id}` : proxyMode ? '代為登記報帳' : '登記報帳';
  $('#form-meta').textContent = proxyMode
    ? '幫已核准的成員登記，不受報帳日、截止時間和暫停日限制。報帳單用他的名義送出，一樣要會計單位審核。'
    : '財務部會照這份登記準備現金；每週日 23:59 截止下週的登記。';
  $('#form-back').href = proxyMode ? '#/admin/records' : '#/';
  $('#form-back').textContent = proxyMode ? '← 回到總表' : '← 回到我的報帳';
  $('#proxy-sec').hidden = !proxyMode;
  if (proxyMode) { drawProxy(); $('#f-notify').checked = true; }
  $('#btn-submit-record').textContent = F.editing ? '儲存並重新送出' : proxyMode ? '代為登記並送出' : '確認送出';
  $('#f-note').closest('div').hidden = Boolean(F.editing);
  $('#f-payee').value = F.payee;
  $('#f-department').innerHTML = deptOptions();
  $('#f-note').value = F.editing ? '' : (F.note || '');
  F.days = proxyMode ? staffDays(F.date) : slotDays({ special: S.profile.can_special, limit: 10 });
  $('#kind-help').innerHTML = KIND_OPTS.map((k) => `<dt class="font-semibold text-ink">${k.label}</dt><dd>${k.desc}</dd>`).join('');
  S.dirty = restored;
  clearErrors($('#form-record'));
  drawDates();
  drawTimes();
  drawItems();
  drawSummary();
}

function drawDates() {
  if (F.date && !F.days.some((o) => o.d === F.date && o.ok)) { F.date = ''; F.time = ''; }
  const box = $('#date-options');
  if (F.proxyMode) {
    const s = S.settings;
    const today = taipeiToday();
    box.innerHTML = `${F.days.map((o) => {
      const tags = [o.d === today ? '今天' : '', o.type === 'special' ? '例會授權' : '', o.type === 'extra' ? '加開' : '',
        o.type !== 'other' && o.paused ? '暫停中' : '', o.type !== 'other' && !o.paused && o.closed && o.d >= today ? '已截止' : ''].filter(Boolean);
      return `<label class="chip"><input type="radio" class="sr-only" name="f-date" id="f-date-${o.d}" value="${o.d}" ${o.d === F.date ? 'checked' : ''}>${fmtDay(o.d)}${tags.map((x) => `・${x}`).join('')}</label>`;
    }).join('')}<span class="inline-flex flex-wrap items-center gap-2"><label class="text-[15px] text-ink-2" for="f-date-other">其他日期</label>
      <input class="input w-auto" type="date" id="f-date-other" min="${s.start_date}" max="${s.end_date}" autocomplete="off"></span>`;
    drawDateHint();
    return;
  }
  if (!F.days.length) {
    box.innerHTML = '<p class="notice-warn w-full">本學期已經沒有可以登記的報帳日了；有急需請直接聯繫財務部。</p>';
    $('#date-hint').textContent = '';
    return;
  }
  box.innerHTML = F.days.map((o) => `<label class="chip"${o.ok ? '' : ` title="${esc(o.paused ? `暫停：${o.paused}` : '已截止登記')}"`}>
      <input type="radio" class="sr-only" name="f-date" id="f-date-${o.d}" value="${o.d}" ${o.d === F.date ? 'checked' : ''} ${o.ok ? '' : 'disabled'}>${fmtDay(o.d)}${o.type === 'regular' ? '' : o.type === 'extra' ? '・加開' : '・例會授權'}</label>`).join('');
  drawDateHint();
}
const slotLabel = (o) => (o.type === 'extra' ? `加開報帳${o.reason ? `（${o.reason}）` : ''}` : o.type === 'special' ? '例會授權報帳' : '一般報帳');
function drawDateHint() {
  const o = F.days.find((x) => x.d === F.date);
  if (F.proxyMode) {
    $('#date-hint').textContent = `${o ? `${fmtDay(o.d)} 用${slotLabel(o)}時段 ${hhmm(o.win[0])}–${hhmm(o.win[1])}。` : ''}代為登記不受報帳日、截止時間和暫停日限制，標「已截止」「暫停中」的日子也可以選。`;
    return;
  }
  const off = F.days.filter((x) => !x.ok).map((x) => `${fmtDay(x.d)}${x.paused ? `暫停（${x.paused}）` : '已截止'}`);
  $('#date-hint').textContent = o
    ? `${slotLabel(o)} ${hhmm(o.win[0])}–${hhmm(o.win[1])}・${fmtDay(dayCutoff(o.d))} 23:59 截止登記`
    : `每週日 23:59 截止下週的登記。${off.length ? `${off.join('、')}。` : ''}`;
}

function drawTimes() {
  const box = $('#time-options');
  const o = F.days.find((x) => x.d === F.date);
  if (!o) { box.innerHTML = '<p class="hint mt-0">先選報帳日</p>'; return; }
  const step = Number(S.settings.slot_minutes) || 15;
  const times = [];
  for (let m = toMin(o.win[0]); m <= toMin(o.win[1]); m += step) times.push(fromMin(m));
  if (F.time && !times.includes(F.time)) F.time = '';
  box.innerHTML = times.map((t) => `<label class="chip"><input type="radio" class="sr-only" name="f-time" id="f-time-${t.replace(':', '')}" value="${t}" ${
    t === F.time ? 'checked' : ''}>${t}</label>`).join('');
}

function budgetLine(b) {
  if (F.fee && String(b.id) === String(F.fee.budget_item_id)) {
    const a = feeAvail();
    return `${esc(b.name)}・${esc(b.category_code)}・${esc(feeWho())}的行政費額度 ${money(F.fee.quota)}，這學期還可報 <strong class="${a <= 0 ? 'text-red-800' : 'text-ink'}">${money(a)}</strong>`;
  }
  if (b.is_income) return `${esc(b.name)}・${esc(b.category_code)}・預估收入 ${money(b.budget_amount)}・已入帳 ${money(b.used)}`;
  const rem = remainingFor(b);
  return `${esc(b.name)}・${esc(b.category_code)}・預算 ${money(b.budget_amount)}・剩 <strong class="${rem < 0 ? 'text-red-800' : 'text-ink'}">${money(rem)}</strong>`;
}

function overWarn(it) {
  if (isManual(it) || !it.budgetId || it.kind === 'income') return '';
  if (isFeeItem(it)) {
    const total = feeTotal();
    const avail = feeAvail();
    if (!parseAmount(it.amount) || total <= avail) return '';
    return F.proxyMode
      ? `<p class="font-semibold" style="color:#92400e">超過${esc(feeWho())}的行政費額度：這學期還可報 ${money(avail)}，這次合計 ${money(total)}。代為登記還是可以送出。</p>`
      : `<p class="font-semibold text-red-800">超過你的行政費額度：這學期還可報 ${money(avail)}，這次合計 ${money(total)}，請改金額。</p>`;
  }
  const b = budgetById(it.budgetId);
  const amt = parseAmount(it.amount);
  if (!b || b.is_income || !amt) return '';
  const rem = remainingFor(b);
  if (amt <= rem) return '';
  return `<p class="font-semibold" style="color:#92400e">超過剩餘預算 ${money(amt - rem)}，還是可以送出，會計單位會再確認。</p>`;
}

// 預算科目依「科」分組（代碼前三格），名稱「科｜目」只顯示「目」
function budgetGroups(list) {
  const out = [];
  for (const x of list) {
    const key = x.category_code.split('-').slice(0, 3).join('-');
    const [ke, mu] = x.name.includes('｜') ? x.name.split('｜') : [x.is_income ? '收入' : '其他', x.name];
    let g = out.find((y) => y.key === key && y.label === ke);
    if (!g) out.push(g = { key, label: ke, items: [] });
    g.items.push({ x, short: mu });
  }
  return out;
}

function itemHtml(it, i) {
  const u = it.uid;
  const p = `it-${u}`;
  const income = it.kind === 'income';
  const manual = isManual(it);
  const b = !manual ? budgetById(it.budgetId) : null;
  const own = defaultBDept(F.department);
  const lab = (f, t, extra = '') => `<label class="label it-lab" for="${p}-${f}">${t}${extra}</label>`;
  const kindSel = `<div class="it-kind">${lab('kind', '類型')}
    <select class="input" id="${p}-kind" data-f="kindsel" autocomplete="off"><option value="">請選擇</option>${
      KIND_OPTS.map((k) => `<option value="${k.v}" ${kindVal(it) === k.v ? 'selected' : ''}>${k.label}</option>`).join('')}</select></div>`;
  let budgetCell;
  if (hasBudget()) {
    const list = (S.budget || []).filter((x) => x.department === it.bdept && (!it.kind || x.is_income === income));
    const groups = budgetGroups(list);
    const fee = !income ? feeItem() : null;
    const feeOpt = fee && !list.includes(fee)
      ? `<optgroup label="行政費（個人額度）"><option value="${fee.id}" ${!manual && String(fee.id) === it.budgetId ? 'selected' : ''}>${
        esc(fee.name.split('｜').pop())}（${esc(fee.category_code)}）・${esc(feeWho())}還可報 ${money(feeAvail())}</option></optgroup>`
      : '';
    // 選了清單裡沒有的科目（例如以前選的行政費），還是要顯示出來
    const cur = !manual ? budgetById(it.budgetId) : null;
    const curOpt = cur && !list.includes(cur) && cur !== fee
      ? `<optgroup label="${esc(cur.department)}"><option value="${cur.id}" selected>${esc(cur.name)}（${esc(cur.category_code)}）</option></optgroup>` : '';
    budgetCell = `<div class="it-budget">${lab('budget', '預算科目')}
      <select class="input" id="${p}-budget" data-f="budgetId" autocomplete="off">
        <option value="">${list.length || fee ? '請選擇' : `${esc(it.bdept)}沒有${it.kind ? (income ? '收入' : '支出') : ''}科目`}</option>
        ${groups.map((g) => `<optgroup label="${esc(g.label)}">${g.items.map(({ x, short }) => `<option value="${x.id}" ${!manual && String(x.id) === it.budgetId ? 'selected' : ''}>${
          esc(short)}（${esc(x.category_code)}）${x.is_income ? '' : `・剩 ${money(remainingFor(x))}`}</option>`).join('')}</optgroup>`).join('')}
        ${feeOpt}${curOpt}
        <option disabled>──────────</option>
        ${it.bdept === own && !it.showDept ? '<option value="other">用其他部門的預算…</option>' : `<option value="own">改回 ${esc(own)} 的預算</option>`}
        <option value="manual" ${it.manual ? 'selected' : ''}>找不到科目？自己輸入代碼</option>
      </select>@@BX@@</div>`;
  } else {
    budgetCell = `<div class="it-budget">${lab('code', '類款代碼')}
      <input class="input tabular-nums" id="${p}-code" data-f="code" value="${esc(it.code)}" placeholder="例如 3-1-2-4" autocomplete="off" maxlength="12">@@BX@@</div>`;
  }
  const nameCell = '';
  const amountCell = `<div class="it-amount">${lab('amount', '金額（元）')}
    <input class="input tabular-nums text-right" id="${p}-amount" data-f="amount" value="${esc(it.amount)}" inputmode="numeric" autocomplete="off" maxlength="12" placeholder="0" aria-describedby="${p}-amount-warn"></div>`;
  // 下面一行：說明、預算餘額、其他部門、自己輸入代碼
  const sub = [];
  const ko = KIND_OPTS.find((k) => k.v === kindVal(it));
  if (ko) sub.push(`<span>${ko.label}：${ko.desc}</span>`);
  if (b) sub.push(`<span>${budgetLine(b)}</span>`);
  // 「預算屬於」和「自己輸入代碼」都跟預算科目有關，直接放在預算科目下拉選單下面（手機也一樣）
  let extra = '';
  if (hasBudget() && (it.showDept || it.bdept !== own)) {
    extra += `<div class="it-bx-row"><label class="it-bx-lab" for="${p}-bdept">預算屬於</label>
      <select class="input it-bx-in" id="${p}-bdept" data-f="bdept" autocomplete="off">${formDepts().map((d) => `<option value="${esc(d)}" ${d === it.bdept ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select>
      <p class="it-bx-note">用其他單位的預算時選這裡，上面的科目會換成該單位的</p></div>`;
  }
  if (manual) {
    if (hasBudget()) extra += `<div class="it-bx-row"><label class="it-bx-lab" for="${p}-code">類款代碼</label>
      <input class="input it-bx-in tabular-nums" id="${p}-code" data-f="code" value="${esc(it.code)}" placeholder="例如 3-1-2-4" autocomplete="off" maxlength="12">
      <p class="it-bx-note">四格用「-」隔開；收入第 2 格是 R</p></div>`;
    extra += `<div class="it-bx-row"><label class="it-bx-lab" for="${p}-name">科目名稱</label>
      <input class="input it-bx-in" id="${p}-name" data-f="name" value="${esc(it.name)}" maxlength="60" autocomplete="off" placeholder="會印在報帳單的科目名稱欄"></div>`;
  }
  budgetCell = budgetCell.replace('@@BX@@', () => (extra ? `<div class="it-bx">${extra}</div>` : ''));
  const subHtml = `${sub.length ? `<p>${sub.join('<span aria-hidden="true">　</span>')}</p>` : ''}<div id="${p}-amount-warn" aria-live="polite">${overWarn(it)}</div>`;
  const del = F.items.length > 1
    ? `<button type="button" class="icon-btn text-red-800" data-action="remove-item" data-uid="${u}" aria-label="刪除第 ${i + 1} 筆">✕</button>` : '';
  return `<div class="it" data-uid="${u}" id="${p}" role="group" aria-labelledby="${p}-n">
    <div class="it-n" id="${p}-n"><span class="lg:hidden">${F.editing ? '報帳內容' : `第 ${i + 1} 筆`}</span><span class="hidden lg:inline" aria-hidden="true">${i + 1}</span></div>
    ${kindSel}${budgetCell}${nameCell}${amountCell}
    <div class="it-x">${del}</div>
    <div class="it-sub" id="${p}-sub">${subHtml}</div>
  </div>`;
}

function drawItems() {
  const activeId = document.activeElement?.id;
  $('#items').innerHTML = F.items.map(itemHtml).join('');
  $('#btn-add-item').hidden = Boolean(F.editing) || F.items.length >= 10;
  $('#items-hint').textContent = F.editing ? '' : `一次最多 10 筆，目前 ${F.items.length} 筆`;
  if (activeId) document.getElementById(activeId)?.focus({ preventScroll: true });
}

function drawSummary() {
  const items = F.items.map((it) => ({ kind: it.kind, name: itemName(it), amount: parseAmount(it.amount) }));
  const total = totalsText(items);
  $('#items-total').textContent = /^合計/.test(total) ? total : `合計 ${total}`;
  schedulePreview();
  const when = F.date ? `${fmtDay(F.date)}${F.time ? ` ${F.time}` : ''}・` : '';
  $('#form-total').textContent = `${when}${items.length} 筆・${total}`;
  $('#form-carry').innerHTML = carryHtml(carryList(items));
}

// 右邊（手機在下面）即時預覽紙本報帳單：用跟列印一樣的程式畫
let previewTimer = 0;
function schedulePreview() {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(drawPreview, 120);
}
function draftRecords() {
  return F.items.filter((it) => it.kind && (it.kind !== 'income' || it.channel)).map((it, i) => {
    const manual = isManual(it);
    const b = !manual ? budgetById(it.budgetId) : null;
    return {
      id: `preview-${i}`, status: 'submitted', sheet_no: 1,
      reimbursement_date: F.date || '', arrival_time: F.time ? `${F.time}:00` : '',
      payee: clean(F.payee), department: F.department,
      kind: it.kind, income_channel: it.kind === 'income' ? it.channel : null,
      budget_item_id: b ? b.id : null,
      category_code: manual ? normCode(it.code) : (b ? b.category_code : ''),
      account_name: clean(it.name) || (b ? b.name : ''),
      amount: parseAmount(it.amount) || 0,
    };
  });
}
function drawPreview() {
  const box = $('#form-preview');
  if (!box || !window.RBForms) return;
  const drafts = draftRecords();
  if (!drafts.length) {
    $('#prev-count').textContent = '';
    box.innerHTML = '<p class="text-ink-2 text-[15px] py-6 text-center">選好每一筆的類型後，這裡會出現報帳單的樣子。</p>';
    return;
  }
  // 日期還沒選時，日期欄先留白
  const { pages, html } = window.RBForms.build(drafts);
  $('#prev-count').textContent = `共 ${pages.length} 張`;
  box.innerHTML = pages.map((pg, i) => `<figure class="pv-page">
      <figcaption>第 ${i + 1} 張・${esc(pg.label)}・${pg.rows.length} 筆</figcaption>
      <div class="pv-sheet" aria-hidden="true">${pg.html}</div></figure>`).join('');
  window.RBForms.ensureFont(html).catch(() => {});
}

function onFormChange(e) {
  const t = e.target;
  clearFieldError(t.type === 'radio' ? t.closest('fieldset') : t);
  if (t.id === 'f-date-other') clearFieldError(t.closest('fieldset'));
  if (t.id === 'f-proxy') {
    const prev = F.proxy;
    F.proxy = F.people.find((u) => u.id === t.value) || null;
    if (F.proxy) {
      // 領錢人、部門別還是預設值（空的或上一位的）才跟著換，自己改過的不動
      if (!clean(F.payee) || (prev && F.payee === prev.full_name)) { F.payee = F.proxy.full_name; $('#f-payee').value = F.payee; clearFieldError($('#f-payee')); }
      if (!F.department || (prev && F.department === prev.department)) {
        const old = defaultBDept(F.department);
        F.department = F.proxy.department;
        $('#f-department').innerHTML = deptOptions();
        clearFieldError($('#f-department'));
        F.items.forEach((it) => { if (!it.budgetId && !it.manual && it.bdept === old) it.bdept = defaultBDept(F.department); });
        drawItems();
      }
    }
    refreshFee();
  } else if (t.id === 'f-notify') {
    return;
  } else if (t.id === 'f-date-other') {
    const s = S.settings;
    const d = t.value;
    if (!d || d < s.start_date || d > s.end_date) return;
    if (!F.days.some((o) => o.d === d)) { F.days.push(staffDay(d)); F.days.sort((a, b) => a.d.localeCompare(b.d)); }
    F.date = d;
    drawDates();
    drawTimes();
    $(`#f-date-${d}`)?.focus();
  } else if (t.name === 'f-date') { F.date = t.value; drawTimes(); drawDateHint(); }
  else if (t.name === 'f-time') { F.time = t.value; }
  else if (t.id === 'f-department') {
    const old = defaultBDept(F.department);
    F.department = t.value;
    F.items.forEach((it) => { if (!it.budgetId && !it.manual && it.bdept === old) it.bdept = defaultBDept(F.department); });
    drawItems();
  } else {
    const box = t.closest('[data-uid]');
    const it = box && F.items.find((x) => x.uid === Number(box.dataset.uid));
    const f = t.dataset.f;
    if (!it || !f) return;
    if (f === 'kindsel') {
      const ko = KIND_OPTS.find((k) => k.v === t.value);
      it.kind = ko ? ko.kind : '';
      it.channel = ko ? ko.channel : '';
      const b = budgetById(it.budgetId);
      if (b && b.is_income !== (it.kind === 'income')) it.budgetId = '';
      drawItems();
    } else if (f === 'channel') {
      it.channel = t.value;
    } else if (f === 'bdept') {
      it.bdept = t.value;
      it.budgetId = '';
      drawItems();
    } else if (f === 'budgetId') {
      if (t.value === 'manual') { it.manual = true; it.budgetId = ''; }
      else if (t.value === 'other') { it.showDept = true; it.budgetId = ''; it.manual = false; }
      else if (t.value === 'own') { it.showDept = false; it.bdept = defaultBDept(F.department); it.budgetId = ''; it.manual = false; }
      else {
        it.manual = false;
        it.budgetId = t.value;
        const b = budgetById(t.value);
        if (b?.is_income && it.kind !== 'income') it.kind = 'income';
      }
      drawItems();
    }
  }
  S.dirty = true;
  drawSummary();
}

function onFormInput(e) {
  const t = e.target;
  clearFieldError(t);
  if (t.id === 'f-payee') F.payee = t.value;
  else if (t.id === 'f-note') F.note = t.value;
  else {
    const box = t.closest('[data-uid]');
    const f = t.dataset.f;
    if (!box || !['code', 'name', 'amount'].includes(f)) return;
    const it = F.items.find((x) => x.uid === Number(box.dataset.uid));
    it[f] = t.value;
    if (f === 'amount') {
      const rows = isFeeItem(it) ? F.items.filter(isFeeItem) : [it];
      rows.forEach((x) => { const w = $(`#it-${x.uid}-amount-warn`); if (w) w.innerHTML = overWarn(x); });
    }
  }
  S.dirty = true;
  drawSummary();
}

function validateForm() {
  const form = $('#form-record');
  clearErrors(form);
  const errs = [];
  if (F.proxyMode && !F.proxy) errs.push([$('#f-proxy'), '請選擇要幫哪一位成員登記']);
  if (!F.date) errs.push([$('#date-options').closest('fieldset'), '請選擇報帳日', $('#date-options input:not(:disabled)')]);
  else if (!F.time) errs.push([$('#time-options').closest('fieldset'), '請選擇大約幾點到', $('#time-options input')]);
  const payee = clean(F.payee);
  if (!payee || payee.length > 30 || /[<>]/.test(payee)) errs.push([$('#f-payee'), '請填實際領錢人姓名（1～30 字，不能包含 < 或 >）']);
  if (!DEPARTMENTS.includes(F.department)) errs.push([$('#f-department'), '請選擇部門別']);
  for (const it of F.items) {
    const p = `#it-${it.uid}`;
    if (!it.kind || (it.kind === 'income' && !it.channel)) errs.push([$(`${p}-kind`), '請選擇類型']);
    if (isManual(it)) {
      if (!/^\d{1,2}-(\d{1,2}|R)-\d{1,2}-\d{1,2}$/.test(normCode(it.code))) errs.push([$(`${p}-code`), '類款代碼格式不正確，例如 3-1-2-4']);
      if (!clean(it.name)) errs.push([$(`${p}-name`), '請填科目名稱']);
    } else if (!it.budgetId) {
      errs.push([$(`${p}-budget`), '請選擇預算科目；找不到可以選最後一項「自己輸入代碼」']);
    }
    if (clean(it.name).length > 60 || /[<>]/.test(it.name)) errs.push([$(`${p}-name`), '最多 60 字，不能包含 < 或 >']);
    if (!parseAmount(it.amount)) errs.push([$(`${p}-amount`), '請填 1～10,000,000 的整數金額']);
  }
  if (!F.proxyMode && F.fee && feeTotal() > feeAvail()) {
    const first = F.items.find(isFeeItem);
    errs.push([$(`#it-${first.uid}-amount`), `超過行政費額度，這學期還可報 ${money(feeAvail())}`]);
  }
  if (/[<>]/.test(F.note)) errs.push([$('#f-note'), '備註不能包含 < 或 >']);
  if (!showErrors(errs)) {
    toast(errs.length === 1 ? errs[0][1] : `有 ${errs.length} 個地方要修正`, 'error');
    return false;
  }
  return true;
}

function toPayload(it) {
  const manual = isManual(it);
  return {
    kind: it.kind,
    income_channel: it.kind === 'income' ? it.channel : null,
    budget_item_id: manual ? null : Number(it.budgetId),
    category_code: manual ? normCode(it.code) : '',
    account_name: clean(it.name),
    amount: String(parseAmount(it.amount)),
  };
}

async function onSubmitRecord(e) {
  e.preventDefault();
  if (!validateForm()) return;
  await withBusy($('#btn-submit-record'), async () => {
    try {
      if (F.editing) {
        await rpc('rb_update_record', {
          p_id: F.editing.id, p_date: F.date, p_time: F.time, p_payee: clean(F.payee), p_department: F.department, p_item: toPayload(F.items[0]),
        });
        S.dirty = false;
        S.budget = null;
        toast('已儲存修改，等會計單位重新審核');
        go('#/');
      } else if (F.proxyMode) {
        const who = F.proxy;
        const notify = $('#f-notify').checked;
        const rows = await rpc('rb_onsite_create', {
          p_submitter: who.id, p_date: F.date, p_time: F.time, p_payee: clean(F.payee), p_department: F.department,
          p_items: F.items.map(toPayload), p_note: clean(F.note) || null, p_notify: notify,
        });
        S.dirty = false;
        DRAFT = null;
        S.budget = null;
        S.lastBatch = rows || [];
        S.lastBatchFor = { name: who.full_name, email: who.email, notify };
        if (notify) kickMail();
        go('#/done');
      } else {
        const rows = await rpc('rb_submit_records', {
          p_date: F.date, p_time: F.time, p_payee: clean(F.payee), p_department: F.department,
          p_items: F.items.map(toPayload), p_note: clean(F.note) || null,
        });
        S.dirty = false;
        DRAFT = null;
        S.budget = null;
        S.lastBatch = rows || [];
        S.lastBatchFor = null;
        kickMail();
        go('#/done');
      }
    } catch (err) {
      toast(errText(err), 'error');
    }
  });
}

function calendarUrl(rows) {
  const r = rows[0];
  const d = r.reimbursement_date.replace(/-/g, '');
  const t1 = `${hhmm(r.arrival_time).replace(':', '')}00`;
  const t2 = `${fromMin(Math.min(toMin(r.arrival_time) + 30, 23 * 60 + 59)).replace(':', '')}00`;
  const details = `單號：${rows.map((x) => x.id).join('、')}\n${totalsText(rows)}\n領錢人：${r.payee}\n\n當天要帶：\n${
    carryList(rows).map((x) => `・${x}`).join('\n')}\n\n${location.origin}${location.pathname}`;
  const qs = new URLSearchParams({
    action: 'TEMPLATE', text: `學生會報帳（${rows.length} 筆）`, dates: `${d}T${t1}/${d}T${t2}`, ctz: 'Asia/Taipei', details, location: '政大學生會會辦',
  });
  return `https://calendar.google.com/calendar/render?${qs}`;
}

function renderSuccess() {
  const rows = S.lastBatch;
  if (!rows || !rows.length) { location.replace('#/'); return; }
  showView('success', '已登記報帳');
  const r = rows[0];
  const forWho = S.lastBatchFor;
  $('#success-title').textContent = forWho ? `已幫 ${forWho.name} 登記 ${rows.length} 筆報帳` : `已登記 ${rows.length} 筆報帳`;
  $('#success-sub').textContent = `${fmtDay(r.reimbursement_date)} ${hhmm(r.arrival_time)} 到會辦，領錢人 ${r.payee} 本人到場簽名。${
    forWho ? (forWho.notify ? `通知信會寄到 ${forWho.email}。` : '沒有寄信通知。') : `確認信會寄到 ${S.profile.email}。`}`;
  $('#success-home').href = forWho ? '#/admin/records' : '#/';
  $('#success-home').textContent = forWho ? '回到總表' : '回到我的報帳';
  $('#success-again').hidden = !forWho;
  $('#success-calendar').hidden = Boolean(forWho);
  $('#success-list').innerHTML = `<ul class="divide-y divide-line border-y border-line">${rows.map((x) => `<li class="flex justify-between gap-3 py-2.5">
      <span><span class="block font-semibold">${esc(x.account_name)}</span><span class="text-base text-ink-2">${esc(x.id)}・${esc(kindLabel(x))}・${esc(x.category_code)}</span></span>
      <span class="font-semibold tabular-nums whitespace-nowrap">${money(x.amount)}</span></li>`).join('')}</ul>
    <p class="text-right mt-2 font-bold">${totalsText(rows)}</p>`;
  $('#success-carry').innerHTML = carryHtml(carryList(rows));
  $('#success-calendar').href = calendarUrl(rows);
}

/* ---------------- 事件 ---------------- */

const ACTIONS = {
  'draft-clear': async () => { DRAFT = null; S.dirty = false; await renderForm(null); },
  'print-forms-batch': async () => { await ensureBudget(); await window.RBForms.arrange(S.lastBatch || []); },
  'print-forms-next': async () => { await ensureBudget(); await window.RBForms.arrange(S.nextBatch || []); },
  'show-register': () => { renderAuth('register'); $('#reg-department').focus(); },
  'show-login': () => { renderAuth('login'); $('#login-email').focus(); },
  'open-forgot': () => openForgot(),
  'refresh-profile': async (el) => {
    await withBusy(el, async () => {
      try { await loadProfile(); } catch (e) { toast(errText(e), 'error'); }
      if (S.profile?.status === 'pending') toast('還在等財務部核准', 'warn');
      route();
    });
  },
  logout: () => logout(),
  'open-change-password': () => openChangePassword(),
  'cancel-record': (el) => cancelRecord(el.dataset.id),
  'add-item': () => {
    if (F.items.length >= 10) return;
    const last = F.items[F.items.length - 1];
    F.items.push(newItem({ kind: last?.kind || '', channel: last?.channel || '', bdept: last?.bdept || defaultBDept(F.department) }));
    drawItems();
    drawSummary();
    const it = F.items[F.items.length - 1];
    $(`#it-${it.uid}`).scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
    ($(`#it-${it.uid} input:checked`) || $(`#it-${it.uid} input`))?.focus({ preventScroll: true });
  },
  'remove-item': (el) => {
    const uid = Number(el.dataset.uid);
    const idx = F.items.findIndex((x) => x.uid === uid);
    F.items = F.items.filter((x) => x.uid !== uid);
    drawItems();
    drawSummary();
    const next = F.items[Math.max(0, idx - 1)];
    if (next) $(`#it-${next.uid} legend`)?.closest('fieldset')?.querySelector('input')?.focus();
    toast('已刪除一筆');
  },
  'close-dialog': (el) => el.closest('dialog')?.close(),
};

function bindStatic() {
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const fn = ACTIONS[el.dataset.action] || window.RBAdmin?.actions?.[el.dataset.action];
    if (!fn) return;
    e.preventDefault();
    fn(el, e);
  });
  for (const d of $$('dialog')) d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
  $('#form-login').addEventListener('submit', onLogin);
  $('#login-public').addEventListener('change', refreshGoogleLogin);
  $('#form-register').addEventListener('submit', onRegister);
  $('#reg-department').addEventListener('change', drawPositions);
  $('#form-record').addEventListener('submit', onSubmitRecord);
  $('#form-record').addEventListener('change', onFormChange);
  $('#form-record').addEventListener('input', onFormInput);
  bindTabs($('#home-tabs'), (key) => { S.homeTab = key; drawHome(); });
  window.addEventListener('hashchange', route);
  window.addEventListener('beforeunload', (e) => {
    if (S.dirty && !$('#view-form').hidden) { e.preventDefault(); e.returnValue = ''; }
  });
  for (const ev of ['pointerdown', 'keydown', 'scroll', 'touchstart']) {
    window.addEventListener(ev, () => { S.lastActive = Date.now(); }, { passive: true });
  }
  const idleCheck = () => {
    if (S.profile && ['admin', 'finance', 'accountant'].includes(S.profile.role) && Date.now() - S.lastActive > IDLE_LIMIT_MS) {
      logout('後台閒置超過 30 分鐘，已自動登出');
    }
  };
  setInterval(idleCheck, 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) idleCheck(); });
}

async function boot() {
  bindStatic();
  const pub = loadPublic();
  const { data } = await sb.auth.getSession();
  S.session = data?.session || null;
  await pub;
  if (S.session && window.NccusaMfaGate && !(await window.NccusaMfaGate.check(sb))) S.session = null;
  if (S.session) S.session = (await sb.auth.getSession()).data.session;
  if (S.session) {
    try { await loadProfile(); } catch (e) { toast(errText(e), 'error'); }
  }
  sb.auth.onAuthStateChange((event, session) => {
    if (event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') S.session = session;
    if (event === 'SIGNED_OUT') {
      setTimeout(() => {
        if (S.session) { resetState(); go('#/'); toast('登入已失效，請重新登入', 'warn'); }
      }, 0);
    }
  });
  await route();
}

window.RB = {
  S, F, sb, api, rpc, q, $, $$, esc, money, clean, normCode, isEmail, hhmm, parseAmount, taipeiToday, addDays, dow, cutoffOf, dayCutoff,
  fmtDay, fmtTime, toMin, fromMin, kindLabel, titleOf, totalsText, loadingHtml, emptyHtml, validPositions,
  errText, toast, setFieldError, clearErrors, formAlert, showErrors, withBusy, modal, openSheet, tabsHtml, bindTabs,
  perm, isStaff, isHead, isAdmin, showView, go, route, ensureBudget, budgetById, budgetDepts, defaultBDept, slotDays, carryList, carryHtml,
  kickMail, loadPublic, setOnline, reducedMotion,
  DEPARTMENTS, WEEK, KINDS, KIND_NAME, STATUS, ROLE_LABEL, FINANCE_MAIL,
};

window.addEventListener('DOMContentLoaded', boot);

// 安裝到桌面／主畫面用（只在正式網址註冊，本機測試不註冊）
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
