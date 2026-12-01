/* 政大學生會財務部 線上報帳：後台（財務部、會計單位、管理員）
 * 權限以資料庫為準（RLS＋RPC 會再檢查角色）；這裡只決定畫面上出現哪些按鈕。
 */
'use strict';

(() => {
  const RB = window.RB;
  const {
    S, sb, api, rpc, q, $, $$, esc, money, clean, normCode, isEmail, hhmm, taipeiToday, fmtDay, fmtTime, kindLabel, titleOf,
    totalsText, loadingHtml, emptyHtml, errText, toast, setFieldError, clearErrors, formAlert, showErrors, withBusy, modal,
    openSheet, tabsHtml, bindTabs, perm, isAdmin, kickMail, DEPARTMENTS, WEEK, STATUS, ROLE_LABEL,
  } = RB;

  const A = {
    records: null, users: null, emails: null, mailLeft: null, bound: false, current: 'records', badges: {}, lastOpen: '',
    recTab: null, recLimit: 200, filters: { search: '', date: '', dept: '' },
    dayDate: '', daySearch: '', userTab: 'pending', userSearch: '', mailTab: 'all',
    budget: { dept: '', search: '', mode: 'all' },
  };

  const ICON = {
    records: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
    day: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
    budget: '<path d="M21.21 15.89A10 10 0 1 1 8 2.83"/><path d="M22 12A10 10 0 0 0 12 2v10z"/>',
    users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
    mail: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 6-10 7L2 6"/>',
    settings: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
    log: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  };
  const icon = (k) => `<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICON[k]}</svg>`;

  const PAGES = [
    { key: 'records', label: '總表', title: '報帳總表', can: () => perm('view') },
    { key: 'day', label: '當日', title: '報帳當日', can: () => perm('view') },
    { key: 'budget', label: '預算', title: '預算科目', can: () => perm('view') },
    { key: 'users', label: '人員', title: '人員與權限', can: isAdmin },
    { key: 'mail', label: '寄信', title: '寄信紀錄', can: () => perm('mail') },
    { key: 'settings', label: '設定', title: '設定', can: isAdmin },
    { key: 'log', label: '紀錄', title: '操作紀錄', can: isAdmin },
  ];

  const KIND_OPTS = [['reimburse', '事後報帳'], ['advance', '預先支用'], ['transfer', '匯款申請'], ['income:cash', '報收入（現金）'], ['income:transfer', '報收入（匯款）']];
  const LIVE = (r) => !['cancelled', 'void'].includes(r.status);
  const sum = (list, f = (x) => x.amount) => list.reduce((s, x) => s + (Number(f(x)) || 0), 0);
  const tag = (s) => `<span class="tag-${esc(s)}">${esc(STATUS[s]?.label || s)}</span>`;
  const stat = (label, value, sub = '') => `<div class="stat"><p class="stat-label">${esc(label)}</p><p class="stat-value">${esc(value)}</p>${
    sub ? `<p class="text-base text-ink-2 mt-0.5">${esc(sub)}</p>` : ''}</div>`;
  const submitterTitle = (r) => titleOf({ department: r.submitter_department, position: r.submitter_position });
  const userName = (id) => (A.users || []).find((u) => u.id === id)?.full_name || (id && id === S.profile?.id ? S.profile.full_name : '');
  const nowTime = () => new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit' });
  function debounce(fn, ms) {
    let t;
    return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
  }
  function parseActual(v) {
    const s = String(v ?? '').normalize('NFKC').replace(/[\s,]/g, '');
    if (!/^\d{1,8}$/.test(s) || Number(s) > 10000000) return null;
    return Number(s);
  }
  function budgetOptions(selected) {
    return RB.budgetDepts().map((d) => {
      const items = (S.budget || []).filter((b) => b.department === d);
      return `<optgroup label="${esc(d)}">${items.map((b) => `<option value="${b.id}" ${String(b.id) === String(selected ?? '') ? 'selected' : ''}>${
        esc(b.name)}（${esc(b.category_code)}）${b.is_income ? '・收入' : ''}</option>`).join('')}</optgroup>`;
    }).join('');
  }
  function focusOpen(id) {
    if (!id) return;
    const el = $$(`[data-action="open-record"][data-id="${CSS.escape(id)}"]`).find((x) => x.offsetParent !== null);
    el?.focus();
  }

  /* ---------------- 載入資料 ---------------- */

  async function loadRecords(force = false) {
    if (A.records && !force) return;
    A.records = await q(sb.from('rb_records').select('*').order('reimbursement_date', { ascending: false })
      .order('arrival_time', { ascending: true }).order('id', { ascending: true }).limit(5000));
  }
  async function loadUsers(force = false) {
    if (A.users && !force) return;
    A.users = await q(sb.from('rb_profiles').select('*').order('created_at', { ascending: false }));
  }

  /* ---------------- 導覽 ---------------- */

  function drawNav(current) {
    const pages = PAGES.filter((p) => p.can());
    const n = (k) => A.badges[k] || 0;
    $('#admin-rail-list').innerHTML = pages.map((p) => `<li><a class="rail-link" href="#/admin/${p.key}" ${p.key === current ? 'aria-current="page"' : ''}>${
      icon(p.key)}<span>${p.label}</span>${n(p.key) ? `<span class="badge-dot"><span class="sr-only">，待處理 </span>${n(p.key)}</span>` : ''}</a></li>`).join('');
    $('#admin-menu-list').innerHTML = pages.map((p) => `<li><a class="relative flex items-center gap-3 min-h-[52px] px-4 rounded-xl font-semibold ${
      p.key === current ? 'bg-brand-soft text-brand' : 'text-ink hover:bg-neutral-100'}" href="#/admin/${p.key}" ${p.key === current ? 'aria-current="page"' : ''}>${
      icon(p.key)}<span class="flex-1">${p.title}</span>${n(p.key) ? `<span class="rounded-full bg-red-700 text-white text-[13px] px-2"><span class="sr-only">待處理 </span>${n(p.key)}</span>` : ''}</a></li>`).join('');
    $('#admin-mobile-current').textContent = (PAGES.find((p) => p.key === current) || {}).title || '';
  }

  async function updateBadges() {
    try {
      const b = {};
      await loadRecords();
      b.records = A.records.filter((r) => r.status === (perm('review') ? 'submitted' : 'approved')).length;
      if (isAdmin()) {
        await loadUsers();
        b.users = A.users.filter((u) => u.status === 'pending').length;
      }
      if (perm('mail')) {
        const { count } = await sb.from('rb_email_queue').select('id', { count: 'exact', head: true }).in('status', ['failed', 'blocked']);
        b.mail = count || 0;
      }
      A.badges = b;
      drawNav(A.current);
    } catch (_) { /* 徽章失敗不影響主要畫面 */ }
  }

  async function render(path) {
    bindOnce();
    const key = path.replace(/^\//, '').split('/')[0] || 'records';
    const page = PAGES.find((p) => p.key === key);
    if (!page || !page.can()) { location.replace('#/admin/records'); return; }
    A.current = key;
    RB.showView(`admin-${key}`, page.title);
    drawNav(key);
    await RENDER[key]();
    updateBadges();
  }

  async function afterChange({ mail = true } = {}) {
    if ($('#dlg-sheet').open) $('#dlg-sheet').close();
    if (mail) kickMail();
    await Promise.all([loadRecords(true), RB.ensureBudget(true)]);
    if (A.current === 'records') drawRecords();
    if (A.current === 'day') { drawDayChips(); drawDay(); }
    focusOpen(A.lastOpen);
    updateBadges();
  }

  /* ---------------- 報帳總表 ---------------- */

  const REC_TABS = [
    { key: 'submitted', label: '待審核', match: (r) => r.status === 'submitted' },
    { key: 'approved', label: '待撥款', match: (r) => r.status === 'approved' },
    { key: 'returned', label: '退件', match: (r) => r.status === 'returned' },
    { key: 'done', label: '已完成', match: (r) => r.status === 'done' },
    { key: 'closed', label: '已取消・作廢', match: (r) => !LIVE(r) },
    { key: 'all', label: '全部', match: () => true },
  ];
  const byTime = (a, b) => (a.reimbursement_date + a.arrival_time).localeCompare(b.reimbursement_date + b.arrival_time) || a.id.localeCompare(b.id);

  function recFiltered() {
    const f = A.filters;
    const s = clean(f.search).toLowerCase();
    return (A.records || []).filter((r) => (!f.date || r.reimbursement_date === f.date) && (!f.dept || r.department === f.dept)
      && (!s || [r.id, r.submitter_name, r.payee, r.account_name, r.category_code, r.submitter_email].some((x) => String(x || '').toLowerCase().includes(s))));
  }

  async function renderRecords() {
    if (!A.recTab) A.recTab = perm('review') ? 'submitted' : 'approved';
    $('#btn-export').hidden = !perm('export');
    $('#btn-summary').hidden = !perm('mail');
    if (!A.records) $('#rec-list').innerHTML = loadingHtml;
    await Promise.all([loadRecords(true), RB.ensureBudget(), loadUsers()]);
    const dates = [...new Set(A.records.map((r) => r.reimbursement_date))].sort().reverse();
    if (A.filters.date && !dates.includes(A.filters.date)) A.filters.date = '';
    $('#rec-date').innerHTML = `<option value="">全部日期</option>${dates.map((d) => `<option value="${d}" ${d === A.filters.date ? 'selected' : ''}>${fmtDay(d, true)}</option>`).join('')}`;
    $('#rec-dept').innerHTML = `<option value="">全部部門</option>${DEPARTMENTS.map((d) => `<option ${d === A.filters.dept ? 'selected' : ''}>${esc(d)}</option>`).join('')}`;
    $('#rec-search').value = A.filters.search;
    drawRecords();
  }

  const recRow = (r) => `<tr data-row="${esc(r.id)}" class="cursor-pointer">
    <td class="whitespace-nowrap">${fmtDay(r.reimbursement_date)}<br><span class="text-ink-2">${hhmm(r.arrival_time)}</span></td>
    <td><button type="button" class="link-btn whitespace-nowrap" data-action="open-record" data-id="${esc(r.id)}">${esc(r.id)}</button></td>
    <td>${esc(r.submitter_name)}<br><span class="text-ink-2">${esc(r.department)}${r.payee !== r.submitter_name ? `・領錢人 ${esc(r.payee)}` : ''}</span></td>
    <td>${esc(kindLabel(r))}<br><span class="text-ink-2">${esc(r.account_name)}（${esc(r.category_code)}）</span></td>
    <td class="num font-semibold">${money(r.amount)}${r.actual_amount != null && Number(r.actual_amount) !== Number(r.amount)
      ? `<br><span class="text-ink-2 font-normal">實際 ${money(r.actual_amount)}</span>` : ''}</td>
    <td>${tag(r.status)}</td>
  </tr>`;
  const recCard = (r) => `<button type="button" class="card p-4 w-full text-left block hover:border-brand-line" data-action="open-record" data-id="${esc(r.id)}">
    <span class="flex justify-between gap-3"><span class="text-base text-ink-2">${fmtDay(r.reimbursement_date)} ${hhmm(r.arrival_time)}・${esc(r.id)}</span>${tag(r.status)}</span>
    <span class="mt-1 flex justify-between gap-3"><span class="font-bold">${esc(r.submitter_name)}<span class="font-normal text-ink-2">・${esc(r.department)}</span></span>
      <span class="font-bold tabular-nums">${money(r.amount)}</span></span>
    <span class="block text-base text-ink-2">${esc(kindLabel(r))}・${esc(r.account_name)}</span>
  </button>`;

  function drawRecords() {
    const base = recFiltered();
    const by = (st) => base.filter((r) => r.status === st);
    const done = by('done');
    $('#records-stats').innerHTML = [
      stat('待審核', `${by('submitted').length} 筆`, totalsText(by('submitted'))),
      stat('待撥款', `${by('approved').length} 筆`, totalsText(by('approved'))),
      stat('退件待修改', `${by('returned').length} 筆`, '等申請人修改後重送'),
      stat('已完成', `${done.length} 筆`, totalsText(done, (x) => x.actual_amount ?? x.amount)),
    ].join('');
    const tabs = REC_TABS.map((t) => ({ ...t, count: base.filter(t.match).length }));
    $('#rec-tabs').innerHTML = tabsHtml('rec-tab', tabs, A.recTab, 'rec-list');
    const tab = REC_TABS.find((t) => t.key === A.recTab);
    const rows = base.filter(tab.match);
    if (['submitted', 'approved', 'returned'].includes(A.recTab)) rows.sort(byTime);
    const list = $('#rec-list');
    list.setAttribute('role', 'tabpanel');
    list.setAttribute('aria-labelledby', `rec-tab-${A.recTab}`);
    if (!rows.length) { list.innerHTML = emptyHtml('沒有符合的報帳單。'); return; }
    const shown = rows.slice(0, A.recLimit);
    const more = rows.length - shown.length;
    list.innerHTML = `<div class="card hidden md:block"><div class="table-wrap"><table class="table">
        <caption class="sr-only">${esc(tab.label)}的報帳單，共 ${rows.length} 筆</caption>
        <thead><tr><th scope="col">報帳日</th><th scope="col">單號</th><th scope="col">申請人</th><th scope="col">類型・科目</th><th scope="col" class="num">金額</th><th scope="col">狀態</th></tr></thead>
        <tbody>${shown.map(recRow).join('')}</tbody></table></div></div>
      <div class="md:hidden space-y-3">${shown.map(recCard).join('')}</div>
      ${more ? `<div class="mt-4 text-center"><button type="button" class="btn-secondary" data-action="rec-more">再顯示 ${Math.min(200, more)} 筆（還有 ${more} 筆）</button></div>` : ''}`;
  }

  function exportCsv() {
    const tab = REC_TABS.find((t) => t.key === A.recTab);
    const rows = recFiltered().filter(tab.match).sort(byTime);
    if (!rows.length) { toast('沒有可以匯出的資料', 'warn'); return; }
    const head = ['單號', '報帳日', '到達時間', '申請人', '申請人單位', 'Email', '實際領錢人', '部門別', '類型', '收支', '類款代碼', '科目名稱',
      '申請金額', '實際金額', '狀態', '審核備註', '取消原因', '作廢原因', '備註', '登記時間'];
    const safe = (v) => {
      let s = String(v ?? '');
      if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // 防止試算表把內容當公式執行
      return `"${s.replace(/"/g, '""')}"`;
    };
    const lines = [head, ...rows.map((r) => [r.id, r.reimbursement_date, hhmm(r.arrival_time), r.submitter_name, submitterTitle(r), r.submitter_email,
      r.payee, r.department, kindLabel(r), r.flow_type, r.category_code, r.account_name, r.amount, r.actual_amount ?? '', STATUS[r.status]?.label || r.status,
      r.review_note, r.cancel_reason, r.void_reason, r.note, fmtTime(r.created_at)])].map((cols) => cols.map(safe).join(','));
    const blob = new Blob([`﻿${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `報帳總表_${tab.label}_${taipeiToday()}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast(`已匯出 ${rows.length} 筆`);
  }

  async function sendSummary() {
    const to = S.settings?.finance_email || '';
    const ok = await modal({
      title: '寄報帳總表？',
      body: `<p>會把目前所有有效的報帳單（待審核、待撥款、退件、已完成）整理成一封信，寄到財務部信箱 <strong>${esc(to)}</strong>。</p>
        <p class="text-ink-2">這封信只寄給財務部自己，不會寄給成員。</p>`,
      submitLabel: '寄出總表',
      onSubmit: async () => {
        const r = await api('admin-summary-email');
        const st = r.email?.status;
        if (st === 'sent') toast(`總表已寄到 ${to}`);
        else if (r.skipped) toast('總表已排進寄信佇列，但 Gmail 還沒授權，暫時寄不出去', 'warn');
        else toast(`總表狀態：${MAIL_STATUS[st]?.[0] || st || '未知'}${r.email?.error ? `（${r.email.error}）` : ''}`, st === 'failed' || st === 'blocked' ? 'error' : 'warn');
        return true;
      },
    });
    if (ok) updateBadges();
  }

  /* ---------------- 單據詳情（右側抽屜） ---------------- */

  function fixFields(r) {
    const kv = r.kind === 'income' ? `income:${r.income_channel}` : r.kind;
    return `<div class="grid sm:grid-cols-2 gap-3">
        <div><label class="label" for="fx-kind">類型</label><select class="input" id="fx-kind" autocomplete="off">${KIND_OPTS.map(([v, l]) => `<option value="${v}" ${v === kv ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
        <div><label class="label" for="fx-dept">部門別</label><select class="input" id="fx-dept" autocomplete="off">${DEPARTMENTS.map((d) => `<option ${d === r.department ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select></div>
      </div>
      <div><label class="label" for="fx-budget">預算科目</label><select class="input" id="fx-budget" autocomplete="off">
        <option value="">不對應預算科目（用下面的代碼）</option>${budgetOptions(r.budget_item_id)}</select></div>
      <div class="grid sm:grid-cols-[150px_1fr] gap-3">
        <div><label class="label" for="fx-code">類款代碼</label><input class="input" id="fx-code" value="${esc(r.category_code)}" autocomplete="off" maxlength="12"></div>
        <div><label class="label" for="fx-name">科目名稱</label><input class="input" id="fx-name" value="${esc(r.account_name)}" autocomplete="off" maxlength="60"></div>
      </div>
      <p class="hint mt-0">選了預算科目，代碼會自動改成那個科目的代碼。</p>
      <div class="max-w-xs"><label class="label" for="fx-amount">申請金額（元）</label><input class="input tabular-nums" id="fx-amount" value="${esc(r.amount)}" inputmode="numeric" autocomplete="off" maxlength="12"></div>`;
  }

  function collectFix(r) {
    const fix = {};
    const kv = $('#fx-kind').value;
    if (kv !== (r.kind === 'income' ? `income:${r.income_channel}` : r.kind)) {
      const [kind, ch] = kv.split(':');
      fix.kind = kind;
      fix.income_channel = ch || null;
    }
    const bud = $('#fx-budget').value;
    if (bud !== String(r.budget_item_id ?? '')) {
      fix.budget_item_id = bud || null;
      const oldB = RB.budgetById(r.budget_item_id);
      if (bud && clean($('#fx-name').value) === clean(r.account_name) && (!oldB || clean(oldB.name) === clean(r.account_name))) fix.account_name = '';
    }
    // 比較前兩邊都先正規化（全形｜和半形| 視為相同），沒改的欄位不送
    const code = normCode($('#fx-code').value);
    if (code !== normCode(r.category_code)) fix.category_code = code;
    const name = clean($('#fx-name').value);
    if (name !== clean(r.account_name) && !('account_name' in fix)) fix.account_name = name;
    const dept = $('#fx-dept').value;
    if (dept !== r.department) fix.department = dept;
    const amtRaw = $('#fx-amount').value;
    const amt = RB.parseAmount(amtRaw);
    if (!amt) { setFieldError($('#fx-amount'), '請填 1～10,000,000 的整數'); $('#fx-box').open = true; $('#fx-amount').focus(); return false; }
    if (amt !== Number(r.amount)) fix.amount = String(amt);
    if ('account_name' in fix && fix.account_name !== '' && (!fix.account_name || /[<>]/.test(fix.account_name))) {
      setFieldError($('#fx-name'), '科目名稱 1～60 字，不能包含 < 或 >');
      $('#fx-box').open = true;
      $('#fx-name').focus();
      return false;
    }
    return fix;
  }

  const actualField = (r, label) => `<div class="max-w-xs"><label class="label" for="sh-actual">${label}（元）</label>
    <input class="input tabular-nums" id="sh-actual" value="${esc(r.actual_amount ?? r.amount)}" inputmode="numeric" autocomplete="off" maxlength="12" aria-describedby="sh-actual-hint">
    <p class="hint" id="sh-actual-hint">和申請金額不同時（例如預支沒用完、收入多收）請改成實際金額。</p></div>`;

  function openRecord(id) {
    const r = (A.records || []).find((x) => x.id === id);
    if (!r) return;
    A.lastOpen = id;
    const b = RB.budgetById(r.budget_item_id);
    const dl = (rows) => `<dl class="grid grid-cols-[6.5em_1fr] gap-x-4 gap-y-2">${rows.map(([k, v]) => `<dt class="text-ink-2">${k}</dt><dd class="min-w-0 break-words">${v}</dd>`).join('')}</dl>`;
    const hist = [['登記', `${fmtTime(r.created_at)}${r.created_by && r.created_by !== r.submitter_id ? `・${esc(userName(r.created_by) || '財務部')}現場補登` : ''}`]];
    if (r.reviewed_at) hist.push([r.status === 'returned' ? '退件' : '審核', `${fmtTime(r.reviewed_at)}・${esc(userName(r.reviewed_by))}`]);
    if (r.paid_at) hist.push(['完成', `${fmtTime(r.paid_at)}・${esc(userName(r.paid_by))}`]);
    if (r.status === 'cancelled') hist.push(['取消', esc(r.cancel_reason || '')]);
    if (r.voided_at) hist.push(['作廢', `${fmtTime(r.voided_at)}・${esc(userName(r.voided_by))}・${esc(r.void_reason)}`]);
    let body = `<div class="flex flex-wrap items-center gap-2">${tag(r.status)}<span class="text-ink-2">${esc(STATUS[r.status]?.hint || '')}</span></div>
      <p class="text-3xl font-bold tabular-nums">${money(r.amount)}${r.actual_amount != null ? `<span class="block text-base font-normal text-ink-2">實際 ${money(r.actual_amount)}</span>` : ''}</p>
      ${dl([
        ['報帳時間', `${fmtDay(r.reimbursement_date, true)} ${hhmm(r.arrival_time)}`],
        ['申請人', `${esc(r.submitter_name)}（${esc(submitterTitle(r))}）<br><a class="inline-flex items-center min-h-[44px] underline underline-offset-4 break-all" href="mailto:${esc(r.submitter_email)}">${esc(r.submitter_email)}</a>`],
        ['實際領錢人', esc(r.payee)],
        ['部門別', esc(r.department)],
        ['類型', esc(kindLabel(r))],
        ['科目', `${esc(r.account_name)}<br><span class="text-ink-2">${esc(r.category_code)}${b ? (b.is_income ? '' : `・預算剩 ${money(b.remaining)}`) : '・沒有對應預算科目'}</span>`],
        ...(r.note ? [['備註', esc(r.note)]] : []),
        ...(r.review_note ? [['審核備註', esc(r.review_note)]] : []),
      ])}
      <div><h3 class="font-bold mb-2">處理紀錄</h3>${dl(hist)}</div>`;
    let foot = '';
    const rid = esc(r.id);
    if (r.status === 'submitted' && perm('review')) {
      body += `<details class="rounded-xl border border-line px-4 py-3" id="fx-box"><summary class="cursor-pointer font-semibold min-h-[32px]">更正內容後再通過<span class="optional">選填</span></summary>
          <div class="mt-3 space-y-3">${fixFields(r)}</div></details>
        <div><label class="label" for="sh-note">審核備註<span class="optional">選填・申請人看得到</span></label><textarea class="input" id="sh-note" maxlength="200" autocomplete="off"></textarea></div>`;
      foot = `<button type="button" class="btn-danger" data-action="rec-return" data-id="${rid}">退件</button>
        <button type="button" class="btn-primary" data-action="rec-approve" data-id="${rid}">審核通過</button>`;
    } else if (r.status === 'approved') {
      if (perm('pay')) body += actualField(r, r.kind === 'income' ? '實際收到金額' : '實際撥出金額');
      if (perm('review')) {
        foot += `<button type="button" class="btn-secondary" data-action="rec-reopen" data-id="${rid}">撤回審核</button>
          <button type="button" class="btn-danger" data-action="rec-return" data-id="${rid}">退件</button>`;
      }
      if (perm('pay')) {
        const verb = r.kind === 'income' ? '已收款' : r.kind === 'transfer' ? '已匯款' : '已撥款';
        foot += `<button type="button" class="btn-primary" data-action="rec-pay" data-id="${rid}">確認${verb}</button>`;
      }
    } else if (r.status === 'done' && perm('pay')) {
      body += actualField(r, '實際金額');
      foot = `<button type="button" class="btn-secondary" data-action="rec-unpay" data-id="${rid}">撤回完成</button>
        <button type="button" class="btn-secondary" data-action="rec-actual" data-id="${rid}">更正實際金額</button>`;
    }
    if (isAdmin() && r.status !== 'void') {
      foot = `<button type="button" class="btn-ghost text-red-800 sm:mr-auto" data-action="rec-void" data-id="${rid}">作廢</button>${foot}`;
    }
    openSheet({ kicker: r.id, title: `${r.submitter_name}・${r.account_name}`, body, foot });
  }

  const getRec = (id) => (A.records || []).find((x) => x.id === id);

  async function recApprove(el) {
    const r = getRec(el.dataset.id);
    clearErrors($('#sheet-body'));
    const note = clean($('#sh-note').value);
    if (/[<>]/.test(note)) { setFieldError($('#sh-note'), '不能包含 < 或 >'); $('#sh-note').focus(); return; }
    const fix = collectFix(r);
    if (fix === false) return;
    await withBusy(el, async () => {
      try {
        await rpc('rb_review_record', { p_id: r.id, p_action: 'approve', p_note: note || null, p_fix: Object.keys(fix).length ? fix : null });
        toast(`已審核通過 ${r.id}${Object.keys(fix).length ? '（含更正）' : ''}`);
        await afterChange({ mail: false });
      } catch (e) { formAlert($('#sheet-body'), errText(e)); }
    });
  }

  async function recReturn(el) {
    const r = getRec(el.dataset.id);
    const prefill = $('#sh-note')?.value || '';
    const ok = await modal({
      title: `退件 ${r.id}`,
      body: `<p class="text-ink-2">系統會寄信告訴 ${esc(r.submitter_name)} 退件原因；請寫清楚要改什麼。</p>
        <div><label class="label" for="m-return-note">退件原因</label><textarea class="input" id="m-return-note" maxlength="200" autocomplete="off">${esc(prefill)}</textarea></div>`,
      submitLabel: '退件並通知',
      submitKind: 'danger',
      onSubmit: async () => {
        const note = clean($('#m-return-note').value);
        if (!note) { setFieldError($('#m-return-note'), '請寫退件原因'); return false; }
        if (/[<>]/.test(note)) { setFieldError($('#m-return-note'), '不能包含 < 或 >'); return false; }
        await rpc('rb_review_record', { p_id: r.id, p_action: 'return', p_note: note });
        return true;
      },
    });
    if (ok) { toast(`已退件，系統會寄信通知 ${r.submitter_name}`); await afterChange(); }
  }

  async function simpleAction(el, fn, msg, opts) {
    await withBusy(el, async () => {
      try {
        await fn();
        toast(msg);
        await afterChange(opts);
      } catch (e) {
        if ($('#dlg-sheet').open) formAlert($('#sheet-body'), errText(e)); else toast(errText(e), 'error');
      }
    });
  }

  function readActual() {
    const el = $('#sh-actual');
    clearErrors($('#sheet-body'));
    const v = parseActual(el.value);
    if (v === null) { setFieldError(el, '請填 0～10,000,000 的整數'); el.focus(); }
    return v;
  }

  async function recVoid(el) {
    const r = getRec(el.dataset.id);
    const ok = await modal({
      title: `作廢 ${r.id}？`,
      body: `<p>作廢後這筆單據不能再處理，也不算進預算。${r.status !== 'cancelled' ? `系統會寄信通知 ${esc(r.submitter_name)}。` : ''}</p>
        <div><label class="label" for="m-void-reason">作廢原因</label><input class="input" id="m-void-reason" maxlength="200" autocomplete="off"></div>`,
      submitLabel: '作廢',
      submitKind: 'danger',
      onSubmit: async () => {
        const reason = clean($('#m-void-reason').value);
        if (!reason) { setFieldError($('#m-void-reason'), '請寫作廢原因'); return false; }
        if (/[<>]/.test(reason)) { setFieldError($('#m-void-reason'), '不能包含 < 或 >'); return false; }
        await rpc('rb_void_record', { p_id: r.id, p_reason: reason });
        return true;
      },
    });
    if (ok) { toast(`已作廢 ${r.id}`); await afterChange(); }
  }

  /* ---------------- 報帳當日 ---------------- */

  async function renderDay() {
    $('#btn-onsite').hidden = !perm('onsite');
    if (!A.records) $('#day-list').innerHTML = loadingHtml;
    await Promise.all([loadRecords(true), RB.ensureBudget(), loadUsers()]);
    if (!A.dayDate) {
      const today = taipeiToday();
      const recDates = new Set(A.records.filter(LIVE).map((r) => r.reimbursement_date));
      const all = [...new Set([...recDates, ...RB.slotDays({ special: true, limit: 4 }).map((o) => o.d)])].sort();
      A.dayDate = all.find((d) => d >= today && recDates.has(d)) || all.find((d) => d >= today) || all[all.length - 1] || today;
    }
    $('#day-search').value = A.daySearch;
    drawDayChips();
    drawDay();
  }

  function drawDayChips() {
    const today = taipeiToday();
    const recDates = new Set(A.records.filter(LIVE).map((r) => r.reimbursement_date));
    const all = [...new Set([...recDates, ...RB.slotDays({ special: true, limit: 4 }).map((o) => o.d), A.dayDate])].sort();
    const chips = [...all.filter((d) => d < A.dayDate).slice(-3), ...all.filter((d) => d >= A.dayDate).slice(0, 5)];
    $('#day-dates').innerHTML = `${chips.map((d) => `<label class="chip"><input type="radio" class="sr-only" name="day-date" value="${d}" ${d === A.dayDate ? 'checked' : ''}>${
      fmtDay(d)}${d === today ? '・今天' : ''}</label>`).join('')}
      <span class="inline-flex items-center gap-2"><label class="text-base text-ink-2" for="day-other">其他日期</label>
      <input class="input w-auto min-h-[44px] py-1.5" type="date" id="day-other" value="${A.dayDate}" autocomplete="off"></span>`;
  }

  function dayItem(r) {
    let quick = '';
    if (r.status === 'submitted' && perm('review')) {
      quick = `<button type="button" class="btn-secondary btn-sm" data-action="quick-approve" data-id="${esc(r.id)}">審核通過</button>`;
    } else if (r.status === 'approved' && perm('pay')) {
      const verb = r.kind === 'income' ? '收款完成' : r.kind === 'transfer' ? '已匯款' : '撥款完成';
      quick = `<button type="button" class="btn-secondary btn-sm" data-action="quick-pay" data-id="${esc(r.id)}">${verb}</button>`;
    }
    return `<li class="py-3 flex flex-wrap items-center justify-between gap-3">
      <div class="min-w-0">
        <div class="flex flex-wrap items-center gap-x-2">${tag(r.status)}<button type="button" class="link-btn" data-action="open-record" data-id="${esc(r.id)}">${esc(r.id)}</button></div>
        <p>${esc(kindLabel(r))}・${esc(r.account_name)}<span class="text-ink-2">（${esc(r.category_code)}）</span></p>
      </div>
      <div class="flex items-center gap-3 ml-auto"><span class="text-lg font-bold tabular-nums">${money(r.actual_amount ?? r.amount)}</span>${quick}</div>
    </li>`;
  }

  function drawDay() {
    const s = clean(A.daySearch).toLowerCase();
    const all = A.records.filter((r) => r.reimbursement_date === A.dayDate);
    const live = all.filter(LIVE);
    const open = (r) => ['submitted', 'approved'].includes(r.status); // 退件的要先改好才會處理
    const cashOut = live.filter((r) => ['advance', 'reimburse'].includes(r.kind) && open(r));
    const cashIn = live.filter((r) => r.kind === 'income' && r.income_channel === 'cash' && open(r));
    const transfer = live.filter((r) => r.kind === 'transfer' || (r.kind === 'income' && r.income_channel === 'transfer'));
    const doneN = live.filter((r) => r.status === 'done').length;
    $('#day-stats').innerHTML = [
      stat('登記人數', `${new Set(live.map((r) => r.submitter_id)).size} 人`, `${live.length} 筆單據`),
      stat('要準備的現金', money(sum(cashOut)), `${cashOut.length} 筆預支、報帳還沒撥`),
      stat('會收到的現金', money(sum(cashIn)), `${cashIn.length} 筆現金收入還沒收`),
      stat('已完成', `${doneN} / ${live.length}`, transfer.length ? `其中 ${transfer.length} 筆是匯款` : ''),
    ].join('');
    const rows = all.filter((r) => !s || [r.id, r.submitter_name, r.payee, r.account_name, r.category_code].some((x) => String(x || '').toLowerCase().includes(s)))
      .sort((a, b) => a.arrival_time.localeCompare(b.arrival_time) || a.submitter_name.localeCompare(b.submitter_name, 'zh-Hant') || a.id.localeCompare(b.id));
    if (!rows.length) {
      $('#day-list').innerHTML = emptyHtml(all.length ? '沒有符合搜尋的單據。' : `${fmtDay(A.dayDate)} 沒有人登記報帳。`);
      return;
    }
    const times = [...new Set(rows.map((r) => hhmm(r.arrival_time)))];
    $('#day-list').innerHTML = times.map((t) => {
      const inT = rows.filter((r) => hhmm(r.arrival_time) === t);
      const keys = [...new Set(inT.map((r) => `${r.submitter_id}|${r.payee}`))];
      return `<section aria-labelledby="day-t-${t.replace(':', '')}" class="space-y-3">
        <h2 id="day-t-${t.replace(':', '')}" class="text-lg font-bold">${t}</h2>
        ${keys.map((k) => {
          const g = inT.filter((r) => `${r.submitter_id}|${r.payee}` === k);
          const f = g[0];
          return `<article class="card p-4 sm:p-5">
            <div class="flex flex-wrap items-start justify-between gap-2">
              <div><h3 class="text-lg font-bold">${esc(f.submitter_name)}<span class="text-base font-normal text-ink-2">・${esc(submitterTitle(f))}</span></h3>
              <p class="text-base text-ink-2">領錢人 ${esc(f.payee)}・部門別 ${esc(f.department)}</p></div>
              <p class="font-bold">${totalsText(g.filter(LIVE))}</p>
            </div>
            <ul class="mt-1 divide-y divide-line">${g.map(dayItem).join('')}</ul>
          </article>`;
        }).join('')}
      </section>`;
    }).join('');
  }

  function printSheet() {
    const rows = A.records.filter((r) => r.reimbursement_date === A.dayDate && LIVE(r))
      .sort((a, b) => a.arrival_time.localeCompare(b.arrival_time) || a.id.localeCompare(b.id));
    if (!rows.length) { toast('這天沒有要列印的單據', 'warn'); return; }
    $('#print-area').innerHTML = `<h1 style="font-size:16pt;margin:0 0 4px">政大學生會財務部 報帳簽收表</h1>
      <p style="margin:0 0 10px">${fmtDay(A.dayDate, true)}・共 ${rows.length} 筆・${totalsText(rows)}・列印時間 ${fmtTime(new Date().toISOString())}</p>
      <table><thead><tr><th>時間</th><th>單號</th><th>部門別</th><th>申請人</th><th>領錢人</th><th>類型</th><th>科目（代碼）</th><th>申請金額</th><th>實際金額</th><th>狀態</th><th class="sign">簽名</th></tr></thead>
      <tbody>${rows.map((r) => `<tr><td>${hhmm(r.arrival_time)}</td><td>${esc(r.id)}</td><td>${esc(r.department)}</td><td>${esc(r.submitter_name)}</td><td>${esc(r.payee)}</td>
        <td>${esc(kindLabel(r))}</td><td>${esc(r.account_name)}（${esc(r.category_code)}）</td><td>${money(r.amount)}</td><td>${r.actual_amount != null ? money(r.actual_amount) : ''}</td>
        <td>${esc(STATUS[r.status]?.label || r.status)}</td><td></td></tr>`).join('')}</tbody></table>`;
    window.print();
  }

  async function openOnsite() {
    await Promise.all([loadUsers(), RB.ensureBudget()]);
    const people = A.users.filter((u) => u.status !== 'disabled')
      .sort((a, b) => DEPARTMENTS.indexOf(a.department) - DEPARTMENTS.indexOf(b.department) || a.full_name.localeCompare(b.full_name, 'zh-Hant'));
    const s = S.settings;
    let created = [];
    let date = '';
    const ok = await modal({
      title: '現場補登',
      body: `<p class="text-ink-2">幫沒有線上登記的人補一筆。不受報帳日、截止時間和暫停日限制，也不會寄確認信。</p>
        <div><label class="label" for="os-user">申請人</label><select class="input" id="os-user" autocomplete="off"><option value="">請選擇</option>${
          people.map((u) => `<option value="${u.id}">${esc(u.full_name)}（${esc(titleOf(u))}）${u.status === 'pending' ? '・待核准' : ''}</option>`).join('')}</select></div>
        <div class="grid grid-cols-2 gap-3">
          <div><label class="label" for="os-date">報帳日</label><input class="input" type="date" id="os-date" value="${A.dayDate || taipeiToday()}" min="${s.start_date}" max="${s.end_date}" autocomplete="off"></div>
          <div><label class="label" for="os-time">到達時間</label><input class="input" type="time" id="os-time" value="${(A.dayDate || taipeiToday()) === taipeiToday() ? nowTime() : hhmm(s.regular_start)}" autocomplete="off"></div>
        </div>
        <div class="grid grid-cols-2 gap-3">
          <div><label class="label" for="os-payee">實際領錢人</label><input class="input" id="os-payee" maxlength="30" autocomplete="off"></div>
          <div><label class="label" for="os-dept">部門別</label><select class="input" id="os-dept" autocomplete="off">${DEPARTMENTS.map((d) => `<option>${esc(d)}</option>`).join('')}</select></div>
        </div>
        <div><label class="label" for="os-kind">類型</label><select class="input" id="os-kind" autocomplete="off"><option value="">請選擇</option>${
          KIND_OPTS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></div>
        <div><label class="label" for="os-budget">預算科目</label><select class="input" id="os-budget" autocomplete="off"><option value="">不對應預算科目（用下面的代碼）</option>${budgetOptions('')}</select></div>
        <div class="grid sm:grid-cols-[150px_1fr] gap-3">
          <div><label class="label" for="os-code">類款代碼</label><input class="input" id="os-code" autocomplete="off" maxlength="12"></div>
          <div><label class="label" for="os-name">科目名稱<span class="optional">有選預算科目可不填</span></label><input class="input" id="os-name" maxlength="60" autocomplete="off"></div>
        </div>
        <div class="max-w-xs"><label class="label" for="os-amount">金額（元）</label><input class="input tabular-nums" id="os-amount" inputmode="numeric" autocomplete="off" maxlength="12"></div>
        <div><label class="label" for="os-note">備註<span class="optional">選填</span></label><input class="input" id="os-note" maxlength="200" autocomplete="off"></div>`,
      submitLabel: '補登',
      onOpen: () => {
        $('#os-user').addEventListener('change', () => {
          const u = people.find((x) => x.id === $('#os-user').value);
          if (!u) return;
          const payee = $('#os-payee');
          if (!payee.value || payee.dataset.auto) { payee.value = u.full_name; payee.dataset.auto = '1'; }
          $('#os-dept').value = u.department;
        });
        $('#os-payee').addEventListener('input', (e) => { delete e.target.dataset.auto; });
      },
      onSubmit: async () => {
        const v = (id) => $(`#${id}`).value;
        const errs = [];
        const payee = clean(v('os-payee'));
        const budgetId = v('os-budget');
        const code = normCode(v('os-code'));
        const name = clean(v('os-name'));
        const amt = RB.parseAmount(v('os-amount'));
        const note = clean(v('os-note'));
        date = v('os-date');
        if (!v('os-user')) errs.push([$('#os-user'), '請選擇申請人']);
        if (!date) errs.push([$('#os-date'), '請選擇報帳日']);
        if (!v('os-time')) errs.push([$('#os-time'), '請填到達時間']);
        if (!payee || payee.length > 30 || /[<>]/.test(payee)) errs.push([$('#os-payee'), '請填實際領錢人（1～30 字）']);
        if (!v('os-kind')) errs.push([$('#os-kind'), '請選擇類型']);
        if (!budgetId && !/^\d{1,2}-(\d{1,2}|R)-\d{1,2}-\d{1,2}$/.test(code)) errs.push([$('#os-code'), '沒選預算科目時，請填正確的類款代碼']);
        if (!budgetId && !name) errs.push([$('#os-name'), '沒選預算科目時，請填科目名稱']);
        if (/[<>]/.test(name)) errs.push([$('#os-name'), '不能包含 < 或 >']);
        if (!amt) errs.push([$('#os-amount'), '請填 1～10,000,000 的整數']);
        if (/[<>]/.test(note)) errs.push([$('#os-note'), '不能包含 < 或 >']);
        if (!showErrors(errs)) return false;
        const [kind, ch] = v('os-kind').split(':');
        created = await rpc('rb_onsite_create', {
          p_submitter: v('os-user'), p_date: date, p_time: v('os-time'), p_payee: payee, p_department: v('os-dept'),
          p_items: [{ kind, income_channel: ch || null, budget_item_id: budgetId ? Number(budgetId) : null, category_code: code, account_name: name, amount: String(amt) }],
          p_note: note || null,
        }) || [];
        return true;
      },
    });
    if (!ok) return;
    toast(`已補登 ${created.map((r) => r.id).join('、')}`);
    if (date) A.dayDate = date;
    A.lastOpen = created[0]?.id || '';
    await afterChange({ mail: false });
  }

  /* ---------------- 人員與權限 ---------------- */

  const USER_TABS = [
    { key: 'pending', label: '待核准' },
    { key: 'active', label: '使用中' },
    { key: 'disabled', label: '已停用' },
  ];
  const POS_ORDER = ['會長', '副會長', '議長', '主席', '主委', '部長', '副議長', '副主席', '副主委', '次長', '議員', '委員', '部員'];

  async function renderUsers() {
    if (!A.users) $('#user-list').innerHTML = loadingHtml;
    await loadUsers(true);
    $('#user-search').value = A.userSearch;
    drawUsers();
  }

  function userCard(u) {
    const self = u.id === S.profile.id;
    const id = esc(u.id);
    const roleSel = u.status !== 'disabled' && !self
      ? `<div><label class="label" for="role-${id}">角色</label><select class="input min-w-[9.5rem]" id="role-${id}" data-user-role="${id}" autocomplete="off">${
        Object.entries(ROLE_LABEL).map(([k, v]) => `<option value="${k}" ${k === u.role ? 'selected' : ''}>${v}</option>`).join('')}</select></div>` : '';
    const special = u.status !== 'disabled'
      ? `<label class="flex items-center gap-2 min-h-[48px] cursor-pointer"><input type="checkbox" class="w-5 h-5 accent-[#1b2840]" data-user-special="${id}" ${u.can_special ? 'checked' : ''}>例會授權日可以登記</label>` : '';
    let actions = '';
    if (!self) {
      if (u.status === 'pending') {
        actions = `<button type="button" class="btn-secondary btn-sm" data-action="user-approve" data-id="${id}">核准</button>
          <button type="button" class="btn-danger btn-sm" data-action="user-reject" data-id="${id}">拒絕</button>`;
      } else if (u.status === 'active') {
        actions = `<button type="button" class="btn-secondary btn-sm" data-action="user-password" data-id="${id}">重設密碼</button>
          <button type="button" class="btn-danger btn-sm" data-action="user-disable" data-id="${id}">停用</button>`;
      } else {
        actions = `<button type="button" class="btn-secondary btn-sm" data-action="user-enable" data-id="${id}">重新啟用</button>`;
      }
    }
    return `<article class="card p-4 sm:p-5">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div class="min-w-0">
          <h3 class="text-lg font-bold">${esc(u.full_name)}${self ? '<span class="font-normal text-ink-2">（你）</span>' : ''}</h3>
          <p class="text-ink-2">${esc(titleOf(u))}・<span class="break-all">${esc(u.email)}</span></p>
          <p class="text-base text-ink-2">註冊 ${fmtTime(u.created_at)}${u.approved_at && u.status !== 'pending' ? `・核准 ${fmtTime(u.approved_at)}` : ''}${
            u.status === 'disabled' ? `・停用 ${fmtTime(u.disabled_at)}${u.disabled_reason ? `（${esc(u.disabled_reason)}）` : ''}` : ''}</p>
        </div>
        <span class="tag-neutral">${esc(ROLE_LABEL[u.role] || u.role)}</span>
      </div>
      <div class="mt-3 flex flex-wrap items-end gap-x-5 gap-y-3">${roleSel}${special}<div class="flex flex-wrap gap-2 sm:ml-auto">${actions}</div></div>
    </article>`;
  }

  function drawUsers() {
    const s = clean(A.userSearch).toLowerCase();
    const base = A.users.filter((u) => !s || [u.full_name, u.email, u.department, u.position].some((x) => String(x || '').toLowerCase().includes(s)));
    $('#user-tabs').innerHTML = tabsHtml('user-tab', USER_TABS.map((t) => ({ ...t, count: base.filter((u) => u.status === t.key).length })), A.userTab, 'user-list');
    const list = $('#user-list');
    list.setAttribute('role', 'tabpanel');
    list.setAttribute('aria-labelledby', `user-tab-${A.userTab}`);
    const rows = base.filter((u) => u.status === A.userTab).sort((a, b) => (A.userTab === 'pending' ? a.created_at.localeCompare(b.created_at) : 0)
      || DEPARTMENTS.indexOf(a.department) - DEPARTMENTS.indexOf(b.department) || POS_ORDER.indexOf(a.position) - POS_ORDER.indexOf(b.position)
      || a.full_name.localeCompare(b.full_name, 'zh-Hant'));
    const empty = { pending: '沒有等待核准的帳號。', active: '沒有使用中的帳號。', disabled: '沒有停用的帳號。' }[A.userTab];
    list.innerHTML = rows.length ? `<div class="space-y-3">${rows.map(userCard).join('')}</div>` : emptyHtml(empty);
  }

  async function onUserChange(e) {
    const t = e.target;
    const id = t.dataset.userRole || t.dataset.userSpecial;
    if (!id) return;
    const u = A.users.find((x) => x.id === id);
    if (!u) return;
    if (t.dataset.userRole) {
      const role = t.value;
      if (role === 'admin') {
        const ok = await modal({
          title: `把 ${u.full_name} 設為管理員？`,
          body: '<p>管理員有全部權限：核准帳號、改角色和設定、作廢單據、換屆。只給財務部長或真的需要的人。</p>',
          submitLabel: '設為管理員',
        });
        if (!ok) { t.value = u.role; return; }
      }
      try {
        const rows = await q(sb.from('rb_profiles').update({ role }).eq('id', id).select('id'));
        if (!rows?.length) throw new Error('沒有權限修改');
        u.role = role;
        toast(`${u.full_name} 的角色改為「${ROLE_LABEL[role]}」`);
        drawUsers();
        document.getElementById(`role-${id}`)?.focus();
      } catch (err) { t.value = u.role; toast(errText(err), 'error'); }
    } else {
      const val = t.checked;
      try {
        const rows = await q(sb.from('rb_profiles').update({ can_special: val }).eq('id', id).select('id'));
        if (!rows?.length) throw new Error('沒有權限修改');
        u.can_special = val;
        toast(`${u.full_name}${val ? '可以' : '不能'}在例會授權日登記`);
      } catch (err) { t.checked = !val; toast(errText(err), 'error'); }
    }
  }

  async function userStatus(el, op, reason = '') {
    const u = A.users.find((x) => x.id === el.dataset.id);
    await withBusy(el, async () => {
      try {
        await api('admin-user-status', { userId: u.id, op, reason });
        const msg = {
          approve: `已核准 ${u.full_name}，系統會寄信通知他`, reject: `已拒絕 ${u.full_name} 的註冊`,
          disable: `已停用 ${u.full_name}`, enable: `已重新啟用 ${u.full_name}`,
        }[op];
        toast(msg);
        await loadUsers(true);
        drawUsers();
        updateBadges();
      } catch (e) { toast(errText(e), 'error'); }
    });
  }

  async function userReject(el) {
    const u = A.users.find((x) => x.id === el.dataset.id);
    const ok = await modal({
      title: `拒絕 ${u.full_name} 的註冊？`,
      body: `<p>${esc(titleOf(u))}・${esc(u.email)}</p><p class="text-ink-2">帳號會直接刪除，不會寄信通知。對方之後可以重新註冊。</p>`,
      submitLabel: '拒絕並刪除',
      submitKind: 'danger',
    });
    if (ok) await userStatus(el, 'reject');
  }

  async function userDisable(el) {
    const u = A.users.find((x) => x.id === el.dataset.id);
    let reason = '';
    const ok = await modal({
      title: `停用 ${u.full_name}？`,
      body: `<p class="text-ink-2">停用後他不能登入，也會從職位名額中釋放；報帳紀錄全部保留，之後可以重新啟用。</p>
        <div><label class="label" for="m-disable-reason">原因<span class="optional">選填</span></label><input class="input" id="m-disable-reason" maxlength="200" autocomplete="off" placeholder="例如：已離開學生會"></div>`,
      submitLabel: '停用',
      submitKind: 'danger',
      onSubmit: () => {
        reason = clean($('#m-disable-reason').value);
        if (/[<>]/.test(reason)) { setFieldError($('#m-disable-reason'), '不能包含 < 或 >'); return false; }
        return true;
      },
    });
    if (ok) await userStatus(el, 'disable', reason);
  }

  async function userPassword(el) {
    const u = A.users.find((x) => x.id === el.dataset.id);
    const ok = await modal({
      title: `幫 ${u.full_name} 重設密碼`,
      body: `<p class="text-ink-2">通常請對方用登入頁的「忘記密碼？」自己重設。收不到信時才用這裡，設好後請當面或私訊告訴他，並請他登入後到「我的報帳」修改密碼。</p>
        <div><label class="label" for="m-admin-pw">新密碼</label><input class="input" id="m-admin-pw" type="password" autocomplete="new-password" maxlength="72"><p class="hint">至少 8 個字元。</p></div>
        <div><label class="label" for="m-admin-pw2">再輸入一次</label><input class="input" id="m-admin-pw2" type="password" autocomplete="new-password" maxlength="72"></div>`,
      submitLabel: '設定新密碼',
      onSubmit: async () => {
        const pw = $('#m-admin-pw').value;
        const errs = [];
        if (pw.length < 8 || pw.length > 72) errs.push([$('#m-admin-pw'), '密碼需要 8～72 個字元']);
        else if (pw !== $('#m-admin-pw2').value) errs.push([$('#m-admin-pw2'), '兩次輸入的密碼不一樣']);
        if (!showErrors(errs)) return false;
        await api('admin-set-password', { userId: u.id, newPassword: pw });
        return true;
      },
    });
    if (ok) toast(`已重設 ${u.full_name} 的密碼`);
  }

  async function termReset() {
    let n = 0;
    const ok = await modal({
      title: '換屆：停用所有帳號',
      body: `<p>新的一屆開始時使用。除了你自己以外，所有帳號都會停用；報帳紀錄全部保留，新幹部重新註冊、核准後就能使用。</p>
        <label class="flex items-start gap-3 min-h-[44px] cursor-pointer"><input id="m-term-keep" type="checkbox" class="mt-1 w-5 h-5 accent-[#1b2840]">
          <span>保留財務部、會計單位、管理員角色的帳號<span class="block text-ink-2 text-base">交接期間還需要用後台時勾選</span></span></label>
        <div><label class="label" for="m-term-confirm">輸入「換屆」確認</label><input class="input" id="m-term-confirm" autocomplete="off" maxlength="10"></div>`,
      submitLabel: '停用帳號',
      submitKind: 'danger',
      onSubmit: async () => {
        if (clean($('#m-term-confirm').value) !== '換屆') { setFieldError($('#m-term-confirm'), '請輸入「換屆」兩個字'); return false; }
        const r = await api('admin-term-reset', { confirm: '換屆', keepStaff: $('#m-term-keep').checked });
        n = r.disabled || 0;
        return true;
      },
    });
    if (!ok) return;
    toast(`已停用 ${n} 個帳號`);
    A.userTab = 'disabled';
    await loadUsers(true);
    drawUsers();
  }

  /* ---------------- 預算 ---------------- */

  async function renderBudget() {
    $('#budget-actions').hidden = !perm('budget');
    if (!S.budget) $('#budget-list').innerHTML = loadingHtml;
    await RB.ensureBudget(true);
    const list = S.budget || [];
    $('#budget-sub').textContent = `預算期別 ${S.settings?.budget_period || '—'}・共 ${list.length} 個科目；已核銷、審核中的金額跟著報帳即時更新。`;
    if (A.budget.dept && !RB.budgetDepts().includes(A.budget.dept)) A.budget.dept = '';
    $('#budget-dept').innerHTML = `<option value="">全部部門</option>${RB.budgetDepts().map((d) => `<option ${d === A.budget.dept ? 'selected' : ''}>${esc(d)}</option>`).join('')}`;
    $('#budget-search').value = A.budget.search;
    $('#budget-filter').value = A.budget.mode;
    drawBudget();
  }

  function drawBudget() {
    const f = A.budget;
    const s = clean(f.search).toLowerCase();
    let rows = (S.budget || []).filter((b) => (!f.dept || b.department === f.dept)
      && (!s || b.name.toLowerCase().includes(s) || b.category_code.toLowerCase().includes(s)));
    const exp = rows.filter((b) => !b.is_income);
    $('#budget-stats').innerHTML = [
      stat('支出預算', money(sum(exp, (b) => b.budget_amount))),
      stat('已核銷', money(sum(exp, (b) => b.used))),
      stat('審核中', money(sum(exp, (b) => b.pending))),
      stat('剩餘', money(sum(exp, (b) => b.remaining))),
    ].join('');
    if (f.mode === 'low') {
      rows = rows.filter((b) => !b.is_income && (Number(b.remaining) < 0 || (Number(b.budget_amount) > 0 && Number(b.remaining) / Number(b.budget_amount) < 0.2)));
    } else if (f.mode === 'used') {
      rows = rows.filter((b) => Number(b.used) || Number(b.pending));
    }
    const list = $('#budget-list');
    if (!rows.length) { list.innerHTML = emptyHtml((S.budget || []).length ? '沒有符合的科目。' : '這個預算期別還沒有科目，可以用「匯入科目」一次加進來。'); return; }
    const edit = perm('budget');
    const pct = (b) => (Number(b.budget_amount) > 0 ? Math.max(0, Math.min(100, Math.round(((Number(b.budget_amount) - Number(b.remaining)) / Number(b.budget_amount)) * 100))) : 0);
    const remCls = (b) => (!b.is_income && Number(b.remaining) < 0 ? 'text-red-800 font-bold' : '');
    list.innerHTML = `<div class="card hidden md:block"><div class="table-wrap"><table class="table">
        <caption class="sr-only">預算科目，共 ${rows.length} 個</caption>
        <thead><tr><th scope="col">部門</th><th scope="col">代碼</th><th scope="col">科目</th><th scope="col" class="num">預算</th><th scope="col" class="num">已核銷</th>
          <th scope="col" class="num">審核中</th><th scope="col" class="num">剩餘</th>${edit ? '<th scope="col"><span class="sr-only">操作</span></th>' : ''}</tr></thead>
        <tbody>${rows.map((b) => `<tr>
          <td class="whitespace-nowrap">${esc(b.department)}</td><td class="whitespace-nowrap tabular-nums">${esc(b.category_code)}</td>
          <td>${esc(b.name)}${b.is_income ? ' <span class="tag-neutral">收入</span>' : ''}</td>
          <td class="num">${money(b.budget_amount)}</td><td class="num">${money(b.used)}</td><td class="num">${money(b.pending)}</td>
          <td class="num ${remCls(b)}">${b.is_income ? '—' : money(b.remaining)}</td>
          ${edit ? `<td><button type="button" class="btn-ghost btn-sm" data-action="budget-edit" data-id="${b.id}" aria-label="編輯 ${esc(b.name)}">編輯</button></td>` : ''}
        </tr>`).join('')}</tbody></table></div></div>
      <div class="md:hidden space-y-3">${rows.map((b) => `<article class="card p-4">
        <p class="text-base text-ink-2">${esc(b.department)}・${esc(b.category_code)}${b.is_income ? '・收入' : ''}</p>
        <h3 class="font-bold">${esc(b.name)}</h3>
        ${b.is_income ? `<p class="mt-1">預估 ${money(b.budget_amount)}・已入帳 ${money(b.used)}</p>` : `
        <div class="mt-2 progress" role="progressbar" aria-label="已用比例" aria-valuenow="${pct(b)}" aria-valuemin="0" aria-valuemax="100"><span style="width:${pct(b)}%"></span></div>
        <p class="mt-1.5 text-base">預算 ${money(b.budget_amount)}・剩 <span class="${remCls(b)}">${money(b.remaining)}</span></p>
        <p class="text-base text-ink-2">已核銷 ${money(b.used)}・審核中 ${money(b.pending)}</p>`}
        ${edit ? `<div class="mt-2"><button type="button" class="btn-secondary btn-sm" data-action="budget-edit" data-id="${b.id}">編輯</button></div>` : ''}
      </article>`).join('')}</div>`;
  }

  function budgetFields(b = {}) {
    return `<datalist id="budget-dept-list">${RB.budgetDepts().map((d) => `<option value="${esc(d)}">`).join('')}</datalist>
      <div class="grid sm:grid-cols-2 gap-3">
        <div><label class="label" for="bf-dept">部門</label><input class="input" id="bf-dept" list="budget-dept-list" value="${esc(b.department || '')}" maxlength="20" autocomplete="off"></div>
        <div><label class="label" for="bf-code">類款代碼</label><input class="input" id="bf-code" value="${esc(b.category_code || '')}" maxlength="12" autocomplete="off" placeholder="例如 3-1-2-4"></div>
      </div>
      <div><label class="label" for="bf-name">科目名稱</label><input class="input" id="bf-name" value="${esc(b.name || '')}" maxlength="60" autocomplete="off"></div>
      <div class="max-w-xs"><label class="label" for="bf-amount">預算金額（元）</label><input class="input tabular-nums" id="bf-amount" value="${esc(b.budget_amount ?? '')}" inputmode="decimal" autocomplete="off"></div>
      <label class="flex items-center gap-3 min-h-[44px] cursor-pointer"><input id="bf-income" type="checkbox" class="w-5 h-5 accent-[#1b2840]" ${b.is_income ? 'checked' : ''}>這是收入科目</label>`;
  }
  function readBudgetFields() {
    const v = (id) => $(`#${id}`).value;
    const row = {
      department: clean(v('bf-dept')), category_code: normCode(v('bf-code')), name: clean(v('bf-name')),
      budget_amount: Number(String(v('bf-amount')).normalize('NFKC').replace(/[\s,]/g, '')), is_income: $('#bf-income').checked,
    };
    const errs = [];
    if (!row.department || row.department.length > 20 || /[<>]/.test(row.department)) errs.push([$('#bf-dept'), '請填部門（1～20 字）']);
    if (!/^\d{1,2}-(\d{1,2}|R)-\d{1,2}-\d{1,2}$/.test(row.category_code)) errs.push([$('#bf-code'), '代碼格式：四格數字用「-」隔開，收入第 2 格是 R']);
    if (!row.name || row.name.length > 60 || /[<>]/.test(row.name)) errs.push([$('#bf-name'), '請填科目名稱（1～60 字）']);
    if (!Number.isFinite(row.budget_amount) || row.budget_amount < 0 || String(v('bf-amount')).trim() === '') errs.push([$('#bf-amount'), '請填 0 以上的金額']);
    return showErrors(errs) ? row : null;
  }

  async function budgetEdit(el) {
    const b = RB.budgetById(el.dataset.id);
    if (!b) return;
    const ok = await modal({
      title: `編輯科目 ${b.category_code}`,
      body: `${budgetFields(b)}
        <label class="flex items-start gap-3 min-h-[44px] cursor-pointer"><input id="bf-off" type="checkbox" class="mt-1 w-5 h-5 accent-[#1b2840]">
          <span>停用這個科目<span class="block text-base text-ink-2">不再出現在選單；已經用這個科目的報帳單不受影響</span></span></label>`,
      submitLabel: '儲存',
      onSubmit: async () => {
        const row = readBudgetFields();
        if (!row) return false;
        const rows = await q(sb.from('rb_budget_items').update({ ...row, active: !$('#bf-off').checked }).eq('id', b.id).select('id'));
        if (!rows?.length) throw new Error('沒有權限修改預算科目');
        return true;
      },
    });
    if (ok) { toast('科目已更新'); await renderBudget(); }
  }

  async function budgetAdd() {
    const ok = await modal({
      title: `新增科目（${S.settings?.budget_period || ''}）`,
      body: budgetFields({ department: A.budget.dept }),
      submitLabel: '新增',
      onSubmit: async () => {
        const row = readBudgetFields();
        if (!row) return false;
        const sort = Math.max(0, ...(S.budget || []).map((x, i) => i)) + 1000;
        await q(sb.from('rb_budget_items').insert({ ...row, period: S.settings.budget_period, sort }).select('id'));
        return true;
      },
    });
    if (ok) { toast('科目已新增'); await renderBudget(); }
  }

  function csvLine(line) {
    const out = [];
    let cur = '';
    let quoted = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (quoted) {
        if (ch === '"' && line[i + 1] === '"') { cur += '"'; i += 1; } else if (ch === '"') quoted = false; else cur += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === ',') { out.push(cur); cur = ''; } else cur += ch;
    }
    out.push(cur);
    return out;
  }
  function parseBudgetText(text) {
    const rows = [];
    const errors = [];
    const seen = new Set();
    String(text || '').split(/\r?\n/).forEach((line, i) => {
      if (!line.trim()) return;
      const c = line.includes('\t') ? line.split('\t') : csvLine(line);
      const dept = clean(c[0]);
      const code = normCode(c[1]);
      const name = clean(c[2]);
      const amtTxt = String(c[3] ?? '').normalize('NFKC').replace(/[\s,]|NT\$|\$/g, '');
      if (i === 0 && !/^\d/.test(code)) return; // 標題列
      const n = i + 1;
      if (!dept || dept.length > 20 || /[<>]/.test(dept)) { errors.push(`第 ${n} 列：部門空白或太長`); return; }
      if (!/^\d{1,2}-(\d{1,2}|R)-\d{1,2}-\d{1,2}$/.test(code)) { errors.push(`第 ${n} 列：代碼「${c[1] ?? ''}」格式不正確`); return; }
      if (!name || name.length > 60 || /[<>]/.test(name)) { errors.push(`第 ${n} 列：科目名稱空白或太長`); return; }
      if (!/^\d+(\.\d)?$/.test(amtTxt)) { errors.push(`第 ${n} 列：金額「${c[3] ?? ''}」不是數字`); return; }
      if (seen.has(code)) { errors.push(`第 ${n} 列：代碼 ${code} 重複`); return; }
      seen.add(code);
      const incomeTxt = clean(c[4] ?? '');
      rows.push({ department: dept, category_code: code, name, budget_amount: Number(amtTxt),
        is_income: /^(是|收入|y|yes|true|1)$/i.test(incomeTxt) || code.split('-')[1] === 'R' });
    });
    return { rows, errors };
  }

  async function budgetImport() {
    let result = { rows: [], errors: [] };
    let period = '';
    const ok = await modal({
      title: '匯入預算科目',
      body: `<p class="text-ink-2">從預算書的 Excel 複製這五欄直接貼上（第一列標題可有可無）：<strong class="text-ink">部門、類款代碼、科目名稱、預算金額、是否為收入（是／否）</strong>。代碼相同的科目會更新，不會重複。</p>
        <div class="max-w-xs"><label class="label" for="bi-period">匯入到哪個預算期別</label><input class="input" id="bi-period" value="${esc(S.settings?.budget_period || '')}" maxlength="20" autocomplete="off"></div>
        <div><label class="label" for="bi-file">選擇 CSV 檔<span class="optional">或直接貼在下面</span></label>
          <input class="block w-full min-h-[44px] text-base file:mr-3 file:min-h-[44px] file:rounded-xl file:border file:border-neutral-300 file:bg-white file:px-4 file:font-semibold" type="file" id="bi-file" accept=".csv,.tsv,.txt,text/csv"></div>
        <div><label class="label" for="bi-text">內容</label><textarea class="input min-h-[180px] font-mono text-base" id="bi-text" autocomplete="off" spellcheck="false"></textarea></div>
        <p id="bi-preview" class="hint mt-0" aria-live="polite">貼上後會顯示可以匯入幾筆。</p>`,
      submitLabel: '匯入',
      onOpen: () => {
        const preview = () => {
          result = parseBudgetText($('#bi-text').value);
          $('#bi-preview').textContent = `可以匯入 ${result.rows.length} 筆${result.errors.length ? `，${result.errors.length} 列有問題：${result.errors.slice(0, 3).join('；')}` : ''}`;
        };
        $('#bi-text').addEventListener('input', preview);
        $('#bi-file').addEventListener('change', async (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          if (file.size > 2 * 1024 * 1024) { setFieldError($('#bi-file'), '檔案太大（上限 2MB）'); return; }
          $('#bi-text').value = await file.text();
          preview();
        });
      },
      onSubmit: async () => {
        period = clean($('#bi-period').value);
        result = parseBudgetText($('#bi-text').value);
        if (!period || period.length > 20 || /[<>]/.test(period)) { setFieldError($('#bi-period'), '請填預算期別，例如 27-2'); return false; }
        if (result.errors.length) { formAlert($('#modal-body'), `有 ${result.errors.length} 列要修正：${result.errors.slice(0, 5).join('；')}`); return false; }
        if (!result.rows.length) { setFieldError($('#bi-text'), '沒有可以匯入的資料'); return false; }
        const rows = result.rows.map((r, i) => ({ ...r, period, sort: i, active: true }));
        await q(sb.from('rb_budget_items').upsert(rows, { onConflict: 'period,category_code' }));
        return true;
      },
    });
    if (!ok) return;
    if (period !== S.settings?.budget_period) toast(`已匯入 ${result.rows.length} 筆到 ${period}；到「設定」把預算期別改成 ${period} 才會生效`, 'warn');
    else toast(`已匯入 ${result.rows.length} 筆科目`);
    await renderBudget();
  }

  /* ---------------- 設定 ---------------- */

  const CARRY_KEYS = [['common', '每一筆都要帶'], ['reimburse', '事後報帳'], ['advance', '預先支用'], ['transfer', '匯款申請'], ['income', '報收入'], ['meal', '科目有「餐」字時']];

  async function renderSettings() {
    const [s, paused] = await Promise.all([
      q(sb.from('rb_settings').select('*').eq('id', 1).single()),
      q(sb.from('rb_paused_dates').select('day, reason').order('day')),
    ]);
    S.settings = s;
    S.paused = new Map((paused || []).map((p) => [p.day, p.reason]));
    const set = (id, v) => { $(`#${id}`).value = v ?? ''; };
    const dayOpts = WEEK.map((w, i) => `<option value="${i}">週${w}</option>`).join('');
    $('#set-regular-day').innerHTML = dayOpts;
    $('#set-special-day').innerHTML = dayOpts;
    set('set-semester', s.semester_name);
    set('set-start', s.start_date);
    set('set-end', s.end_date);
    set('set-regular-day', s.regular_day);
    set('set-regular-start', hhmm(s.regular_start));
    set('set-regular-end', hhmm(s.regular_end));
    set('set-special-day', s.special_day);
    set('set-special-start', hhmm(s.special_start));
    set('set-special-end', hhmm(s.special_end));
    set('set-slot', String(s.slot_minutes || 15));
    set('set-finance-email', s.finance_email);
    set('set-cap', s.email_cap_24h);
    $('#set-reminder').checked = Boolean(s.reminder_enabled);
    $('#set-notify-done').checked = Boolean(s.notify_done);
    set('set-budget-period', s.budget_period);
    set('set-privacy', s.privacy_notice);
    const c = s.carry_list || {};
    $('#carry-fields').innerHTML = CARRY_KEYS.map(([k, label]) => `<div><label class="label" for="carry-${k}">${label}</label>
      <textarea class="input min-h-[120px]" id="carry-${k}" autocomplete="off">${esc((c[k] || []).join('\n'))}</textarea></div>`).join('');
    $('#settings-status').textContent = '修改後記得儲存';
    clearErrors($('#form-settings'));
    drawPaused();
  }

  function drawPaused() {
    const today = taipeiToday();
    const list = [...S.paused].sort(([a], [b]) => a.localeCompare(b));
    $('#paused-list').innerHTML = list.length ? list.map(([d, r]) => `<li class="flex flex-wrap items-center justify-between gap-3 py-2">
        <span class="${d < today ? 'text-ink-2' : ''}"><strong class="${d < today ? 'font-normal' : ''}">${fmtDay(d, true)}</strong>・${esc(r)}${d < today ? '（已過）' : ''}</span>
        <button type="button" class="btn-ghost btn-sm" data-action="paused-remove" data-day="${d}" aria-label="移除 ${fmtDay(d)} 的暫停">移除</button></li>`).join('')
      : '<li class="py-3 text-ink-2">目前沒有暫停的日期。</li>';
  }

  async function onPausedSubmit(e) {
    e.preventDefault();
    const form = e.currentTarget;
    clearErrors(form);
    const day = $('#paused-day').value;
    const reason = clean($('#paused-reason').value);
    const errs = [];
    if (!day) errs.push([$('#paused-day'), '請選擇日期']);
    if (!reason || reason.length > 40 || /[<>]/.test(reason)) errs.push([$('#paused-reason'), '請寫原因（1～40 字）']);
    if (!showErrors(errs)) return;
    await withBusy(form.querySelector('[type=submit]'), async () => {
      try {
        await q(sb.from('rb_paused_dates').insert({ day, reason }).select('day'));
      } catch (err) {
        setFieldError($('#paused-day'), /重複/.test(errText(err)) ? '這一天已經在暫停名單裡' : errText(err));
        return;
      }
      await loadRecords(true).catch(() => {});
      const n = (A.records || []).filter((r) => r.reimbursement_date === day && ['submitted', 'approved', 'returned'].includes(r.status)).length;
      if (n) toast(`已暫停 ${fmtDay(day)}；那天已經有 ${n} 筆登記，請另外通知申請人改日期`, 'warn');
      else toast(`已暫停 ${fmtDay(day)}`);
      S.paused.set(day, reason);
      form.reset();
      drawPaused();
      RB.loadPublic();
    });
  }

  async function pausedRemove(el) {
    const day = el.dataset.day;
    await withBusy(el, async () => {
      try {
        await q(sb.from('rb_paused_dates').delete().eq('day', day));
        S.paused.delete(day);
        drawPaused();
        toast(`${fmtDay(day)} 恢復可以報帳`);
        $('#paused-day').focus();
        RB.loadPublic();
      } catch (err) { toast(errText(err), 'error'); }
    });
  }

  async function onSettingsSubmit(e) {
    e.preventDefault();
    const form = e.currentTarget;
    clearErrors(form);
    const v = (id) => $(`#${id}`).value;
    const errs = [];
    const name = clean(v('set-semester'));
    if (!name || /[<>]/.test(name)) errs.push([$('#set-semester'), '請填學期名稱']);
    if (!v('set-start')) errs.push([$('#set-start'), '請選擇學期開始日']);
    if (!v('set-end') || v('set-end') < v('set-start')) errs.push([$('#set-end'), '學期結束要在開始之後']);
    if (!v('set-regular-start') || !v('set-regular-end') || v('set-regular-end') <= v('set-regular-start')) errs.push([$('#set-regular-end'), '結束時間要晚於開始時間']);
    if (!v('set-special-start') || !v('set-special-end') || v('set-special-end') <= v('set-special-start')) errs.push([$('#set-special-end'), '結束時間要晚於開始時間']);
    if (!isEmail(v('set-finance-email').trim())) errs.push([$('#set-finance-email'), '信箱格式不正確']);
    const cap = Number(v('set-cap'));
    if (!Number.isInteger(cap) || cap < 1 || cap > 450) errs.push([$('#set-cap'), '請填 1～450 的整數']);
    const period = clean(v('set-budget-period'));
    if (!period || period.length > 20 || /[<>]/.test(period)) errs.push([$('#set-budget-period'), '請填預算期別，例如 27-1']);
    const privacy = String(v('set-privacy')).trim();
    if (!privacy || privacy.length > 2000 || /[<>]/.test(privacy)) errs.push([$('#set-privacy'), '請填個資告知（2000 字內，不能包含 < 或 >）']);
    const carry = {};
    for (const [k] of CARRY_KEYS) {
      const lines = String(v(`carry-${k}`)).split(/\r?\n/).map(clean).filter(Boolean);
      if (lines.some((x) => x.length > 200 || /[<>]/.test(x))) errs.push([$(`#carry-${k}`), '每行 200 字內，不能包含 < 或 >']);
      carry[k] = lines;
    }
    if (!showErrors(errs)) { toast(`有 ${errs.length} 個地方要修正`, 'error'); return; }
    const payload = {
      semester_name: name, start_date: v('set-start'), end_date: v('set-end'),
      regular_day: Number(v('set-regular-day')), regular_start: v('set-regular-start'), regular_end: v('set-regular-end'),
      special_day: Number(v('set-special-day')), special_start: v('set-special-start'), special_end: v('set-special-end'),
      slot_minutes: Number(v('set-slot')), finance_email: v('set-finance-email').trim().toLowerCase(), email_cap_24h: cap,
      reminder_enabled: $('#set-reminder').checked, notify_done: $('#set-notify-done').checked,
      budget_period: period, privacy_notice: privacy, carry_list: carry,
    };
    await withBusy(form.querySelector('[type=submit]'), async () => {
      try {
        const rows = await q(sb.from('rb_settings').update(payload).eq('id', 1).select('id'));
        if (!rows?.length) throw new Error('沒有權限修改設定');
        await RB.loadPublic();
        S.budget = null;
        $('#settings-status').textContent = `已儲存（${fmtTime(new Date().toISOString())}）`;
        toast('設定已儲存');
      } catch (err) { toast(errText(err), 'error'); }
    });
  }

  /* ---------------- 寄信紀錄 ---------------- */

  const MAIL_TYPE = {
    batch_submitted: '登記確認信', record_cancelled: '取消通知', record_returned: '退件通知', record_done: '完成通知', record_void: '作廢通知',
    reminder: '報帳前一天提醒', account_approved: '帳號核准通知', password_reset: '密碼重設驗證碼', summary: '報帳總表', test: '測試信',
  };
  const MAIL_STATUS = {
    pending_approval: ['待核准', 'tag-submitted'], approved: ['排隊中', 'tag-submitted'], sending: ['寄送中', 'tag-approved'],
    sent: ['已寄出', 'tag-done'], failed: ['寄送失敗', 'tag-returned'], blocked: ['已擋下', 'tag-returned'], cancelled: ['已取消', 'tag-cancelled'],
  };
  const MAIL_TABS = [
    { key: 'all', label: '全部', match: () => true },
    { key: 'queue', label: '排隊中', match: (m) => ['pending_approval', 'approved', 'sending'].includes(m.status) },
    { key: 'sent', label: '已寄出', match: (m) => m.status === 'sent' },
    { key: 'failed', label: '失敗・擋下', match: (m) => ['failed', 'blocked'].includes(m.status) },
  ];

  async function renderMail() {
    if (!A.emails) $('#mail-list').innerHTML = loadingHtml;
    const [emails, left] = await Promise.all([
      q(sb.from('rb_email_queue').select('id, template_key, record_id, to_email, subject, body, status, error, sent_at, created_at')
        .order('created_at', { ascending: false }).limit(300)),
      rpc('rb_emails_left_24h').catch(() => null),
    ]);
    A.emails = emails || [];
    A.mailLeft = left;
    drawMail();
  }

  function drawMail() {
    const cap = S.settings?.email_cap_24h;
    $('#mail-sub').textContent = `過去 24 小時還能寄 ${A.mailLeft ?? '—'} 封（上限 ${cap ?? '—'} 封）。和聖誕露天電影院共用學生會 Gmail。`;
    const stale = A.emails.filter((m) => ['approved', 'pending_approval'].includes(m.status) && Date.now() - new Date(m.created_at).getTime() > 15 * 60 * 1000).length;
    const tabs = MAIL_TABS.map((t) => ({ ...t, count: A.emails.filter(t.match).length }));
    $('#mail-tabs').innerHTML = tabsHtml('mail-tab', tabs, A.mailTab, 'mail-list');
    const list = $('#mail-list');
    list.setAttribute('role', 'tabpanel');
    list.setAttribute('aria-labelledby', `mail-tab-${A.mailTab}`);
    const rows = A.emails.filter(MAIL_TABS.find((t) => t.key === A.mailTab).match);
    const warn = stale ? `<div class="notice-warn">有 ${stale} 封信排隊超過 15 分鐘還沒寄出。最常見的原因是學生會 Gmail 還沒授權給報帳系統，或今天的額度用完了。</div>` : '';
    list.innerHTML = warn + (rows.length ? rows.map((m) => {
      const [label, cls] = MAIL_STATUS[m.status] || [m.status, 'tag-neutral'];
      const rec = m.record_id && !String(m.record_id).startsWith('remind:') ? `・${esc(m.record_id)}` : '';
      return `<article class="card p-4 sm:p-5">
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div class="min-w-0">
            <p class="text-base text-ink-2">${esc(MAIL_TYPE[m.template_key] || m.template_key)}・${fmtTime(m.created_at)}${rec}</p>
            <h3 class="font-bold break-words">${esc(m.subject)}</h3>
            <p class="text-base text-ink-2 break-all">寄給 ${esc(m.to_email)}${m.sent_at && m.status === 'sent' ? `・寄出 ${fmtTime(m.sent_at)}` : ''}</p>
          </div>
          <span class="${cls}">${esc(label)}</span>
        </div>
        ${m.error ? `<p class="notice-error mt-3 break-words">${esc(m.error)}</p>` : ''}
        <details class="mt-2"><summary class="cursor-pointer font-semibold min-h-[44px] flex items-center">看信件內容</summary>
          <pre class="mt-2 whitespace-pre-wrap break-words font-sans text-base bg-canvas border border-line rounded-xl p-3">${esc(m.body)}</pre></details>
      </article>`;
    }).join('') : emptyHtml('這裡沒有信件。'));
    list.classList.add('space-y-3');
  }

  async function retryFailed(el) {
    const ids = (A.emails || []).filter((m) => ['failed', 'blocked'].includes(m.status)).map((m) => m.id);
    if (!ids.length) { toast('沒有寄送失敗的信', 'warn'); return; }
    await withBusy(el, async () => {
      try {
        const n = await rpc('rb_admin_retry_emails', { p_ids: ids });
        await api('kick').catch(() => {});
        toast(`已重新排入 ${n ?? ids.length} 封信`);
        await renderMail();
        updateBadges();
      } catch (e) { toast(errText(e), 'error'); }
    });
  }

  async function sendTest() {
    const to = S.settings?.finance_email || '';
    const ok = await modal({
      title: '寄測試信？',
      body: `<p>會從學生會 Gmail 寄一封測試信到財務部信箱 <strong>${esc(to)}</strong>，確認寄信功能正常。</p>`,
      submitLabel: '寄出測試信',
      onSubmit: async () => {
        const r = await api('admin-test-email');
        if (r.status === 'sent') toast(`測試信已寄到 ${to}`);
        else if (r.skipped) toast('測試信已排隊，但 Gmail 還沒授權，暫時寄不出去', 'warn');
        else toast(`測試信狀態：${MAIL_STATUS[r.status]?.[0] || r.status || '未知'}${r.error ? `（${r.error}）` : ''}`, 'error');
        return true;
      },
    });
    if (ok) await renderMail();
  }

  /* ---------------- 操作紀錄 ---------------- */

  const ACTION_LABEL = {
    register: '註冊帳號', record_submit: '登記報帳', record_edit: '修改報帳', record_cancel: '取消報帳', record_approve: '審核通過',
    record_return: '退件', record_reopen: '撤回審核', record_pay: '撥款／收款完成', record_unpay: '撤回完成', record_actual: '更正實際金額',
    record_void: '作廢', record_onsite: '現場補登', user_approve: '核准帳號', user_disable: '停用帳號', user_enable: '重新啟用帳號',
    user_reject: '拒絕帳號', term_reset: '換屆', admin_set_password: '管理員重設密碼', password_reset: '忘記密碼重設', email_test: '寄測試信',
    email_summary: '寄總表', email_retry: '重寄失敗的信', settings_update: '修改設定', profile_update: '修改人員資料', profile_delete: '刪除人員資料',
  };
  function logSummary(l) {
    const d = l.detail || {};
    const parts = [];
    if (d.ids) parts.push(`單號 ${[].concat(d.ids).join('、')}`);
    if (d.date) parts.push(`報帳日 ${d.date}`);
    if (d.total != null) parts.push(`合計 ${money(d.total)}`);
    if (d.for) parts.push(`代 ${d.for} 補登`);
    if (d.name) parts.push(d.name);
    if (d.reason) parts.push(`原因：${d.reason}`);
    if (d.note) parts.push(`備註：${d.note}`);
    if (d.disabled != null) parts.push(`停用 ${d.disabled} 個帳號`);
    if (d.count != null) parts.push(`${d.count} 筆`);
    if (d.actual_amount != null) parts.push(`實際金額 ${[].concat(d.actual_amount).filter((x) => x != null).map(money).join(' → ')}`);
    return parts.join('・');
  }

  async function renderLog() {
    $('#log-list').innerHTML = loadingHtml;
    const [rows] = await Promise.all([q(sb.from('rb_audit_log').select('*').order('at', { ascending: false }).limit(200)), loadUsers()]);
    if (!rows?.length) { $('#log-list').innerHTML = emptyHtml('還沒有操作紀錄。'); return; }
    $('#log-list').innerHTML = `<div class="card"><div class="table-wrap"><table class="table">
      <caption class="sr-only">最近 200 筆操作紀錄</caption>
      <thead><tr><th scope="col">時間</th><th scope="col">誰</th><th scope="col">動作</th><th scope="col">內容</th></tr></thead>
      <tbody>${rows.map((l) => {
        const target = l.entity === 'rb_profiles' ? userName(l.entity_id) || '' : (l.entity_id && !/^[0-9a-f-]{36}$/.test(l.entity_id) ? l.entity_id : '');
        return `<tr><td class="whitespace-nowrap">${fmtTime(l.at)}</td><td class="whitespace-nowrap">${esc(userName(l.actor) || (l.actor ? '（已刪除的帳號）' : '系統'))}</td>
          <td class="whitespace-nowrap">${esc(ACTION_LABEL[l.action] || l.action)}${target ? `<br><span class="text-ink-2">${esc(target)}</span>` : ''}</td>
          <td class="min-w-[16rem]">${esc(logSummary(l))}${l.detail ? `<details><summary class="cursor-pointer text-ink-2 min-h-[32px]">完整內容</summary>
            <pre class="mt-1 whitespace-pre-wrap break-all text-[13px] bg-canvas border border-line rounded-lg p-2">${esc(JSON.stringify(l.detail, null, 1))}</pre></details>` : ''}</td></tr>`;
      }).join('')}</tbody></table></div></div>`;
  }

  /* ---------------- 事件 ---------------- */

  const RENDER = { records: renderRecords, day: renderDay, users: renderUsers, budget: renderBudget, settings: renderSettings, mail: renderMail, log: renderLog };

  function bindOnce() {
    if (A.bound) return;
    A.bound = true;
    $('#rec-search').addEventListener('input', debounce((e) => { A.filters.search = e.target.value; A.recLimit = 200; drawRecords(); }, 200));
    $('#rec-date').addEventListener('change', (e) => { A.filters.date = e.target.value; A.recLimit = 200; drawRecords(); });
    $('#rec-dept').addEventListener('change', (e) => { A.filters.dept = e.target.value; A.recLimit = 200; drawRecords(); });
    bindTabs($('#rec-tabs'), (key) => { A.recTab = key; A.recLimit = 200; drawRecords(); });
    $('#rec-list').addEventListener('click', (e) => {
      if (e.target.closest('button, a')) return;
      const tr = e.target.closest('tr[data-row]');
      if (tr) openRecord(tr.dataset.row);
    });
    $('#day-dates').addEventListener('change', (e) => {
      if ((e.target.name === 'day-date' || e.target.id === 'day-other') && e.target.value) {
        const keepFocus = e.target.id;
        A.dayDate = e.target.value;
        drawDayChips();
        drawDay();
        if (keepFocus) document.getElementById(keepFocus)?.focus();
        else $(`#day-dates input[value="${A.dayDate}"]`)?.focus();
      }
    });
    $('#day-search').addEventListener('input', debounce((e) => { A.daySearch = e.target.value; drawDay(); }, 200));
    bindTabs($('#user-tabs'), (key) => { A.userTab = key; drawUsers(); });
    $('#user-search').addEventListener('input', debounce((e) => { A.userSearch = e.target.value; drawUsers(); }, 200));
    $('#user-list').addEventListener('change', onUserChange);
    $('#budget-dept').addEventListener('change', (e) => { A.budget.dept = e.target.value; drawBudget(); });
    $('#budget-search').addEventListener('input', debounce((e) => { A.budget.search = e.target.value; drawBudget(); }, 200));
    $('#budget-filter').addEventListener('change', (e) => { A.budget.mode = e.target.value; drawBudget(); });
    bindTabs($('#mail-tabs'), (key) => { A.mailTab = key; drawMail(); });
    $('#form-settings').addEventListener('submit', onSettingsSubmit);
    $('#form-settings').addEventListener('input', () => { $('#settings-status').textContent = '有還沒儲存的修改'; });
    $('#form-paused').addEventListener('submit', onPausedSubmit);
    $('#admin-menu-list').addEventListener('click', (e) => { if (e.target.closest('a')) $('#dlg-menu').close(); });
  }

  const actions = {
    'open-admin-menu': () => $('#dlg-menu').showModal(),
    'admin-refresh': (el) => withBusy(el, async () => {
      try { await RENDER[A.current](); toast('已更新'); } catch (e) { toast(errText(e), 'error'); }
      updateBadges();
    }),
    'export-csv': () => exportCsv(),
    'send-summary': () => sendSummary(),
    'rec-more': () => { A.recLimit += 200; drawRecords(); },
    'open-record': (el) => openRecord(el.dataset.id),
    'rec-approve': (el) => recApprove(el),
    'rec-return': (el) => recReturn(el),
    'rec-reopen': (el) => simpleAction(el, () => rpc('rb_review_record', { p_id: el.dataset.id, p_action: 'reopen' }), `已撤回 ${el.dataset.id} 的審核`, { mail: false }),
    'rec-pay': (el) => {
      const actual = readActual();
      if (actual === null) return undefined;
      return simpleAction(el, () => rpc('rb_pay_record', { p_id: el.dataset.id, p_actual: actual }), `${el.dataset.id} 已完成`);
    },
    'rec-unpay': (el) => simpleAction(el, () => rpc('rb_pay_record', { p_id: el.dataset.id, p_undo: true }), `已撤回 ${el.dataset.id}，回到待撥款`, { mail: false }),
    'rec-actual': (el) => {
      const actual = readActual();
      if (actual === null) return undefined;
      return simpleAction(el, () => rpc('rb_pay_record', { p_id: el.dataset.id, p_actual: actual }), `已更正 ${el.dataset.id} 的實際金額`, { mail: false });
    },
    'rec-void': (el) => recVoid(el),
    'quick-approve': (el) => { A.lastOpen = el.dataset.id; return simpleAction(el, () => rpc('rb_review_record', { p_id: el.dataset.id, p_action: 'approve' }), `已審核通過 ${el.dataset.id}`, { mail: false }); },
    'quick-pay': (el) => { A.lastOpen = el.dataset.id; return simpleAction(el, () => rpc('rb_pay_record', { p_id: el.dataset.id }), `${el.dataset.id} 已完成`); },
    'print-sheet': () => printSheet(),
    'open-onsite': () => openOnsite(),
    'user-approve': (el) => userStatus(el, 'approve'),
    'user-reject': (el) => userReject(el),
    'user-disable': (el) => userDisable(el),
    'user-enable': (el) => userStatus(el, 'enable'),
    'user-password': (el) => userPassword(el),
    'open-term-reset': () => termReset(),
    'budget-import': () => budgetImport(),
    'budget-add': () => budgetAdd(),
    'budget-edit': (el) => budgetEdit(el),
    'paused-remove': (el) => pausedRemove(el),
    'retry-failed': (el) => retryFailed(el),
    'send-test': () => sendTest(),
  };

  function reset() {
    Object.assign(A, {
      records: null, users: null, emails: null, mailLeft: null, badges: {}, lastOpen: '', recTab: null, recLimit: 200,
      filters: { search: '', date: '', dept: '' }, dayDate: '', daySearch: '', userTab: 'pending', userSearch: '', mailTab: 'all',
      budget: { dept: '', search: '', mode: 'all' },
    });
  }

  window.RBAdmin = { render, reset, actions };
})();
