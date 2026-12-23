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
    visible: [], selected: new Set(),
    recTab: null, recLimit: 200, filters: { search: '', date: '', dept: '', kind: '' },
    dayDate: '', daySearch: '', userTab: 'pending', userSearch: '', mailTab: 'all',
    budget: { dept: '', search: '', mode: 'all', view: 'items' }, act: {}, deptView: 'items',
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
    { key: 'mail', label: '寄信', title: '寄信紀錄', can: isAdmin },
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
      icon(p.key)}<span class="flex-1">${p.title}</span>${n(p.key) ? `<span class="rounded-full bg-red-700 text-[#fff] text-[13px] px-2"><span class="sr-only">待處理 </span>${n(p.key)}</span>` : ''}</a></li>`).join('');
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
      if (isAdmin()) {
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

  // 審核、撥款後：重新讀資料；大螢幕的明細面板會自動跳到下一筆（處理完的那筆離開目前分頁時）
  async function afterChange({ mail = true } = {}) {
    const order = [...A.visible];
    const cur = A.lastOpen;
    const idx = order.indexOf(cur);
    if (mail) kickMail();
    await Promise.all([loadRecords(true), RB.ensureBudget(true)]);
    if (A.current === 'records') drawRecords();
    if (A.current === 'day') { drawDayChips(); drawDay(); }
    let target = cur;
    if (!A.visible.includes(cur)) target = order.slice(idx + 1).find((id) => A.visible.includes(id)) || '';
    if (panelMode()) {
      if (target) showDetail(target); else closeDetail();
    } else {
      if ($('#dlg-sheet').open) $('#dlg-sheet').close();
      focusOpen(target || cur);
    }
    // 重畫後焦點掉到頁面最上面時，放回剛處理的那一筆，鍵盤使用者不用重找
    if (document.activeElement === document.body) focusOpen(target || cur);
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
  const byDateDesc = (a, b) => b.reimbursement_date.localeCompare(a.reimbursement_date) || a.arrival_time.localeCompare(b.arrival_time) || a.id.localeCompare(b.id);
  const st = (s) => `<span class="st st-${esc(s)}">${esc(STATUS[s]?.label || s)}</span>`;
  const panelMode = () => window.matchMedia('(min-width: 1280px)').matches;
  function groupBy(list, keyFn) {
    const out = [];
    for (const x of list) {
      const k = keyFn(x);
      const last = out[out.length - 1];
      if (last && last.key === k) last.items.push(x); else out.push({ key: k, items: [x] });
    }
    return out;
  }
  function segHtml(prefix, segs, current, panelId) {
    return segs.map((t) => `<button type="button" role="tab" class="seg" id="${prefix}-${t.key}" data-tab="${t.key}" aria-selected="${t.key === current}"
      aria-controls="${panelId}" tabindex="${t.key === current ? 0 : -1}"><span class="seg-label">${esc(t.label)}</span><span class="seg-value">${esc(t.value)}</span>${
      t.sub ? `<span class="seg-sub">${esc(t.sub)}</span>` : ''}</button>`).join('');
  }
  const staticSegs = (segs) => segs.map((t) => `<div class="seg static"><span class="seg-label">${esc(t.label)}</span><span class="seg-value">${esc(t.value)}</span>${
    t.sub ? `<span class="seg-sub">${esc(t.sub)}</span>` : ''}</div>`).join('');

  function recFiltered() {
    const f = A.filters;
    const s = clean(f.search).toLowerCase();
    return (A.records || []).filter((r) => (!f.date || r.reimbursement_date === f.date) && (!f.dept || r.department === f.dept) && (!f.kind || r.kind === f.kind)
      && (!s || [r.id, r.submitter_name, r.payee, r.account_name, r.category_code, r.submitter_email].some((x) => String(x || '').toLowerCase().includes(s))));
  }

  async function renderRecords() {
    if (!A.recTab) A.recTab = perm('review') ? 'submitted' : 'approved';
    $('#btn-export').hidden = !perm('export');
    $('#btn-summary').hidden = !perm('mail');
    $('#btn-proxy-rec').hidden = !perm('onsite');
    if (!A.records) $('#rec-list').innerHTML = loadingHtml;
    await Promise.all([loadRecords(true), RB.ensureBudget(), loadUsers()]);
    const dates = [...new Set(A.records.map((r) => r.reimbursement_date))].sort().reverse();
    if (A.filters.date && !dates.includes(A.filters.date)) A.filters.date = '';
    $('#rec-date').innerHTML = `<option value="">全部報帳日</option>${dates.map((d) => `<option value="${d}" ${d === A.filters.date ? 'selected' : ''}>${fmtDay(d, true)}</option>`).join('')}`;
    $('#rec-dept').innerHTML = `<option value="">全部部門</option>${DEPARTMENTS.map((d) => `<option ${d === A.filters.dept ? 'selected' : ''}>${esc(d)}</option>`).join('')}`;
    $('#rec-kind').value = A.filters.kind || '';
    $('#rec-search').value = A.filters.search;
    drawRecords();
    if (panelMode() && A.lastOpen && A.visible.includes(A.lastOpen)) showDetail(A.lastOpen); else closeDetail();
  }

  function drawNextBanner() {
    const today = taipeiToday();
    const live = (A.records || []).filter((r) => ['submitted', 'approved'].includes(r.status) && r.reimbursement_date >= today);
    const box = $('#rec-next');
    if (!live.length) { box.innerHTML = ''; return; }
    const d = live.map((r) => r.reimbursement_date).sort()[0];
    const day = live.filter((r) => r.reimbursement_date === d);
    const cashOut = sum(day.filter((r) => ['advance', 'reimburse'].includes(r.kind)));
    const cashIn = sum(day.filter((r) => r.kind === 'income' && r.income_channel === 'cash'));
    const pend = day.filter((r) => r.status === 'submitted').length;
    box.innerHTML = `<div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 mb-3 rounded-ctl border border-line bg-white px-4 py-2.5">
      <p><strong>下一個報帳日 ${fmtDay(d)}</strong><span class="text-ink-2">：</span>${new Set(day.map((r) => r.submitter_id)).size} 人、${day.length} 筆
        <span class="text-ink-2">・</span>要準備現金 <strong class="tabular-nums">${money(cashOut)}</strong>
        <span class="text-ink-2">・</span>會收到現金 <span class="tabular-nums">${money(cashIn)}</span>${pend ? `<span class="text-ink-2">・</span><span class="font-semibold" style="color:#92400e">還有 ${pend} 筆待審核</span>` : ''}</p>
      <button type="button" class="link-btn" data-action="goto-day" data-day="${d}">開啟報帳當日 →</button></div>`;
  }

  const bulkMode = () => (A.recTab === 'submitted' && perm('review') ? 'approve' : A.recTab === 'approved' && perm('pay') ? 'pay' : null);

  function recRow(r, bulk) {
    const sel = r.id === A.lastOpen;
    const payee = r.payee !== r.submitter_name ? `<span class="muted">（領：${esc(r.payee)}）</span>` : '';
    const actual = r.actual_amount != null && Number(r.actual_amount) !== Number(r.amount) ? `<div class="muted text-[13px]">實際 ${money(r.actual_amount)}</div>` : '';
    return `<tr class="row" data-id="${esc(r.id)}" aria-current="${sel}">
      ${bulk ? `<td class="chk"><input type="checkbox" data-sel="${esc(r.id)}" aria-label="選取 ${esc(r.id)}" ${A.selected.has(r.id) ? 'checked' : ''}></td>` : ''}
      <td><button type="button" class="id-btn" data-action="open-record" data-id="${esc(r.id)}">${esc(r.id)}</button></td>
      <td class="tabular-nums whitespace-nowrap">${hhmm(r.arrival_time)}</td>
      <td class="whitespace-nowrap c-opt">${esc(r.department)}</td>
      <td>${esc(r.submitter_name)}${payee}</td>
      <td class="whitespace-nowrap c-opt">${esc(kindLabel(r))}</td>
      <td class="code c-opt">${esc(r.category_code)}</td>
      <td class="min-w-[8rem]">${esc(r.account_name)}</td>
      <td class="num">${money(r.amount)}${actual}</td>
      <td>${st(r.status)}</td>
    </tr>`;
  }
  const recItem = (r) => `<button type="button" class="ls-row" data-action="open-record" data-id="${esc(r.id)}" aria-current="${r.id === A.lastOpen}">
      <span class="ls-line"><span class="font-semibold tabular-nums whitespace-nowrap">${esc(r.id)}</span><span class="font-semibold tabular-nums whitespace-nowrap">${money(r.amount)}</span></span>
      <span class="ls-line text-[15px]"><span class="text-ink-2 min-w-0">${hhmm(r.arrival_time)}・${esc(r.department)}・${esc(r.submitter_name)}・${esc(r.account_name)}</span>${st(r.status)}</span>
    </button>`;

  function drawRecords() {
    const base = recFiltered();
    const f = A.filters;
    const segs = REC_TABS.map((t) => {
      const list = base.filter(t.match);
      const showSum = ['submitted', 'approved', 'done'].includes(t.key) && list.length;
      return { ...t, value: `${list.length} 筆`, sub: showSum ? totalsText(list, t.key === 'done' ? (x) => x.actual_amount ?? x.amount : (x) => x.amount) : '' };
    });
    $('#rec-tabs').innerHTML = segHtml('rec-tab', segs, A.recTab, 'rec-list');
    $('#rec-clear').hidden = !(f.search || f.date || f.dept || f.kind);
    $('#rec-meta').textContent = `${S.settings?.semester_name || ''}・共 ${(A.records || []).length} 筆`;
    drawNextBanner();
    const tab = REC_TABS.find((t) => t.key === A.recTab);
    const rows = base.filter(tab.match).sort(['submitted', 'approved', 'returned'].includes(A.recTab) ? byTime : byDateDesc);
    const shown = rows.slice(0, A.recLimit);
    A.visible = shown.map((r) => r.id);
    A.selected = new Set([...A.selected].filter((id) => A.visible.includes(id)));
    const list = $('#rec-list');
    list.setAttribute('role', 'tabpanel');
    list.setAttribute('aria-labelledby', `rec-tab-${A.recTab}`);
    drawBulk();
    if (!rows.length) { list.innerHTML = emptyHtml(f.search || f.date || f.dept || f.kind ? '沒有符合篩選的報帳單。' : `沒有「${tab.label}」的報帳單。`); return; }
    const bulk = bulkMode();
    const cols = bulk ? 10 : 9;
    const groups = groupBy(shown, (r) => r.reimbursement_date);
    const grpLabel = (g) => `<span>${fmtDay(g.key, true)}・${g.items.length} 筆</span><span class="tabular-nums">${totalsText(g.items)}</span>`;
    const more = rows.length - shown.length;
    list.innerHTML = `<div class="dt-wrap hidden lg:block"><table class="dt">
        <caption class="sr-only">${esc(tab.label)}的報帳單，共 ${rows.length} 筆，依報帳日分組</caption>
        <thead><tr>${bulk ? `<th class="chk" scope="col"><input type="checkbox" id="rec-all" aria-label="全選這一頁" ${A.selected.size && A.selected.size === A.visible.length ? 'checked' : ''}></th>` : ''}
          <th scope="col">單號</th><th scope="col">時間</th><th scope="col" class="c-opt">部門別</th><th scope="col">申請人</th><th scope="col" class="c-opt">類型</th><th scope="col" class="c-opt">代碼</th><th scope="col">科目</th><th scope="col" class="num">金額</th><th scope="col">狀態</th></tr></thead>
        <tbody>${groups.map((g) => `<tr class="grp"><td colspan="${cols}"><div class="flex flex-wrap justify-between gap-x-4">${grpLabel(g)}</div></td></tr>${g.items.map((r) => recRow(r, bulk)).join('')}`).join('')}</tbody>
      </table></div>
      <div class="ls lg:hidden">${groups.map((g) => `<div class="ls-grp">${grpLabel(g)}</div>${g.items.map(recItem).join('')}`).join('')}</div>
      ${more ? `<div class="mt-3 text-center"><button type="button" class="btn-secondary" data-action="rec-more">再顯示 ${Math.min(200, more)} 筆（還有 ${more} 筆）</button></div>` : ''}`;
  }

  function drawBulk() {
    const box = $('#rec-bulk');
    const mode = bulkMode();
    if (!mode || !A.selected.size) { box.hidden = true; box.innerHTML = ''; return; }
    const list = A.records.filter((r) => A.selected.has(r.id));
    box.hidden = false;
    box.innerHTML = `<p>已選 <strong>${list.length}</strong> 筆・<span class="tabular-nums">${totalsText(list)}</span></p>
      <div class="flex flex-wrap gap-2"><button type="button" class="btn-ghost btn-sm" data-action="bulk-clear">取消選取</button>
      <button type="button" class="btn-secondary btn-sm" data-action="bulk-print">列印報帳單</button>
      <button type="button" class="btn-primary btn-sm" data-action="bulk-run">${mode === 'approve' ? `這 ${list.length} 筆審核通過` : `這 ${list.length} 筆撥款／收款完成`}</button></div>`;
  }

  async function bulkRun(el) {
    const mode = bulkMode();
    const list = A.records.filter((r) => A.selected.has(r.id));
    if (!mode || !list.length) return;
    const verb = mode === 'approve' ? '審核通過' : '撥款／收款完成（實際金額＝申請金額）';
    const ok = await modal({
      title: `${list.length} 筆${mode === 'approve' ? '審核通過' : '撥款／收款完成'}？`,
      body: `<p>${list.length} 筆・${esc(totalsText(list))}，全部${verb}。</p>
        <ul class="max-h-48 overflow-y-auto text-[15px] text-ink-2 space-y-0.5">${list.map((r) => `<li>${esc(r.id)}・${esc(r.submitter_name)}・${esc(r.account_name)}・${money(r.amount)}</li>`).join('')}</ul>
        ${mode === 'pay' ? '<p class="hint">實際金額和申請金額不同的，請改用單筆處理。</p>' : ''}`,
      submitLabel: mode === 'approve' ? '全部審核通過' : '全部完成',
    });
    if (!ok) return;
    await withBusy(el, async () => {
      let done = 0;
      const fail = [];
      for (const r of list) {
        try {
          if (mode === 'approve') await rpc('rb_review_record', { p_id: r.id, p_action: 'approve' });
          else await rpc('rb_pay_record', { p_id: r.id });
          done += 1;
        } catch (e) { fail.push(`${r.id}：${errText(e)}`); }
      }
      A.selected.clear();
      if (fail.length) toast(`完成 ${done} 筆，${fail.length} 筆失敗：${fail.slice(0, 2).join('；')}`, 'error'); else toast(`已處理 ${done} 筆`);
      await afterChange({ mail: mode === 'pay' });
    });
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

  function fixFields(r, px = 'fx') {
    const kv = r.kind === 'income' ? `income:${r.income_channel}` : r.kind;
    return `<div class="grid sm:grid-cols-2 gap-3">
        <div><label class="label" for="${px}-kind">類型</label><select class="input" id="${px}-kind" autocomplete="off">${KIND_OPTS.map(([v, l]) => `<option value="${v}" ${v === kv ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
        <div><label class="label" for="${px}-dept">部門別</label><select class="input" id="${px}-dept" autocomplete="off">${DEPARTMENTS.map((d) => `<option ${d === r.department ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select></div>
      </div>
      <div><label class="label" for="${px}-budget">預算科目</label><select class="input" id="${px}-budget" autocomplete="off">
        <option value="">不對應預算科目（用下面的代碼）</option>${budgetOptions(r.budget_item_id)}</select></div>
      <div class="grid sm:grid-cols-[150px_1fr] gap-3">
        <div><label class="label" for="${px}-code">類款代碼</label><input class="input" id="${px}-code" value="${esc(r.category_code)}" autocomplete="off" maxlength="12"></div>
        <div><label class="label" for="${px}-name">科目名稱</label><input class="input" id="${px}-name" value="${esc(r.account_name)}" autocomplete="off" maxlength="60"></div>
      </div>
      <p class="hint mt-0">選了預算科目，代碼會自動改成那個科目的代碼。</p>
      <div class="max-w-xs"><label class="label" for="${px}-amount">申請金額（元）</label><input class="input tabular-nums" id="${px}-amount" value="${esc(r.amount)}" inputmode="numeric" autocomplete="off" maxlength="12"></div>`;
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

  // 列印報帳單：同一個申請人、同一個報帳日、還沒取消或退件的單（和「當日」每個人旁邊的列印一樣）
  const PRINTABLE = ['submitted', 'approved', 'done'];
  const printGroup = (r) => (A.records || []).filter((x) => x.submitter_id === r.submitter_id && x.reimbursement_date === r.reimbursement_date && PRINTABLE.includes(x.status));
  function recPrint(el) {
    const r = getRec(el.dataset.id);
    if (!r) return;
    const list = printGroup(r);
    return window.RBForms.arrange(list, { intro: `${r.submitter_name}・${fmtDay(r.reimbursement_date, true)}・${list.length} 筆` });
  }
  function dayPrintAll() {
    const list = A.records.filter((r) => r.reimbursement_date === A.dayDate && PRINTABLE.includes(r.status));
    if (!list.length) { toast('這天沒有可以列印的報帳單（已取消、退件的不會印）', 'warn'); return; }
    const people = new Set(list.map((r) => r.submitter_id)).size;
    return window.RBForms.arrange(list, { intro: `${fmtDay(A.dayDate, true)}・${people} 人・${list.length} 筆，全部印出來` });
  }
  function bulkPrint() {
    const list = A.records.filter((r) => A.selected.has(r.id));
    if (!list.length) return;
    return window.RBForms.arrange(list, { intro: `選取的 ${list.length} 筆` });
  }

  function detailParts(r) {
    const b = RB.budgetById(r.budget_item_id);
    const kv = (rows) => `<dl class="kv">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>`;
    const hist = [['登記', `${fmtTime(r.created_at)}${r.created_by && r.created_by !== r.submitter_id ? `・${esc(userName(r.created_by) || '財務部')}代為登記` : ''}`]];
    if (r.corrected_at) hist.push(['更正', `${fmtTime(r.corrected_at)}・${esc(userName(r.corrected_by) || '財務部')}`]);
    if (r.reviewed_at) hist.push([r.status === 'returned' ? '退件' : '審核', `${fmtTime(r.reviewed_at)}・${esc(userName(r.reviewed_by))}`]);
    if (r.paid_at) hist.push(['完成', `${fmtTime(r.paid_at)}・${esc(userName(r.paid_by))}`]);
    if (r.status === 'cancelled') hist.push(['取消', esc(r.cancel_reason || '')]);
    if (r.voided_at) hist.push(['作廢', `${fmtTime(r.voided_at)}・${esc(userName(r.voided_by))}・${esc(r.void_reason)}`]);
    const budgetLine = b ? (b.is_income ? '收入科目' : `預算剩 ${money(b.remaining)}`) : '沒有對應預算科目';
    let body = `<div class="flex items-end justify-between gap-3">
        <p class="text-2xl font-bold tabular-nums">${money(r.amount)}${r.actual_amount != null ? `<span class="block text-[15px] font-normal text-ink-2">實際 ${money(r.actual_amount)}</span>` : ''}</p>${st(r.status)}</div>
      ${kv([
        ['報帳時間', `${fmtDay(r.reimbursement_date, true)} ${hhmm(r.arrival_time)}`],
        ['部門別', esc(r.department)],
        ['類型', esc(kindLabel(r))],
        ['代碼', `<span class="tabular-nums">${esc(r.category_code)}</span><span class="text-ink-2">・${budgetLine}</span>`],
        ['科目', esc(r.account_name)],
        ['申請人', `${esc(r.submitter_name)}<span class="text-ink-2">（${esc(submitterTitle(r))}）</span><br><a class="underline underline-offset-4 break-all inline-block py-[13px] -my-[13px]" href="mailto:${esc(r.submitter_email)}">${esc(r.submitter_email)}</a>`],
        ['領錢人', esc(r.payee)],
        ...(r.note ? [['備註', esc(r.note)]] : []),
        ...(r.review_note ? [['審核備註', esc(r.review_note)]] : []),
      ])}
      <div><h3 class="text-[15px] font-bold text-ink-2 mb-1">處理紀錄</h3>${kv(hist)}</div>`;
    const same = PRINTABLE.includes(r.status) ? printGroup(r) : [];   // 退件、取消、作廢的單不印
    if (same.length) {
      body += `<div class="flex flex-wrap items-center gap-x-3 gap-y-1"><button type="button" class="btn-secondary btn-sm" data-action="rec-print" data-id="${esc(r.id)}">列印報帳單</button>
        <span class="text-[14px] text-ink-2">${same.length > 1 ? `會一起印 ${esc(r.submitter_name)} 這天的 ${same.length} 筆` : '只有這一筆'}</span></div>`;
    }
    let foot = '';
    const rid = esc(r.id);
    if (r.status === 'submitted' && perm('review')) {
      body += `<details class="rounded-ctl border border-line px-4 py-2" id="fx-box"><summary class="cursor-pointer font-semibold min-h-[44px] inline-flex items-center">更正內容後再通過<span class="optional">選填</span></summary>
          <div class="mt-2 space-y-3 pb-2">${fixFields(r)}</div></details>
        <div><label class="label" for="sh-note">審核備註<span class="optional">選填・申請人看得到</span></label><textarea class="input min-h-[72px]" id="sh-note" maxlength="200" autocomplete="off"></textarea></div>`;
      foot = `<button type="button" class="btn-danger btn-sm" data-action="rec-return" data-id="${rid}">退件</button>
        <button type="button" class="btn-primary btn-sm" data-action="rec-approve" data-id="${rid}">審核通過</button>`;
    } else if (r.status === 'approved') {
      if (perm('pay')) body += actualField(r, r.kind === 'income' ? '實際收到金額' : '實際撥出金額');
      if (perm('review')) {
        foot += `<button type="button" class="btn-secondary btn-sm" data-action="rec-reopen" data-id="${rid}">撤回審核</button>
          <button type="button" class="btn-danger btn-sm" data-action="rec-return" data-id="${rid}">退件</button>`;
      }
      if (perm('pay')) {
        const verb = r.kind === 'income' ? '已收款' : r.kind === 'transfer' ? '已匯款' : '已撥款';
        foot += `<button type="button" class="btn-primary btn-sm" data-action="rec-pay" data-id="${rid}">確認${verb}</button>`;
      }
    } else if (r.status === 'done' && perm('pay')) {
      body += actualField(r, '實際金額');
      foot = `<button type="button" class="btn-secondary btn-sm" data-action="rec-unpay" data-id="${rid}">撤回完成</button>
        <button type="button" class="btn-secondary btn-sm" data-action="rec-actual" data-id="${rid}">更正實際金額</button>`;
    }
    if (perm('onsite') && ['submitted', 'approved', 'returned'].includes(r.status)) {
      foot = `<button type="button" class="btn-secondary btn-sm" data-action="rec-edit" data-id="${rid}">更正</button>${foot}`;
    }
    if (isAdmin() && r.status !== 'void') {
      foot = `<button type="button" class="btn-ghost btn-sm text-red-800 mr-auto" data-action="rec-void" data-id="${rid}">作廢</button>${foot}`;
    }
    return { title: `${r.submitter_name}・${r.account_name}`, body, foot };
  }

  const panelEl = () => (A.current === 'day' ? $('#day-panel') : $('#rec-panel'));
  const splitEl = () => (A.current === 'day' ? $('#day-split') : $('#rec-split'));
  const detailBody = () => (panelEl() && !panelEl().hidden ? $('.panel-body', panelEl()) : $('#sheet-body'));
  const detailOpen = () => (panelEl() && !panelEl().hidden) || $('#dlg-sheet').open;

  function showDetail(id) {
    const r = getRec(id);
    if (!r) return;
    A.lastOpen = id;
    $$('[data-id][aria-current]').forEach((el) => el.setAttribute('aria-current', String(el.dataset.id === id)));
    const d = detailParts(r);
    const i = A.visible.indexOf(id);
    const nav = `<button type="button" class="icon-btn" data-action="detail-step" data-step="-1" aria-label="上一筆" ${i <= 0 ? 'disabled' : ''}>↑</button>
      <button type="button" class="icon-btn" data-action="detail-step" data-step="1" aria-label="下一筆" ${i < 0 || i >= A.visible.length - 1 ? 'disabled' : ''}>↓</button>`;
    const panel = panelEl();
    if (panelMode() && panel) {
      if ($('#dlg-sheet').open) $('#dlg-sheet').close();
      panel.hidden = false;
      splitEl().classList.add('has-panel');
      panel.innerHTML = `<div class="panel-head"><div class="min-w-0"><p class="text-[14px] text-ink-2 tabular-nums">${esc(r.id)}${i >= 0 ? `・第 ${i + 1}／${A.visible.length} 筆` : ''}</p>
          <h2 class="text-lg font-bold break-words">${esc(d.title)}</h2></div>
          <div class="flex shrink-0">${nav}<button type="button" class="icon-btn" data-action="close-panel" aria-label="關閉明細">✕</button></div></div>
        <div class="panel-body">${d.body}</div>${d.foot ? `<div class="panel-foot">${d.foot}</div>` : ''}`;
    } else {
      openSheet({ kicker: `${r.id}${i >= 0 ? `・第 ${i + 1}／${A.visible.length} 筆` : ''}`, title: d.title, body: d.body, foot: d.foot });
    }
  }
  function closeDetail() {
    const panel = panelEl();
    if (panel) { panel.hidden = true; panel.innerHTML = ''; }
    splitEl()?.classList.remove('has-panel');
    $$('[data-id][aria-current="true"]').forEach((el) => el.setAttribute('aria-current', 'false'));
  }
  function stepDetail(step) {
    const i = A.visible.indexOf(A.lastOpen);
    const next = A.visible[i + step];
    if (!next) return;
    showDetail(next);
    const btn = $$(`[data-action="open-record"][data-id="${CSS.escape(next)}"]`).find((x) => x.offsetParent !== null);
    btn?.scrollIntoView({ block: 'nearest' });
  }
  const openRecord = showDetail;

  const getRec = (id) => (A.records || []).find((x) => x.id === id);

  async function recApprove(el) {
    const r = getRec(el.dataset.id);
    clearErrors(detailBody());
    const note = clean($('#sh-note').value);
    if (/[<>]/.test(note)) { setFieldError($('#sh-note'), '不能包含 < 或 >'); $('#sh-note').focus(); return; }
    const fix = collectFix(r);
    if (fix === false) return;
    await withBusy(el, async () => {
      try {
        await rpc('rb_review_record', { p_id: r.id, p_action: 'approve', p_note: note || null, p_fix: Object.keys(fix).length ? fix : null });
        toast(`已審核通過 ${r.id}${Object.keys(fix).length ? '（含更正，已寄信通知申請人）' : ''}`);
        await afterChange({ mail: Object.keys(fix).length > 0 });
      } catch (e) { formAlert(detailBody(), errText(e)); }
    });
  }

  // 後台更正：報帳時間、領錢人、部門、類型、科目、金額都能改；改完寄信告訴申請人改了什麼
  async function recEdit(el) {
    const r = getRec(el.dataset.id);
    if (!r) return;
    const s = S.settings;
    let saved = null;
    let notify = true;
    const ok = await modal({
      title: `更正 ${r.id}`,
      size: 'wide',
      body: `<p class="text-ink-2">直接改成正確的內容。${r.status === 'returned' ? '這筆是退件，改完會回到「待審核」。' : '狀態不會變。'}勾選寄信的話，系統會寄信告訴 ${esc(r.submitter_name)} 改了哪些地方。</p>
        <div class="grid sm:grid-cols-2 gap-3">
          <div><label class="label" for="ed-date">報帳日</label><input class="input" type="date" id="ed-date" value="${esc(r.reimbursement_date)}" min="${esc(s.start_date)}" max="${esc(s.end_date)}" autocomplete="off"></div>
          <div><label class="label" for="ed-time">到達時間</label><input class="input" type="time" id="ed-time" value="${esc(hhmm(r.arrival_time))}" autocomplete="off"></div>
        </div>
        <div><label class="label" for="ed-payee">實際領錢人</label><input class="input" id="ed-payee" value="${esc(r.payee)}" maxlength="30" autocomplete="off"></div>
        ${fixFields(r, 'ed')}
        <div><label class="label" for="ed-reason">更正說明<span class="optional">選填・會寫在信裡</span></label><textarea class="input min-h-[72px]" id="ed-reason" maxlength="200" autocomplete="off" placeholder="例如：金額依發票改成 800 元"></textarea></div>
        <label class="flex items-start gap-3 min-h-[44px] cursor-pointer"><input id="ed-notify" type="checkbox" class="mt-1 w-5 h-5 accent-brand" checked>
          <span>寄信通知 ${esc(r.submitter_name)}<span class="block text-[15px] text-ink-2 break-all">${esc(r.submitter_email)}</span></span></label>`,
      submitLabel: '儲存更正',
      onOpen: () => {
        // 選了預算科目，代碼和名稱跟著換（和「更正後通過」一樣）
        $('#ed-budget').addEventListener('change', () => {
          const b = RB.budgetById($('#ed-budget').value);
          if (b) { $('#ed-code').value = b.category_code; $('#ed-name').value = b.name; }
        });
      },
      onSubmit: async () => {
        const v = (id) => $(`#${id}`).value;
        const errs = [];
        const payee = clean(v('ed-payee'));
        const code = normCode(v('ed-code'));
        const name = clean(v('ed-name'));
        const amt = RB.parseAmount(v('ed-amount'));
        const reason = clean(v('ed-reason'));
        const budgetId = v('ed-budget');
        if (!v('ed-date') || v('ed-date') < s.start_date || v('ed-date') > s.end_date) errs.push([$('#ed-date'), `報帳日要在本學期（${s.start_date}～${s.end_date}）內`]);
        if (!v('ed-time')) errs.push([$('#ed-time'), '請填到達時間']);
        if (!payee || payee.length > 30 || /[<>]/.test(payee)) errs.push([$('#ed-payee'), '請填實際領錢人（1～30 字，不能包含 < 或 >）']);
        if (!budgetId && !/^\d{1,2}-(\d{1,2}|R)-\d{1,2}-\d{1,2}$/.test(code)) errs.push([$('#ed-code'), '沒選預算科目時，請填正確的類款代碼，例如 3-1-2-4']);
        if (!budgetId && !name) errs.push([$('#ed-name'), '沒選預算科目時，請填科目名稱']);
        if (name.length > 60 || /[<>]/.test(name)) errs.push([$('#ed-name'), '科目名稱最多 60 字，不能包含 < 或 >']);
        if (!amt) errs.push([$('#ed-amount'), '請填 1～10,000,000 的整數']);
        if (/[<>]/.test(reason)) errs.push([$('#ed-reason'), '不能包含 < 或 >']);
        if (!showErrors(errs)) return false;
        const [kind, ch] = v('ed-kind').split(':');
        const b = RB.budgetById(budgetId);
        notify = $('#ed-notify').checked;
        saved = await rpc('rb_staff_update_record', {
          p_id: r.id, p_date: v('ed-date'), p_time: v('ed-time'), p_payee: payee, p_department: v('ed-dept'),
          p_item: {
            kind, income_channel: ch || null, budget_item_id: b ? b.id : null,
            category_code: b ? '' : code, account_name: b && name === clean(b.name) ? '' : name, amount: String(amt),
          },
          p_reason: reason || null, p_notify: notify,
        });
        return true;
      },
    });
    if (!ok) return;
    toast(`已更正 ${r.id}${notify ? `，已寄信通知 ${r.submitter_name}` : ''}`);
    A.lastOpen = saved?.id || r.id;
    await afterChange({ mail: notify });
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
        if (detailOpen()) formAlert(detailBody(), errText(e)); else toast(errText(e), 'error');
      }
    });
  }

  function readActual() {
    const el = $('#sh-actual');
    clearErrors(detailBody());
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
    if (panelMode() && A.lastOpen && A.visible.includes(A.lastOpen)) showDetail(A.lastOpen); else closeDetail();
  }

  function drawDayChips() {
    const today = taipeiToday();
    const recDates = new Set(A.records.filter(LIVE).map((r) => r.reimbursement_date));
    const all = [...new Set([...recDates, ...RB.slotDays({ special: true, limit: 4 }).map((o) => o.d), A.dayDate])].sort();
    const chips = [...all.filter((d) => d < A.dayDate).slice(-3), ...all.filter((d) => d >= A.dayDate).slice(0, 5)];
    $('#day-dates').innerHTML = `${chips.map((d) => `<label class="chip"><input type="radio" class="sr-only" name="day-date" value="${d}" ${d === A.dayDate ? 'checked' : ''}>${
      fmtDay(d)}${d === today ? '・今天' : ''}</label>`).join('')}
      <span class="inline-flex items-center gap-2"><label class="text-[15px] text-ink-2" for="day-other">其他日期</label>
      <input class="input w-auto min-h-[44px] py-1.5" type="date" id="day-other" value="${A.dayDate}" autocomplete="off"></span>`;
  }

  function quickBtn(r) {
    if (r.status === 'submitted' && perm('review')) {
      return `<button type="button" class="btn-secondary btn-sm" data-action="quick-approve" data-id="${esc(r.id)}">審核通過</button>`;
    }
    if (r.status === 'approved' && perm('pay')) {
      const verb = r.kind === 'income' ? '收款完成' : r.kind === 'transfer' ? '已匯款' : '撥款完成';
      return `<button type="button" class="btn-secondary btn-sm" data-action="quick-pay" data-id="${esc(r.id)}">${verb}</button>`;
    }
    return '';
  }

  function drawDay() {
    const s = clean(A.daySearch).toLowerCase();
    const all = A.records.filter((r) => r.reimbursement_date === A.dayDate);
    const live = all.filter(LIVE);
    const open = (r) => ['submitted', 'approved'].includes(r.status); // 退件的要先改好才會處理
    const cashOut = live.filter((r) => ['advance', 'reimburse'].includes(r.kind) && open(r));
    const cashIn = live.filter((r) => r.kind === 'income' && r.income_channel === 'cash' && open(r));
    const transfer = live.filter((r) => (r.kind === 'transfer' || (r.kind === 'income' && r.income_channel === 'transfer')) && open(r));
    const doneN = live.filter((r) => r.status === 'done').length;
    $('#day-meta').textContent = `${fmtDay(A.dayDate, true)}・依到達時間排列；現場審核、撥款都在這頁完成`;
    $('#day-stats').innerHTML = staticSegs([
      { label: '登記', value: `${new Set(live.map((r) => r.submitter_id)).size} 人・${live.length} 筆` },
      { label: '要準備的現金', value: money(sum(cashOut)), sub: `${cashOut.length} 筆預支、報帳` },
      { label: '會收到的現金', value: money(sum(cashIn)), sub: `${cashIn.length} 筆現金收入` },
      { label: '匯款', value: `${transfer.length} 筆`, sub: transfer.length ? money(sum(transfer)) : '' },
      { label: '已完成', value: `${doneN} / ${live.length}` },
    ]);
    const rows = all.filter((r) => !s || [r.id, r.submitter_name, r.payee, r.account_name, r.category_code].some((x) => String(x || '').toLowerCase().includes(s)))
      .sort((a, b) => a.arrival_time.localeCompare(b.arrival_time) || a.submitter_name.localeCompare(b.submitter_name, 'zh-Hant') || a.id.localeCompare(b.id));
    A.visible = rows.map((r) => r.id);
    if (!rows.length) {
      $('#day-list').innerHTML = emptyHtml(all.length ? '沒有符合搜尋的單據。' : `${fmtDay(A.dayDate)} 沒有人登記報帳。`);
      return;
    }
    const groups = groupBy(rows, (r) => `${hhmm(r.arrival_time)}|${r.submitter_id}|${r.payee}`);
    const head = (g) => {
      const f = g.items[0];
      return `<span><span class="tabular-nums">${hhmm(f.arrival_time)}</span>　${esc(f.submitter_name)}<span class="font-normal text-ink-2">（${esc(submitterTitle(f))}）・領錢人 ${esc(f.payee)}・${esc(f.department)}</span></span>
        <span class="inline-flex items-center gap-3"><span class="tabular-nums">${totalsText(g.items.filter(LIVE))}</span>${
          g.items.some((r) => ['submitted', 'approved', 'done'].includes(r.status))
            ? `<button type="button" class="btn-secondary btn-sm" data-action="print-forms-group" data-ids="${esc(g.items.map((r) => r.id).join(','))}">列印報帳單</button>` : ''}</span>`;
    };
    $('#day-list').innerHTML = `<div class="dt-wrap hidden lg:block"><table class="dt">
        <caption class="sr-only">${fmtDay(A.dayDate)} 的報帳單，依到達時間和申請人分組</caption>
        <thead><tr><th scope="col">單號</th><th scope="col">類型</th><th scope="col" class="c-opt">代碼</th><th scope="col">科目</th><th scope="col" class="num">金額</th><th scope="col">狀態</th><th scope="col"><span class="sr-only">動作</span></th></tr></thead>
        <tbody>${groups.map((g) => `<tr class="grp"><td colspan="7"><div class="flex flex-wrap justify-between gap-x-4">${head(g)}</div></td></tr>${g.items.map((r) => `<tr class="row" data-id="${esc(r.id)}" aria-current="${r.id === A.lastOpen}">
            <td><button type="button" class="id-btn" data-action="open-record" data-id="${esc(r.id)}">${esc(r.id)}</button></td>
            <td class="whitespace-nowrap">${esc(kindLabel(r))}</td><td class="code c-opt">${esc(r.category_code)}</td><td>${esc(r.account_name)}</td>
            <td class="num">${money(r.actual_amount ?? r.amount)}</td><td>${st(r.status)}</td><td class="text-right">${quickBtn(r)}</td></tr>`).join('')}`).join('')}</tbody>
      </table></div>
      <div class="ls lg:hidden">${groups.map((g) => `<div class="ls-grp flex-wrap">${head(g)}</div>${g.items.map((r) => { const q = quickBtn(r); return `<div class="ls-item">${recItem(r)}${q ? `<div class="ls-act">${q}</div>` : ''}</div>`; }).join('')}`).join('')}</div>`;
  }

  function printSheet() {
    const rows = A.records.filter((r) => r.reimbursement_date === A.dayDate && LIVE(r))
      .sort((a, b) => a.arrival_time.localeCompare(b.arrival_time) || a.id.localeCompare(b.id));
    if (!rows.length) { toast('這天沒有要列印的單據', 'warn'); return; }
    $('#print-area').innerHTML = `<h1 style="font-size:16pt;margin:0 0 4px">政大學生會財務部 報帳簽收表</h1>
      <p style="margin:0 0 10px">${fmtDay(A.dayDate, true)}・共 ${rows.length} 筆・${totalsText(rows)}・列印時間 ${fmtTime(new Date().toISOString())}</p>
      <table class="sign-table"><thead><tr><th class="nw">時間</th><th class="nw">單號</th><th class="nw">部門</th><th class="nw">申請人</th><th>領錢人</th><th class="nw">類型</th><th>科目（代碼）</th><th class="nw num">申請金額</th><th class="nw num">實際金額</th><th class="nw">狀態</th><th class="sign">簽名</th></tr></thead>
      <tbody>${rows.map((r) => `<tr><td class="nw">${hhmm(r.arrival_time)}</td><td class="nw">${esc(r.id)}</td><td class="nw">${esc(r.department)}</td><td class="nw">${esc(r.submitter_name)}</td><td>${esc(r.payee)}</td>
        <td class="nw">${esc(kindLabel(r))}</td><td>${esc(r.account_name)}（${esc(r.category_code)}）</td><td class="nw num">${money(r.amount)}</td><td class="nw num">${r.actual_amount != null ? money(r.actual_amount) : ''}</td>
        <td class="nw">${esc(STATUS[r.status]?.label || r.status)}</td><td></td></tr>`).join('')}</tbody></table>`;
    window.RBForms.setPage('sheet');
    window.print();
  }

  // 代為登記：用和成員一樣的登記表（多筆、即時預覽紙本），帶入目前選的報帳日
  function openOnsite() {
    location.hash = `#/admin/new${A.dayDate ? `?date=${encodeURIComponent(A.dayDate)}` : ''}`;
  }

  /* ---------------- 人員與權限 ---------------- */

  const USER_TABS = [
    { key: 'pending', label: '待核准' },
    { key: 'active', label: '使用中' },
    { key: 'disabled', label: '已停用' },
  ];
  const POS_ORDER = ['會長', '副會長', '議長', '主席', '主委', '部長', '副議長', '副主席', '副主委', '秘書長', '次長', '議員', '秘書處', '委員', '部員'];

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
      ? `<div><label class="label" for="rolec-${id}">角色</label><select class="input min-w-[9.5rem]" id="rolec-${id}" data-user-role="${id}" autocomplete="off">${
        Object.entries(ROLE_LABEL).map(([k, v]) => `<option value="${k}" ${k === u.role ? 'selected' : ''}>${v}</option>`).join('')}</select></div>` : '';
    const special = u.status !== 'disabled'
      ? `<label class="flex items-center gap-2 min-h-[48px] cursor-pointer"><input type="checkbox" class="w-5 h-5 accent-brand" data-user-special="${id}" ${u.can_special ? 'checked' : ''}>例會授權日可以登記</label>` : '';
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
        <span class="text-[15px] font-semibold text-ink-2">${esc(ROLE_LABEL[u.role] || u.role)}</span>
      </div>
      <div class="mt-3 flex flex-wrap items-end gap-x-5 gap-y-3">${roleSel}${u.status !== 'disabled' ? `<div><label class="label" for="dcc-${id}">DC 編號</label><input class="input w-[12rem] tabular-nums" id="dcc-${id}" data-user-dc="${id}" value="${esc(u.discord_id || '')}" inputmode="numeric" maxlength="22" placeholder="未填" autocomplete="off"></div>` : ''}${special}<div class="flex flex-wrap gap-2 sm:ml-auto">${actions}</div></div>
    </article>`;
  }

  function userRow(u) {
    const self = u.id === S.profile.id;
    const id = esc(u.id);
    const role = u.status !== 'disabled' && !self
      ? `<label class="sr-only" for="role-${id}">${esc(u.full_name)} 的角色</label><select class="input min-h-[44px] py-1.5 min-w-[8.5rem]" id="role-${id}" data-user-role="${id}" autocomplete="off">${
        Object.entries(ROLE_LABEL).map(([k, v]) => `<option value="${k}" ${k === u.role ? 'selected' : ''}>${v}</option>`).join('')}</select>`
      : esc(ROLE_LABEL[u.role] || u.role);
    const special = u.status !== 'disabled'
      ? `<label class="inline-flex items-center gap-2 min-h-[44px] cursor-pointer"><input type="checkbox" class="w-5 h-5 accent-brand" data-user-special="${id}" ${u.can_special ? 'checked' : ''}><span class="sr-only">${esc(u.full_name)} </span>可以</label>` : '—';
    let actions = '';
    if (!self) {
      if (u.status === 'pending') actions = `<button type="button" class="btn-secondary btn-sm" data-action="user-approve" data-id="${id}">核准</button><button type="button" class="btn-ghost btn-sm text-red-800" data-action="user-reject" data-id="${id}">拒絕</button>`;
      else if (u.status === 'active') actions = `<button type="button" class="btn-ghost btn-sm" data-action="user-password" data-id="${id}">重設密碼</button><button type="button" class="btn-ghost btn-sm text-red-800" data-action="user-disable" data-id="${id}">停用</button>`;
      else actions = `<button type="button" class="btn-secondary btn-sm" data-action="user-enable" data-id="${id}">重新啟用</button>`;
    }
    const when = u.status === 'disabled' ? `停用 ${fmtTime(u.disabled_at).slice(0, 10)}${u.disabled_reason ? `（${esc(u.disabled_reason)}）` : ''}` : `註冊 ${fmtTime(u.created_at).slice(0, 10)}`;
    return `<tr><td class="font-semibold whitespace-nowrap">${esc(u.full_name)}${self ? '<span class="font-normal text-ink-2">（你）</span>' : ''}</td>
      <td class="whitespace-nowrap">${esc(titleOf(u))}</td><td class="break-all">${esc(u.email)}</td><td>${role}</td><td>${special}</td>
      <td>${u.status === 'disabled' ? '—' : `<label class="sr-only" for="dc-${id}">${esc(u.full_name)} 的 DC 編號</label><input class="input min-h-[44px] py-1.5 w-[11.5rem] tabular-nums" id="dc-${id}" data-user-dc="${id}" value="${esc(u.discord_id || '')}" inputmode="numeric" maxlength="22" placeholder="未填" autocomplete="off">`}</td>
      <td class="text-ink-2 whitespace-nowrap">${when}</td><td><div class="flex justify-end gap-1">${actions}</div></td></tr>`;
  }

  function drawUsers() {
    const s = clean(A.userSearch).toLowerCase();
    const base = A.users.filter((u) => !s || [u.full_name, u.email, u.department, u.position].some((x) => String(x || '').toLowerCase().includes(s)));
    $('#user-tabs').innerHTML = segHtml('user-tab', USER_TABS.map((t) => ({ ...t, value: `${base.filter((u) => u.status === t.key).length} 人` })), A.userTab, 'user-list');
    const list = $('#user-list');
    list.setAttribute('role', 'tabpanel');
    list.setAttribute('aria-labelledby', `user-tab-${A.userTab}`);
    const rows = base.filter((u) => u.status === A.userTab).sort((a, b) => (A.userTab === 'pending' ? a.created_at.localeCompare(b.created_at) : 0)
      || DEPARTMENTS.indexOf(a.department) - DEPARTMENTS.indexOf(b.department) || POS_ORDER.indexOf(a.position) - POS_ORDER.indexOf(b.position)
      || a.full_name.localeCompare(b.full_name, 'zh-Hant'));
    const empty = { pending: '沒有等待核准的帳號。', active: '沒有使用中的帳號。', disabled: '沒有停用的帳號。' }[A.userTab];
    if (!rows.length) { list.innerHTML = emptyHtml(empty); return; }
    list.innerHTML = `<div class="dt-wrap hidden lg:block"><table class="dt">
        <caption class="sr-only">${esc(USER_TABS.find((t) => t.key === A.userTab).label)}的帳號</caption>
        <thead><tr><th scope="col">姓名</th><th scope="col">部門職位</th><th scope="col">信箱</th><th scope="col">角色</th><th scope="col">例會授權日登記</th><th scope="col">DC 編號</th><th scope="col">日期</th><th scope="col"><span class="sr-only">動作</span></th></tr></thead>
        <tbody>${rows.map(userRow).join('')}</tbody></table></div>
      <div class="lg:hidden space-y-3">${rows.map(userCard).join('')}</div>`;
  }

  async function onUserChange(e) {
    const t = e.target;
    const id = t.dataset.userRole || t.dataset.userSpecial || t.dataset.userDc;
    if (!id) return;
    const u = A.users.find((x) => x.id === id);
    if (!u) return;
    if (t.dataset.userDc) {
      const val = t.value.replace(/\s+/g, '');
      clearErrors(t.closest('td, div') || t.parentElement);
      if (val && !/^\d{15,22}$/.test(val)) { setFieldError(t, 'DC 使用者編號是 15～22 位數字'); return; }
      try {
        const rows = await q(sb.from('rb_profiles').update({ discord_id: val || null }).eq('id', id).select('id'));
        if (!rows?.length) throw new Error('沒有權限修改');
        u.discord_id = val || null;
        t.value = val;
        toast(val ? `已記下 ${u.full_name} 的 DC 編號` : `已清除 ${u.full_name} 的 DC 編號`);
      } catch (err) { toast(errText(err), 'error'); t.value = u.discord_id || ''; }
      return;
    }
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
        <label class="flex items-start gap-3 min-h-[44px] cursor-pointer"><input id="m-term-keep" type="checkbox" class="mt-1 w-5 h-5 accent-brand">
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

  /* ---------------- 預算：部門按鈕、科目餘額、變動明細 ---------------- */
  // 預算頁和部長的「部門預算」頁共用；root 是畫面上的區塊前綴（budget／dept）
  const VIEWS_BUDGET = [{ key: 'items', label: '科目餘額' }, { key: 'log', label: '變動明細' }];

  async function renderBudget() {
    $('#budget-actions').hidden = !perm('budget');
    if (!S.budget) $('#budget-list').innerHTML = loadingHtml;
    A.act = {};
    await RB.ensureBudget(true);
    const list = S.budget || [];
    const before = sum(list.filter((b) => !b.is_income), (b) => b.used_before);
    $('#budget-sub').textContent = `預算期別 ${S.settings?.budget_period || '—'}・${list.length} 個科目・金額跟著報帳即時更新${
      before ? `・已核銷含對帳 Excel 紀錄 ${money(before)}` : ''}`;
    if (A.budget.dept && !RB.budgetDepts().includes(A.budget.dept)) A.budget.dept = '';
    $('#budget-search').value = A.budget.search;
    $('#budget-filter').value = A.budget.mode;
    drawBudget();
  }

  function drawBudgetTabs() {
    const depts = RB.budgetDepts();
    const cur = A.budget.dept;
    $('#budget-tabs').innerHTML = ['', ...depts].map((d) => `<button type="button" class="chip shrink-0" data-action="budget-dept" data-dept="${esc(d)}" aria-pressed="${d === cur}">${
      d ? esc(d) : '總覽'}</button>`).join('');
  }

  function drawBudget() {
    drawBudgetTabs();
    const dept = A.budget.dept;
    const f = A.budget;
    const s = clean(f.search).toLowerCase();
    const all = S.budget || [];
    $('#budget-toolbar').hidden = Boolean(dept) && A.budget.view === 'log';
    $('#budget-filter-box').hidden = !dept && !s;
    if (!all.length) {
      $('#budget-stats').innerHTML = '';
      $('#budget-views').hidden = true;
      $('#budget-list').innerHTML = emptyHtml('這個預算期別還沒有科目，按右上角「上傳預算書」匯入。');
      return;
    }
    if (dept) { drawDeptBudget('budget', dept, { readOnly: false }); return; }
    // 總覽：各部門的合計；有輸入搜尋時改列出符合的科目
    $('#budget-views').hidden = true;
    const exp = all.filter((b) => !b.is_income);
    const inc = all.filter((b) => b.is_income);
    $('#budget-stats').innerHTML = staticSegs([
      { label: '支出預算', value: money(sum(exp, (b) => b.budget_amount)), sub: `${exp.length} 個科目` },
      { label: '已核銷', value: money(sum(exp, (b) => b.used)) },
      { label: '審核中', value: money(sum(exp, (b) => b.pending)) },
      { label: '剩餘', value: money(sum(exp, (b) => b.remaining)) },
      { label: '預估收入', value: money(sum(inc, (b) => b.budget_amount)), sub: `已入帳 ${money(sum(inc, (b) => b.used))}` },
    ]);
    if (s) {
      const rows = filterItems(all.filter((b) => b.name.toLowerCase().includes(s) || b.category_code.toLowerCase().includes(s)));
      $('#budget-list').innerHTML = rows.length ? itemsTable(rows, { edit: perm('budget'), groupByDept: true }) : emptyHtml('沒有符合的科目。');
      return;
    }
    const groups = groupBy(exp, (b) => b.department);
    const pct = (g) => { const bud = sum(g.items, (b) => b.budget_amount); return bud > 0 ? Math.round(((bud - sum(g.items, (b) => b.remaining)) / bud) * 100) : 0; };
    const over = (g) => sum(g.items, (b) => b.remaining) < 0;
    const btn = (g, cls = '') => `<button type="button" class="link-btn ${cls}" data-action="budget-dept" data-dept="${esc(g.key)}">${esc(g.key)}<span class="sr-only">的預算</span></button>`;
    $('#budget-list').innerHTML = `<div class="dt-wrap hidden md:block"><table class="dt">
        <caption class="sr-only">各部門支出預算的合計，點部門名稱看那個部門</caption>
        <thead><tr><th scope="col">部門</th><th scope="col" class="num">科目</th><th scope="col" class="num">預算</th><th scope="col" class="num">已核銷</th>
          <th scope="col" class="num">審核中</th><th scope="col" class="num">剩餘</th><th scope="col" class="num">使用率</th></tr></thead>
        <tbody>${groups.map((g) => `<tr><td>${btn(g, 'min-h-[32px] font-semibold')}</td><td class="num">${g.items.length}</td>
          <td class="num">${money(sum(g.items, (b) => b.budget_amount))}</td><td class="num">${money(sum(g.items, (b) => b.used))}</td>
          <td class="num">${money(sum(g.items, (b) => b.pending))}</td><td class="num ${over(g) ? 'font-bold text-red-800' : ''}">${money(sum(g.items, (b) => b.remaining))}</td>
          <td>${usageBar(pct(g), over(g))}</td></tr>`).join('')}</tbody></table></div>
      <div class="ls md:hidden">${groups.map((g) => `<div class="px-4 py-2"><div class="ls-line items-center">${btn(g, 'min-h-[44px] font-semibold')}
          <span class="tabular-nums ${over(g) ? 'font-bold text-red-800' : ''}">剩 ${money(sum(g.items, (b) => b.remaining))}</span></div>
          <div class="ls-line text-[15px] text-ink-2 tabular-nums"><span>預算 ${money(sum(g.items, (b) => b.budget_amount))}・已核銷 ${money(sum(g.items, (b) => b.used))}${
            sum(g.items, (b) => b.pending) ? `・審核中 ${money(sum(g.items, (b) => b.pending))}` : ''}</span><span>${pct(g)}%</span></div></div>`).join('')}</div>`;
  }

  const usageBar = (p, over) => `<span class="usage"><span class="usage-bar ${over ? 'over' : ''}"><span style="width:${Math.max(0, Math.min(100, p))}%"></span></span><span class="tabular-nums w-11 text-right">${p}%</span></span>`;
  function filterItems(rows) {
    if (A.budget.mode === 'low') return rows.filter((b) => !b.is_income && (Number(b.remaining) < 0 || (Number(b.budget_amount) > 0 && Number(b.remaining) / Number(b.budget_amount) < 0.2)));
    if (A.budget.mode === 'used') return rows.filter((b) => Number(b.used) || Number(b.pending));
    return rows;
  }

  // 科目餘額表：預算、已核銷、審核中、剩餘；已核銷可以點開看每一筆
  function itemsTable(rows, { edit = false, groupByDept = false } = {}) {
    const pct = (b) => (Number(b.budget_amount) > 0 ? Math.round(((Number(b.budget_amount) - Number(b.remaining)) / Number(b.budget_amount)) * 100) : 0);
    const remCls = (b) => (Number(b.remaining) < 0 ? 'font-bold text-red-800' : '');
    const hasHist = (b) => Number(b.used) || Number(b.pending);
    const usedCell = (b) => (hasHist(b) ? `<button type="button" class="link-btn tabular-nums min-h-[32px]" data-action="budget-history" data-id="${b.id}">${money(b.used)}<span class="sr-only">，看${esc(b.name)}的變動明細</span></button>` : money(b.used));
    const pendCell = (b) => (Number(b.pending) ? `<span class="pend-text">${money(b.pending)}</span>` : money(0));
    const expRows = rows.filter((b) => !b.is_income);
    const incRows = rows.filter((b) => b.is_income);
    const groups = groupByDept ? groupBy(expRows, (b) => b.department).map((g) => ({ ...g, label: g.key })) : (expRows.length ? [{ key: 'exp', label: '支出科目', items: expRows }] : []);
    if (incRows.length) groups.push({ key: 'income', label: '收入科目', items: incRows, income: true });
    const grpRow = (g) => `<tr class="grp"><td colspan="2">${esc(g.label)}・${g.items.length} 項</td><td class="num">${money(sum(g.items, (b) => b.budget_amount))}</td>
        <td class="num">${money(sum(g.items, (b) => b.used))}</td><td class="num">${money(sum(g.items, (b) => b.pending))}</td>
        <td class="num">${g.income ? '' : money(sum(g.items, (b) => b.remaining))}</td><td></td>${edit ? '<td></td>' : ''}</tr>`;
    const itemRow = (b) => `<tr>
        <td class="code">${esc(b.category_code)}</td><td>${esc(b.name)}</td>
        <td class="num">${money(b.budget_amount)}</td><td class="num">${usedCell(b)}</td><td class="num">${pendCell(b)}</td>
        <td class="num ${remCls(b)}">${b.is_income ? '' : money(b.remaining)}</td><td>${b.is_income ? '' : usageBar(pct(b), Number(b.remaining) < 0)}</td>
        ${edit ? `<td class="text-right"><button type="button" class="link-btn min-h-[32px] whitespace-nowrap" data-action="budget-edit" data-id="${b.id}" aria-label="編輯 ${esc(b.name)}">編輯</button></td>` : ''}</tr>`;
    return `<div class="dt-wrap hidden lg:block"><table class="dt">
        <caption class="sr-only">預算科目，共 ${rows.length} 個</caption>
        <thead><tr><th scope="col">代碼</th><th scope="col">科目</th><th scope="col" class="num">預算</th><th scope="col" class="num">已核銷</th><th scope="col" class="num">審核中</th>
          <th scope="col" class="num">剩餘</th><th scope="col" class="num">使用率</th>${edit ? '<th scope="col"><span class="sr-only">操作</span></th>' : ''}</tr></thead>
        <tbody>${groups.map((g) => grpRow(g) + g.items.map(itemRow).join('')).join('')}</tbody></table></div>
      <div class="ls lg:hidden">${groups.map((g) => `<div class="ls-grp"><span>${esc(g.label)}・${g.items.length} 項</span><span class="tabular-nums">${g.income ? '' : `剩 ${money(sum(g.items, (b) => b.remaining))}`}</span></div>${
        g.items.map((b) => `<div class="px-4 py-2"><div class="ls-line items-center"><span class="min-w-0"><span class="text-ink-2 tabular-nums">${esc(b.category_code)}</span>　${esc(b.name)}</span>
          <span class="flex gap-3 shrink-0">${hasHist(b) ? `<button type="button" class="link-btn min-h-[44px] whitespace-nowrap" data-action="budget-history" data-id="${b.id}" aria-label="${esc(b.name)}的變動明細">明細</button>` : ''}${
            edit ? `<button type="button" class="link-btn min-h-[44px] whitespace-nowrap" data-action="budget-edit" data-id="${b.id}" aria-label="編輯 ${esc(b.name)}">編輯</button>` : ''}</span></div>
          <div class="ls-line text-[15px]"><span class="text-ink-2 tabular-nums min-w-0">${b.is_income ? `預估 ${money(b.budget_amount)}・已入帳 ${money(b.used)}`
            : `預算 ${money(b.budget_amount)}・已核銷 ${money(b.used)}`}${Number(b.pending) ? `・<span class="pend-text">審核中 ${money(b.pending)}</span>` : ''}</span>${
            b.is_income ? '' : `<span class="tabular-nums ${remCls(b)}">剩 ${money(b.remaining)}</span>`}</div></div>`).join('')}`).join('')}</div>`;
  }

  // 一個部門：上方合計、切換「科目餘額／變動明細」
  async function drawDeptBudget(root, dept, { readOnly }) {
    const items = (S.budget || []).filter((b) => b.department === dept);
    const exp = items.filter((b) => !b.is_income);
    const inc = items.filter((b) => b.is_income);
    const view = root === 'budget' ? A.budget.view : A.deptView;
    const segs = [
      { label: '預算', value: money(sum(exp, (b) => b.budget_amount)), sub: `${exp.length} 個支出科目` },
      { label: '已核銷', value: money(sum(exp, (b) => b.used)) },
      { label: '審核中', value: money(sum(exp, (b) => b.pending)), sub: sum(exp, (b) => b.pending) ? '還沒扣，通過後才算' : '' },
      { label: '剩餘', value: money(sum(exp, (b) => b.remaining)), sub: sum(exp, (b) => b.pending) ? `扣掉審核中；已核銷後剩 ${money(sum(exp, (b) => b.budget_amount) - sum(exp, (b) => b.used))}` : '' },
    ];
    if (inc.length) segs.push({ label: '預估收入', value: money(sum(inc, (b) => b.budget_amount)), sub: `已入帳 ${money(sum(inc, (b) => b.used))}` });
    $(`#${root}-stats`).innerHTML = staticSegs(segs);
    const tabs = $(`#${root}-views`);
    tabs.hidden = false;
    tabs.innerHTML = segHtml(`${root}-view`, VIEWS_BUDGET.map((t) => ({ ...t, value: t.key === 'items' ? `${items.length} 個科目` : '依日期列出' })), view, `${root}-list`);
    const list = $(`#${root}-list`);
    list.setAttribute('role', 'tabpanel');
    list.setAttribute('aria-labelledby', `${root}-view-${view}`);
    if (!items.length) { list.innerHTML = emptyHtml('這個部門在這個預算期沒有科目。'); return; }
    if (view === 'items') {
      const s = root === 'budget' ? clean(A.budget.search).toLowerCase() : '';
      const rows = filterItems(items.filter((b) => !s || b.name.toLowerCase().includes(s) || b.category_code.toLowerCase().includes(s)));
      list.innerHTML = rows.length ? itemsTable(rows, { edit: !readOnly && perm('budget') }) : emptyHtml('沒有符合的科目。');
      return;
    }
    list.innerHTML = loadingHtml;
    let act;
    try { act = await loadActivity(dept); } catch (e) { list.innerHTML = `<p class="notice-error">${esc(errText(e))}</p>`; return; }
    if ((root === 'budget' ? A.budget.dept : dept) !== dept || (root === 'budget' ? A.budget.view : A.deptView) !== 'log') return; // 載入時已經切走
    const canEdit = !readOnly && perm('budget');
    const ex = activityRows(act, (x) => !x.is_income);
    let html = timelineHtml({
      title: '支出', start: sum(exp, (b) => b.budget_amount), startLabel: `期初預算（預算書 ${act.period || ''}）`,
      rows: ex.done, pend: ex.pend, canEdit, after: sum(exp, (b) => b.remaining),
    });
    if (inc.length) {
      const ic = activityRows(act, (x) => x.is_income);
      html += timelineHtml({
        title: '收入', start: sum(inc, (b) => b.budget_amount), startLabel: '預估收入（預算書）', rows: ic.done, pend: ic.pend, canEdit, income: true,
      });
    }
    list.innerHTML = html;
  }

  async function loadActivity(dept, force = false) {
    const c = A.act[dept];
    if (!force && c && Date.now() - c.at < 120000) return c.data;
    const data = await rpc('rb_dept_activity', { p_department: dept });
    A.act[dept] = { at: Date.now(), data };
    return data;
  }

  // 報帳（已核銷／審核中）、對帳 Excel、手動補登，排成一條時間線；對帳 Excel 和系統報帳重複的那筆不算
  function activityRows(act, keep) {
    const done = [];
    const pend = [];
    for (const r of act.records || []) {
      if (!keep(r)) continue;
      const row = { date: r.date, code: r.code, name: r.name, src: 'rec', key: r.id, id: r.id, status: r.status,
        who: `${r.submitter}${r.payee && r.payee !== r.submitter ? `（領：${r.payee}）` : ''}`,
        amount: Number(r.status === 'done' ? (r.actual ?? r.amount) : r.amount) };
      (r.status === 'done' ? done : pend).push(row);
    }
    for (const l of act.ledger || []) {
      if (!keep(l) || l.dup) continue;
      done.push({ date: l.date, code: l.code, name: l.name, src: l.source, key: `L${String(l.id).padStart(9, '0')}`, ledgerId: l.id, note: l.note, by: l.by, amount: Number(l.amount) });
    }
    const order = (a, b) => String(a.date).localeCompare(String(b.date)) || String(a.key).localeCompare(String(b.key));
    return { done: done.sort(order), pend: pend.sort(order) };
  }
  const srcHtml = (x) => (x.src === 'rec' ? `系統報帳・${esc(x.who)}<span class="text-ink-2">・${esc(x.id)}</span>`
    : x.src === 'manual' ? `補登・${esc(x.note || '')}${x.by ? `<span class="text-ink-2">（${esc(x.by)}）</span>` : ''}` : '對帳 Excel');
  const signed = (amt, income) => (income ? money(amt) : amt >= 0 ? `−${money(amt)}` : `+${money(-amt)}`);

  // 期初金額 → 每一筆已核銷（支出扣掉、收入累加）→ 目前；審核中的另外列，換顏色
  function timelineHtml({ title, start, startLabel, rows, pend, canEdit, income = false, showItem = true, after = null }) {
    let run = income ? 0 : start;
    const lines = rows.map((x) => { run = income ? run + x.amount : run - x.amount; return { ...x, run }; });
    const now = run;
    const pendSum = sum(pend);
    const item = (x) => (showItem ? `<span class="tabular-nums text-ink-2">${esc(x.code)}</span> ${esc(x.name)}` : '');
    const del = (x) => (canEdit && x.src === 'manual' ? `<button type="button" class="link-btn min-h-[32px] whitespace-nowrap" data-action="ledger-del" data-id="${x.ledgerId}" aria-label="刪除 ${esc(fmtDay(x.date))} 的補登">刪除</button>` : '');
    const cols = (showItem ? 5 : 4) + (canEdit ? 1 : 0);
    const label = income ? '累計入帳' : '餘額';
    const after2 = after ?? (income ? now + pendSum : now - pendSum);
    const head = `<h2 class="text-lg font-bold mt-2">${esc(title)}的變動明細<span class="text-[15px] font-normal text-ink-2">・已核銷 ${rows.length} 筆${pend.length ? `・審核中 ${pend.length} 筆` : ''}</span></h2>`;
    const table = `<div class="dt-wrap hidden lg:block"><table class="dt">
        <caption class="sr-only">${esc(title)}：從${esc(startLabel)}開始，依日期列出每一筆和${label}</caption>
        <thead><tr><th scope="col">日期</th>${showItem ? '<th scope="col">科目</th>' : ''}<th scope="col">說明</th><th scope="col" class="num">金額</th><th scope="col" class="num">${label}</th>${canEdit ? '<th scope="col"><span class="sr-only">操作</span></th>' : ''}</tr></thead>
        <tbody>
          <tr class="grp"><td colspan="${showItem ? 3 : 2}">${esc(startLabel)}</td><td class="num">${money(start)}</td><td class="num">${money(income ? 0 : start)}</td>${canEdit ? '<td></td>' : ''}</tr>
          ${lines.length ? lines.map((x) => `<tr><td class="tabular-nums whitespace-nowrap">${esc(fmtDay(x.date))}</td>${showItem ? `<td>${item(x)}</td>` : ''}<td>${srcHtml(x)}</td>
            <td class="num">${signed(x.amount, income)}</td><td class="num ${!income && x.run < 0 ? 'font-bold text-red-800' : ''}">${money(x.run)}</td>${canEdit ? `<td class="text-right">${del(x)}</td>` : ''}</tr>`).join('')
            : `<tr><td colspan="${cols}" class="text-ink-2">還沒有已核銷的紀錄。</td></tr>`}
          <tr class="grp"><td colspan="${showItem ? 4 : 3}">${income ? '目前已入帳' : '目前剩餘（已核銷後）'}</td><td class="num">${money(now)}</td>${canEdit ? '<td></td>' : ''}</tr>
          ${pend.length ? `<tr class="pend-head"><td colspan="${cols}">審核中・還沒${income ? '入帳' : '扣'}，通過並完成後才算（${pend.length} 筆，${money(pendSum)}）</td></tr>
            ${pend.map((x) => `<tr class="pend-row"><td class="tabular-nums whitespace-nowrap">${esc(fmtDay(x.date))}</td>${showItem ? `<td>${item(x)}</td>` : ''}<td>${srcHtml(x)}・${st(x.status)}</td>
              <td class="num">${signed(x.amount, income)}</td><td class="num"></td>${canEdit ? '<td></td>' : ''}</tr>`).join('')}
            <tr class="pend-head"><td colspan="${showItem ? 4 : 3}">${income ? '全部入帳後' : '全部通過後剩'}</td><td class="num">${money(after2)}</td>${canEdit ? '<td></td>' : ''}</tr>` : ''}
        </tbody></table></div>`;
    const mob = `<div class="ls lg:hidden">
        <div class="ls-grp"><span>${esc(startLabel)}</span><span class="tabular-nums">${money(start)}</span></div>
        ${lines.length ? lines.map((x) => `<div class="px-4 py-2"><div class="ls-line"><span class="tabular-nums">${esc(fmtDay(x.date))}</span><span class="tabular-nums font-semibold">${signed(x.amount, income)}</span></div>
          <div class="ls-line text-[15px]"><span class="min-w-0">${showItem ? `${item(x)}<br>` : ''}<span class="text-ink-2">${srcHtml(x)}</span></span><span class="tabular-nums text-ink-2 whitespace-nowrap">${label} ${money(x.run)}</span></div>
          ${del(x) ? `<div class="text-right">${del(x).replace('min-h-[32px]', 'min-h-[44px]')}</div>` : ''}</div>`).join('') : '<p class="px-4 py-3 text-ink-2">還沒有已核銷的紀錄。</p>'}
        <div class="ls-grp"><span>${income ? '目前已入帳' : '目前剩餘（已核銷後）'}</span><span class="tabular-nums">${money(now)}</span></div>
        ${pend.length ? `<div class="pend-block"><p class="px-4 pt-3 pb-1 font-semibold">審核中・還沒${income ? '入帳' : '扣'}（${pend.length} 筆，${money(pendSum)}）</p>
          ${pend.map((x) => `<div class="px-4 py-2"><div class="ls-line"><span class="tabular-nums">${esc(fmtDay(x.date))}</span><span class="tabular-nums font-semibold">${signed(x.amount, income)}</span></div>
            <div class="text-[15px]">${showItem ? `${item(x)}<br>` : ''}${srcHtml(x)}・${st(x.status)}</div></div>`).join('')}
          <p class="px-4 pb-3 pt-1 font-semibold tabular-nums">${income ? '全部入帳後' : '全部通過後剩'} ${money(after2)}</p></div>` : ''}
      </div>`;
    return `<section class="space-y-2">${head}${table}${mob}</section>`;
  }

  // 科目的變動明細（點已核銷金額）：期初預算 → 每一筆 → 餘額；審核中的另外列
  async function budgetHistory(el) {
    const b = RB.budgetById(el.dataset.id);
    if (!b) return;
    let act;
    try { act = await loadActivity(b.department); } catch (e) { toast(errText(e), 'error'); return; }
    const { done, pend } = activityRows(act, (x) => x.code === b.category_code);
    const canEdit = A.current === 'budget' && !$('#view-admin-budget').hidden && perm('budget');
    await modal({
      title: `${b.category_code}　${b.name}`,
      size: 'wide',
      body: `<p class="text-ink-2 tabular-nums">${esc(b.department)}・${b.is_income ? `預估 ${money(b.budget_amount)}・已入帳 ${money(b.used)}`
        : `預算 ${money(b.budget_amount)}・已核銷 ${money(b.used)}・<span class="pend-text">審核中 ${money(b.pending)}</span>・剩 ${money(b.remaining)}`}</p>
        ${timelineHtml({ title: b.is_income ? '收入' : '支出', start: Number(b.budget_amount), startLabel: b.is_income ? '預估收入（預算書）' : '期初預算（預算書）',
          rows: done, pend, canEdit, income: b.is_income, showItem: false, after: b.is_income ? null : Number(b.remaining) })}`,
      submitLabel: '', cancelLabel: '關閉',
    });
  }

  // 手動補登：沒走報帳系統的支出或收入（例如直接匯款、現場收入）
  async function ledgerAdd() {
    const depts = RB.budgetDepts();
    const cur = depts.includes(A.budget.dept) ? A.budget.dept : '';
    const opts = (d) => {
      const items = (S.budget || []).filter((b) => b.department === d);
      const grp = (label, list) => (list.length ? `<optgroup label="${label}">${list.map((b) => `<option value="${esc(b.category_code)}">${esc(b.category_code)}　${esc(b.name)}</option>`).join('')}</optgroup>` : '');
      return `<option value="">請選擇科目</option>${grp('支出科目', items.filter((b) => !b.is_income))}${grp('收入科目', items.filter((b) => b.is_income))}`;
    };
    const today = taipeiToday();
    const ok = await modal({
      title: '補登支出／收入',
      body: `<p class="text-ink-2">沒有走報帳系統的入帳（例如直接匯款、現場收入）補登在這裡，會算進已核銷和剩餘，也會出現在變動明細。</p>
        <div class="grid sm:grid-cols-2 gap-3">
          <div><label class="label" for="lg-dept">部門</label><select class="input" id="lg-dept" autocomplete="off"><option value="">請選擇部門</option>${
            depts.map((d) => `<option ${d === cur ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select></div>
          <div><label class="label" for="lg-code">科目</label><select class="input" id="lg-code" autocomplete="off">${cur ? opts(cur) : '<option value="">先選部門</option>'}</select></div>
          <div><label class="label" for="lg-date">入帳日期</label><input class="input" id="lg-date" type="date" value="${today}" max="${today}" autocomplete="off"></div>
          <div><label class="label" for="lg-amount">金額（元）</label><input class="input tabular-nums" id="lg-amount" inputmode="numeric" autocomplete="off" aria-describedby="lg-amount-hint">
            <p class="hint" id="lg-amount-hint">退回的錢填負數，例如 -200</p></div>
        </div>
        <div><label class="label" for="lg-note">說明</label><input class="input" id="lg-note" maxlength="100" placeholder="例如：匯款付場地費" autocomplete="off"></div>`,
      submitLabel: '補登',
      onOpen: () => $('#lg-dept').addEventListener('change', (e) => { $('#lg-code').innerHTML = e.target.value ? opts(e.target.value) : '<option value="">先選部門</option>'; }),
      onSubmit: async () => {
        const code = $('#lg-code').value;
        const date = $('#lg-date').value;
        const raw = String($('#lg-amount').value || '').normalize('NFKC').replace(/[\s,]/g, '').replace(/^[−–]/, '-');
        const amount = /^-?\d{1,8}$/.test(raw) ? Number(raw) : NaN;
        const note = clean($('#lg-note').value);
        const errs = [];
        if (!$('#lg-dept').value) errs.push([$('#lg-dept'), '請選擇部門']);
        else if (!code) errs.push([$('#lg-code'), '請選擇科目']);
        if (!date) errs.push([$('#lg-date'), '請填入帳日期']);
        else if (date > today) errs.push([$('#lg-date'), '入帳日期不能是未來的日子']);
        if (!Number.isFinite(amount) || amount === 0 || Math.abs(amount) > 10000000) errs.push([$('#lg-amount'), '請填金額（整數，不能是 0；退回的錢填負數）']);
        if (!note) errs.push([$('#lg-note'), '請寫說明']);
        else if (/[<>]/.test(note)) errs.push([$('#lg-note'), '說明不能包含 < 或 >']);
        if (!showErrors(errs)) return false;
        await rpc('rb_ledger_add', { p_code: code, p_date: date, p_amount: amount, p_note: note });
        A.budget.lastAdd = { dept: $('#lg-dept').value, amount, code };
        return true;
      },
    });
    if (!ok) return;
    const { dept, amount, code } = A.budget.lastAdd;
    delete A.act[dept];
    toast(`已補登 ${dept} ${code} ${money(amount)}`);
    await RB.ensureBudget(true);
    if (!A.budget.dept || A.budget.dept === dept) { A.budget.dept = dept; A.budget.view = 'log'; }
    drawBudget();
  }

  async function ledgerDel(el) {
    const id = Number(el.dataset.id);
    const hit = Object.entries(A.act).map(([d, c]) => [d, (c.data.ledger || []).find((l) => l.id === id)]).find(([, l]) => l);
    if (!hit) return;
    const [dept, l] = hit;
    const ok = await modal({
      title: '刪除這筆補登？',
      body: `<p>${esc(fmtDay(l.date))}・${esc(l.code)} ${esc(l.name)}・${money(l.amount)}</p><p class="text-ink-2">${esc(l.note || '')}</p>
        <p>刪除後會從已核銷和變動明細拿掉，操作紀錄會留下這筆。</p>`,
      submitLabel: '刪除', submitKind: 'danger',
      onSubmit: async () => { await rpc('rb_ledger_delete', { p_id: id }); return true; },
    });
    if (!ok) return;
    if ($('#dlg-modal').open) $('#dlg-modal').close();
    delete A.act[dept];
    toast('已刪除這筆補登');
    await RB.ensureBudget(true);
    drawBudget();
  }

  // 部長看自己部門（唯讀）
  async function renderDept() {
    bindOnce();
    const dept = S.profile?.department || '';
    RB.showView('dept', `${dept} 預算`);
    $('#dept-title').textContent = `${dept} 預算`;
    $('#dept-sub').textContent = `預算期別 ${S.settings?.budget_period || '—'}・只能看，不能修改；有問題請找財務部`;
    $('#dept-list').innerHTML = loadingHtml;
    await RB.ensureBudget(true);
    await drawDeptBudget('dept', dept, { readOnly: true });
  }

  function budgetFields(b = {}) {
    return `<datalist id="budget-dept-list">${RB.budgetDepts().map((d) => `<option value="${esc(d)}">`).join('')}</datalist>
      <div class="grid sm:grid-cols-2 gap-3">
        <div><label class="label" for="bf-dept">部門</label><input class="input" id="bf-dept" list="budget-dept-list" value="${esc(b.department || '')}" maxlength="20" autocomplete="off"></div>
        <div><label class="label" for="bf-code">類款代碼</label><input class="input" id="bf-code" value="${esc(b.category_code || '')}" maxlength="12" autocomplete="off" placeholder="例如 3-1-2-4"></div>
      </div>
      <div><label class="label" for="bf-name">科目名稱</label><input class="input" id="bf-name" value="${esc(b.name || '')}" maxlength="60" autocomplete="off"></div>
      <div class="max-w-xs"><label class="label" for="bf-amount">預算金額（元）</label><input class="input tabular-nums" id="bf-amount" value="${esc(b.budget_amount ?? '')}" inputmode="decimal" autocomplete="off"></div>
      <label class="flex items-center gap-3 min-h-[44px] cursor-pointer"><input id="bf-income" type="checkbox" class="w-5 h-5 accent-brand" ${b.is_income ? 'checked' : ''}>這是收入科目</label>`;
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
        <label class="flex items-start gap-3 min-h-[44px] cursor-pointer"><input id="bf-off" type="checkbox" class="mt-1 w-5 h-5 accent-brand">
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

  // 對帳 Excel：每個部門工作表「附註」右邊，每一欄是一次報帳（上面有日期），格子裡是該科目那天報了多少
  function parseLedgerBook(sheets) {
    const norm = (v) => String(v ?? '').replace(/[\s　]/g, '');
    const num = (v) => { const t = String(v ?? '').replace(/,/g, '').trim(); if (!t) return null; const n = Number(t); return Number.isFinite(n) ? n : null; };
    const code = (v) => { const t = String(v ?? '').trim(); if (!t) return null; if (t.toUpperCase() === 'R') return 'R'; const n = Number(t); return Number.isFinite(n) ? Math.trunc(n) : null; };
    const isSerial = (n) => n != null && Number.isInteger(n) && n >= 43831 && n <= 51136; // 2020～2039 年的 Excel 日期
    const toDate = (n) => new Date(Date.UTC(1899, 11, 30) + n * 86400000).toISOString().slice(0, 10);
    const colName = (c) => { let s = ''; let n = c + 1; while (n) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
    let period = '';
    const entries = [];
    const warns = [];
    const used = [];
    for (const ws of sheets) {
      const income = /^\dR/.test(ws.name);
      if (!income && !deptOf(ws.name.replace(/^\d+R?/, ''))) continue;
      const rows = ws.rows;
      let noteCol = null; let start = null;
      for (let i = 0; i < Math.min(rows.length, 10); i += 1) {
        const raw = rows[i] || [];
        if (!period) {
          const m = raw.join('').match(/第(.{1,4}?)屆第(.{1,3}?)期/);
          if (m && cnNum(m[1]) && cnNum(m[2])) period = `${cnNum(m[1])}-${cnNum(m[2])}`;
        }
        raw.forEach((v, j) => { if (noteCol == null && norm(v) === '附註') noteCol = j; });
        if (norm(raw[0]) === '類') start = i + 1;
      }
      if (noteCol == null || start == null) continue;
      const width = rows.reduce((m, r) => Math.max(m, (r || []).length), 0);
      let dateRow = null;
      for (let i = 0; i < Math.min(start, 10) && dateRow == null; i += 1) {
        const vals = [];
        for (let c = noteCol + 1; c < width; c += 1) { const t = String(rows[i]?.[c] ?? '').trim(); if (t) vals.push(num(t)); }
        if (vals.length && vals.every(isSerial)) dateRow = i;
      }
      if (dateRow == null) continue;
      used.push(ws.name);
      const colSum = {};
      let lei = null; let kuan = null; let ke = null;
      for (let r = start; r < rows.length; r += 1) {
        const row = rows[r] || [];
        const [a, b, c, d] = [0, 1, 2, 3].map((k) => code(row[k]));
        if (a != null) lei = a;
        if (b != null) kuan = b;
        if (c != null && c !== 0) ke = c;
        if (lei == null || kuan == null || ke == null) continue;
        const leaf = d != null && d !== 0 ? `${lei}-${kuan}-${ke}-${d}` : (c != null && c !== 0 ? `${lei}-${kuan}-${ke}-0` : null);
        if (!leaf) continue;
        const name = String(row[4] ?? '').replace(/\s+/g, ' ').trim();
        for (let col = noteCol + 1; col < row.length; col += 1) {
          const v = num(row[col]);
          if (!v) continue;
          const dt = num(rows[dateRow]?.[col]);
          if (!isSerial(dt)) { warns.push(`${ws.name} ${colName(col)}${r + 1} 有金額 ${money(v)}，但這一欄上面沒有日期，沒有匯入`); continue; }
          if (!Number.isInteger(v)) warns.push(`${ws.name} ${colName(col)}${r + 1} 金額 ${v} 有小數，已四捨五入`);
          entries.push({ sheet: ws.name, code: leaf, name, date: toDate(dt), amount: Math.round(v), col: colName(col) });
          colSum[col] = (colSum[col] || 0) + Math.round(v);
        }
      }
      // 日期下一列通常是每一欄的合計，對不起來就提醒
      for (let col = noteCol + 1; col < width; col += 1) {
        const dt = num(rows[dateRow]?.[col]);
        const t = num(rows[dateRow + 1]?.[col]);
        if (!isSerial(dt) || t == null) continue;
        if (Math.abs(t - (colSum[col] || 0)) > 0.5) warns.push(`${ws.name} ${colName(col)} 欄（${fmtDay(toDate(dt))}）合計寫 ${money(t)}，逐筆加起來是 ${money(colSum[col] || 0)}，差 ${money((colSum[col] || 0) - t)}；系統用逐筆的金額`);
      }
    }
    return { period, entries, warns, used };
  }
  window.__parseLedgerBook = parseLedgerBook; // 給測試用

  async function budgetLedgerImport() {
    const period = S.settings?.budget_period || '';
    await RB.ensureBudget(true);
    const byCode = new Map((S.budget || []).map((b) => [b.category_code, b]));
    const now = await q(sb.from('rb_budget_ledger').select('amount').eq('period', period).eq('source', 'xlsx').limit(5000)).catch(() => []);
    let book = null;
    let rows = [];
    const ok = await modal({
      title: '更新對帳金額',
      body: `<p class="text-ink-2">選財務部的<strong class="text-ink">對帳 Excel（總預算書，附註右邊有每次報帳的日期和金額）</strong>。系統會把每個科目「哪天報了多少」算進已核銷，剩餘預算跟著更新。</p>
        <ul class="list-disc pl-5 text-ink-2 space-y-1">
          <li>只讀報帳金額，<strong class="text-ink">不會改預算金額</strong>（要改預算請用「上傳預算書」）。</li>
          <li>會整批取代上次匯入的對帳紀錄${now?.length ? `（目前 ${now.length} 筆，合計 ${money(sum(now))}）` : ''}，重複上傳不會重複算。</li>
          <li>系統裡已核銷的報帳，如果 Excel 也有同一天、同科目、同金額的一筆，不會算兩次。</li>
        </ul>
        <div><label class="label" for="bl-file">對帳 Excel</label>
          <input class="block w-full min-h-[44px] text-base file:mr-3 file:min-h-[44px] file:rounded-ctl file:border file:border-neutral-300 file:bg-white file:px-4 file:font-semibold" type="file" id="bl-file" accept=".xlsx"></div>
        <div id="bl-preview" aria-live="polite"></div>`,
      submitLabel: '更新',
      onOpen: () => {
        const show = (html) => { $('#bl-preview').innerHTML = html; };
        $('#bl-file').addEventListener('change', async (e) => {
          const file = e.target.files?.[0];
          clearErrors($('#modal-body'));
          book = null; rows = [];
          if (!file) { show(''); return; }
          show('<p class="text-ink-2" role="status">讀取中…</p>');
          try {
            if (!/\.xlsx$/i.test(file.name)) throw new Error('請選 .xlsx 檔');
            book = parseLedgerBook(await window.readXlsx(file));
            const missing = book.entries.filter((x) => !byCode.has(x.code));
            rows = book.entries.filter((x) => byCode.has(x.code));
            if (!book.entries.length) { show('<p class="notice-error">沒有讀到報帳金額。請確認是對帳用的總預算書：「附註」右邊每一欄上面有日期，格子裡是金額。</p>'); return; }
            const exp = rows.filter((x) => !byCode.get(x.code).is_income);
            const inc = rows.filter((x) => byCode.get(x.code).is_income);
            const dates = rows.map((x) => x.date).sort();
            const byDept = {};
            for (const x of rows) { const d = byCode.get(x.code).department; byDept[d] = (byDept[d] || 0) + x.amount; }
            const warns = [...book.warns, ...missing.map((x) => `${x.sheet} 的 ${x.code}（${x.name}）系統沒有這個科目，${money(x.amount)} 沒有匯入`)];
            show(`<div class="rounded-xl border border-line bg-canvas p-4 space-y-2">
                <p><strong>${rows.length}</strong> 筆：支出 ${exp.length} 筆（${money(sum(exp))}）、收入 ${inc.length} 筆（${money(sum(inc))}）</p>
                <p class="text-ink-2">報帳日 ${esc(fmtDay(dates[0]))}～${esc(fmtDay(dates[dates.length - 1]))}</p>
                <p class="text-ink-2">${Object.entries(byDept).sort((a, b) => b[1] - a[1]).map(([d, n]) => `${esc(d)} ${money(n)}`).join('・')}</p></div>
              ${book.period && book.period !== period ? `<p class="notice-error mt-2">這份檔案是 ${esc(book.period)} 的，系統目前用 ${esc(period)} 的預算，請確認檔案。</p>` : ''}
              ${warns.length ? `<div class="notice-warn mt-2"><p class="font-semibold">請核對（${warns.length}）</p><ul class="list-disc pl-5 mt-1 space-y-1">${warns.slice(0, 12).map((w) => `<li>${esc(w)}</li>`).join('')}</ul>${warns.length > 12 ? `<p>…還有 ${warns.length - 12} 項</p>` : ''}</div>` : ''}`);
          } catch (err) {
            show(`<p class="notice-error">${esc(errText(err))}</p>`);
          }
        });
      },
      onSubmit: async () => {
        if (!book || !rows.length) { setFieldError($('#bl-file'), '請先選對帳 Excel'); return false; }
        if (book.period && book.period !== period) { setFieldError($('#bl-file'), `檔案是 ${book.period} 的，和目前的預算期別 ${period} 不同`); return false; }
        const res = await rpc('rb_replace_ledger', { p_period: period, p_rows: rows.map((x) => ({ code: x.code, date: x.date, amount: x.amount, note: `對帳 Excel ${x.sheet} ${x.col} 欄` })) });
        return res || true;
      },
    });
    if (!ok) return;
    toast(`已更新 ${ok.rows ?? rows.length} 筆對帳紀錄，合計 ${money(ok.total ?? sum(rows))}`);
    await renderBudget();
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
  // 備用：直接貼表格（部門、代碼、名稱、金額、是否收入）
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

  /* 讀「國立政治大學學生會 總預算書」Excel：
     - 支出：每個部門一張工作表（01會長、08活動部…），收入：1R、2R、3R 開頭的工作表
     - 欄位：類、款、科、目、摘要…金額取「大會」欄（沒有就用「委員會」、再沒有用「預算金額」）
     - 有「目」的列就是一個科目，名稱寫成「科名稱｜目名稱」（收入只寫目名稱）；科底下沒有目的，科本身就是科目
     - 收入科目的「款」是 R（預算書原本就這樣編） */
  const DEPT_KEYS = [['副會長', '副會長'], ['會長', '會長'], ['研究生', '研學會'], ['研學', '研學會'], ['秘書', '秘書部'], ['財務', '財務部'],
    ['公共關係', '公關部'], ['公關', '公關部'], ['權益', '權益部'], ['活動', '活動部'], ['學術', '學術部'], ['社團', '社團部'], ['國際', '國際事務部'],
    ['會計', '會計單位'], ['選舉', '選委會'], ['選委', '選委會'], ['議會', '學生議會'], ['評議', '評委會'], ['評委', '評委會'], ['獎補助', '獎補助研究'], ['行政費', '行政費']];
  const deptOf = (t) => (DEPT_KEYS.find(([k]) => String(t || '').includes(k)) || [])[1] || null;
  const CN = { 〇: 0, 零: 0, 一: 1, 二: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  function cnNum(s) {
    const t = String(s || '').trim();
    if (/^\d+$/.test(t)) return Number(t);
    if (!t) return null;
    if (t.includes('十')) {
      const [a, b] = t.split('十');
      const n = (a ? CN[a] : 1) * 10 + (b ? CN[b] : 0);
      return Number.isFinite(n) ? n : null;
    }
    return CN[t] ?? null;
  }
  function parseBudgetBook(sheets) {
    const norm = (v) => String(v ?? '').replace(/[\s　]/g, '');
    const cellNum = (v) => {
      const t = String(v ?? '').trim();
      if (!t) return null;
      if (t.toUpperCase() === 'R') return 'R';
      const n = Number(t);
      return Number.isFinite(n) ? Math.trunc(n) : null;
    };
    const amt = (v) => { const n = Number(String(v ?? '').replace(/,/g, '')); return Number.isFinite(n) ? Math.round(n * 10) / 10 : 0; };
    let period = '';
    const items = [];
    const used = [];
    for (const ws of sheets) {
      const income = /^\dR/.test(ws.name);
      const sheetDept = deptOf(ws.name.replace(/^\d+R?/, ''));
      if (!income && !sheetDept) continue; // 封面、總表
      const rows = ws.rows;
      let colAssembly = null; let colCommittee = null; let colBudget = null; let nameCol = null; let start = null;
      for (let i = 0; i < Math.min(rows.length, 10); i += 1) {
        const raw = rows[i] || [];
        if (!period) {
          const m = raw.join('').match(/第(.{1,4}?)屆第(.{1,3}?)期/);
          if (m && cnNum(m[1]) && cnNum(m[2])) period = `${cnNum(m[1])}-${cnNum(m[2])}`;
        }
        raw.forEach((v, j) => {
          const c = norm(v);
          if (c === '大會') colAssembly = j;
          else if (c === '委員會') colCommittee = j;
          else if (c.startsWith('預算金額')) colBudget = j;
          if (c.startsWith('摘')) nameCol = j;
        });
        if (norm(raw[0]) === '類') start = i + 1;
      }
      const amountCol = colAssembly ?? colCommittee ?? colBudget;
      if (amountCol == null || start == null) continue;
      used.push(ws.name);
      const nc = nameCol ?? 4;
      let lei = null; let kuan = null; let ke = null; let keName = ''; let pending = null; let keHasChild = false;
      const flush = () => { if (pending && !keHasChild && pending.budget_amount > 0) items.push(pending); };
      for (let r = start; r < rows.length; r += 1) {
        const row = rows[r] || [];
        const [a, b, c, d] = [0, 1, 2, 3].map((k) => cellNum(row[k]));
        const title = String(row[nc] ?? '').replace(/\s+/g, ' ').trim();
        if (a != null) lei = a;
        if (b != null) kuan = b;
        if (c != null && c !== 0) {
          flush();
          ke = c; keName = title; keHasChild = false;
          const dept = income ? (deptOf(title) || sheetDept || '幹事會') : sheetDept;
          pending = { department: dept, category_code: `${lei}-${kuan}-${ke}-0`, name: title.slice(0, 60), budget_amount: amt(row[amountCol]), is_income: income };
          if (d == null || d === 0) continue;
        }
        if (d != null && d !== 0 && title && lei != null && kuan != null && ke != null) {
          keHasChild = true;
          const dept = income ? (pending ? pending.department : (sheetDept || '幹事會')) : sheetDept;
          const name = income || !keName || keName === title ? title : `${keName}｜${title}`;
          items.push({ department: dept, category_code: `${lei}-${kuan}-${ke}-${d}`, name: name.slice(0, 60), budget_amount: amt(row[amountCol]), is_income: income });
        }
      }
      flush();
    }
    const seen = new Set();
    const rows = [];
    let dropped = 0;
    for (const it of items) {
      if (seen.has(it.category_code) || !/^\d{1,2}-(\d{1,2}|R)-\d{1,2}-\d{1,2}$/.test(it.category_code) || /[<>]/.test(it.name) || !it.name) { dropped += 1; continue; }
      seen.add(it.category_code);
      rows.push(it);
    }
    return { period, rows, used, dropped };
  }
  window.__parseBudgetBook = parseBudgetBook; // 給測試用

  async function budgetPeriods() {
    const list = await q(sb.from('rb_budget_items').select('period').limit(10000)).catch(() => []);
    return [...new Set((list || []).map((x) => x.period))].sort().reverse();
  }

  function budgetSummaryHtml(rows) {
    const exp = rows.filter((r) => !r.is_income);
    const inc = rows.filter((r) => r.is_income);
    const byDept = {};
    for (const r of rows) byDept[r.department] = (byDept[r.department] || 0) + 1;
    return `<div class="rounded-xl border border-line bg-canvas p-4 space-y-2">
      <p><strong>${rows.length}</strong> 個科目：支出 ${exp.length} 個（${money(sum(exp, (x) => x.budget_amount))}）、收入 ${inc.length} 個（${money(sum(inc, (x) => x.budget_amount))}）</p>
      <p class="text-ink-2">${Object.entries(byDept).map(([d, n]) => `${esc(d)} ${n}`).join('・')}</p></div>`;
  }

  async function budgetImport() {
    let result = { rows: [], errors: [] };
    let period = '';
    let fromBook = false;
    const current = S.settings?.budget_period || '';
    const ok = await modal({
      title: '上傳預算書',
      body: `<p class="text-ink-2">選學生會的<strong class="text-ink">總預算書 Excel（.xlsx）</strong>，系統會自動讀出每個部門的支出和收入科目。代碼相同的科目會更新，不會重複。</p>
        <div><label class="label" for="bi-file">預算書檔案</label>
          <input class="block w-full min-h-[44px] text-base file:mr-3 file:min-h-[44px] file:rounded-ctl file:border file:border-neutral-300 file:bg-white file:px-4 file:font-semibold" type="file" id="bi-file" accept=".xlsx,.csv,.tsv,.txt"></div>
        <div id="bi-preview" aria-live="polite"></div>
        <div class="max-w-xs"><label class="label" for="bi-period">預算期別</label><input class="input" id="bi-period" value="${esc(current)}" maxlength="20" autocomplete="off" aria-describedby="bi-period-hint">
          <p class="hint" id="bi-period-hint">會從預算書自動帶入，例如第二十七屆第一期間 → 27-1。</p></div>
        <label class="flex items-start gap-3 min-h-[44px] cursor-pointer"><input id="bi-switch" type="checkbox" class="mt-1 w-5 h-5 accent-brand" checked>
          <span>匯入後馬上改用這一期的科目<span class="block text-ink-2">成員登記時會看到新科目；不勾的話可以之後到「設定」切換</span></span></label>
        <label class="flex items-start gap-3 min-h-[44px] cursor-pointer"><input id="bi-off" type="checkbox" class="mt-1 w-5 h-5 accent-brand" checked>
          <span>這一期裡、新檔案沒有的舊科目改成停用<span class="block text-ink-2">已經用過的科目，報帳紀錄不受影響</span></span></label>
        <details class="rounded-xl border border-line px-4 py-3"><summary class="cursor-pointer font-semibold min-h-[44px] inline-flex items-center">沒有 Excel？改用貼上</summary>
          <p class="hint">從 Excel 複製這五欄貼上：部門、類款代碼、科目名稱、預算金額、是否為收入（是／否）。</p>
          <label class="label mt-2" for="bi-text">內容</label><textarea class="input min-h-[140px] font-mono text-base" id="bi-text" autocomplete="off" spellcheck="false"></textarea></details>`,
      submitLabel: '匯入',
      onOpen: () => {
        const show = (html) => { $('#bi-preview').innerHTML = html; };
        $('#bi-text').addEventListener('input', () => {
          fromBook = false;
          result = parseBudgetText($('#bi-text').value);
          show(result.rows.length || result.errors.length ? `${budgetSummaryHtml(result.rows)}${result.errors.length ? `<p class="notice-warn mt-2">${result.errors.length} 列有問題：${esc(result.errors.slice(0, 3).join('；'))}</p>` : ''}` : '');
        });
        $('#bi-file').addEventListener('change', async (e) => {
          const file = e.target.files?.[0];
          clearErrors($('#modal-body'));
          if (!file) return;
          show('<p class="text-ink-2" role="status">讀取中…</p>');
          try {
            if (/\.xlsx$/i.test(file.name)) {
              const sheets = await window.readXlsx(file);
              const book = parseBudgetBook(sheets);
              fromBook = true;
              result = { rows: book.rows, errors: book.rows.length ? [] : ['沒有讀到科目，請確認是總預算書'] };
              if (book.period) $('#bi-period').value = book.period;
              show(book.rows.length ? `${budgetSummaryHtml(book.rows)}<p class="hint">讀取的工作表：${esc(book.used.join('、'))}</p>`
                : '<p class="notice-error">沒有讀到任何科目。請確認檔案是「總預算書」，每個部門一張工作表，欄位有「類、款、科、目、摘要」。</p>');
            } else {
              if (file.size > 2 * 1024 * 1024) throw new Error('檔案太大（上限 2MB）');
              $('#bi-text').value = await file.text();
              $('#bi-text').closest('details').open = true;
              $('#bi-text').dispatchEvent(new Event('input'));
            }
          } catch (err) {
            show(`<p class="notice-error">${esc(errText(err))}</p>`);
          }
        });
      },
      onSubmit: async () => {
        period = clean($('#bi-period').value);
        if (!period || period.length > 20 || /[<>]/.test(period)) { setFieldError($('#bi-period'), '請填預算期別，例如 27-2'); return false; }
        if (!result.rows.length) { setFieldError($('#bi-file'), '請先選預算書檔案（或在下面貼上表格）'); return false; }
        if (!fromBook && result.errors.length) { formAlert($('#modal-body'), `有 ${result.errors.length} 列要修正：${result.errors.slice(0, 5).join('；')}`); return false; }
        const rows = result.rows.map((r, i) => ({ ...r, period, sort: i, active: true }));
        await q(sb.from('rb_budget_items').upsert(rows, { onConflict: 'period,category_code' }));
        if ($('#bi-off').checked) {
          const codes = rows.map((r) => `"${r.category_code}"`).join(',');
          await q(sb.from('rb_budget_items').update({ active: false }).eq('period', period).not('category_code', 'in', `(${codes})`));
        }
        if ($('#bi-switch').checked && isAdmin() && period !== current) {
          const upd = await q(sb.from('rb_settings').update({ budget_period: period }).eq('id', 1).select('id'));
          if (!upd?.length) throw new Error('科目已匯入，但沒有權限切換預算期別，請管理員到「設定」切換');
          await RB.loadPublic();
        }
        return true;
      },
    });
    if (!ok) return;
    const switched = S.settings?.budget_period === period;
    toast(switched ? `已匯入 ${result.rows.length} 個科目，現在使用 ${period} 的預算` : `已匯入 ${result.rows.length} 個科目到 ${period}；到「設定」切換預算期別後才會生效`, switched ? 'ok' : 'warn');
    await renderBudget();
  }

  /* ---------------- 設定 ---------------- */

  const CARRY_KEYS = [['common', '每一筆都要帶'], ['reimburse', '事後報帳'], ['advance', '預先支用'], ['transfer', '匯款申請'], ['income', '報收入'], ['meal', '科目有「餐」字時']];

  /* ---------------- DC 報帳提醒 ---------------- */
  async function drawDiscordStatus() {
    const box = $('#discord-status');
    if (!box) return;
    await loadUsers();
    const active = A.users.filter((u) => u.status === 'active');
    const filled = active.filter((u) => u.discord_id).length;
    box.innerHTML = `已填 DC 編號：<strong>${filled}</strong> / ${active.length} 人<span class="text-ink-2">（沒填的人提醒裡只會寫名字，不會 @；可以到「人員」頁補）</span>`;
  }
  async function discordPreview(el) {
    await withBusy(el, async () => {
      const box = $('#discord-result');
      try {
        const r = await api({ action: 'admin-discord-preview' });
        const head = r.ready ? '<p class="text-[15px]">Webhook：<strong>已設定</strong></p>'
          : '<p class="notice-warn">Webhook 還沒設定，提醒不會發出去。</p>';
        if (!r.day) { box.innerHTML = `${head}<p class="text-ink-2 mt-2">目前沒有之後的報帳日有人登記，等有人登記後就能預覽。</p>`; return; }
        box.innerHTML = `${head}
          <p class="mt-2 text-[15px] text-ink-2">下一次會在 ${fmtDay(RB.addDays(r.day, -1))} 20:00 發出（${fmtDay(r.day)} 報帳）・會 @ ${r.mentioned} 人${r.unmatched.length ? `・沒有 DC 編號：${esc(r.unmatched.join('、'))}` : ''}</p>
          <pre class="mt-2 whitespace-pre-wrap break-words font-sans text-[15px] bg-canvas border border-line rounded-ctl p-3">${esc(r.text)}</pre>`;
      } catch (e) { box.innerHTML = `<p class="notice-error">${esc(errText(e))}</p>`; }
    });
  }
  async function discordMatch(el) {
    await withBusy(el, async () => {
      const box = $('#discord-result');
      try {
        const r = await api({ action: 'admin-discord-match' });
        box.innerHTML = `<div class="notice-ok">讀了 ${r.members} 位 DC 成員，帶入 ${r.matched.length} 人的編號。</div>
          ${r.ambiguous.length ? `<p class="mt-2 text-[15px]"><strong>有好幾個人同名、沒有自動帶入：</strong>${esc(r.ambiguous.join('、'))}</p>` : ''}
          ${r.missing.length ? `<p class="mt-2 text-[15px]"><strong>DC 上找不到暱稱是本名的人：</strong>${esc(r.missing.join('、'))}<span class="text-ink-2">（可以請他把 DC 暱稱改成本名再帶一次，或到「人員」頁手動填）</span></p>` : ''}`;
        A.users = null;
        drawDiscordStatus();
      } catch (e) { box.innerHTML = `<p class="notice-error">${esc(errText(e))}</p>`; }
    });
  }

  async function renderSettings() {
    const [s, paused, extra] = await Promise.all([
      q(sb.from('rb_settings').select('*').eq('id', 1).single()),
      q(sb.from('rb_paused_dates').select('day, reason').order('day')),
      q(sb.from('rb_extra_dates').select('day, start_time, end_time, cutoff_date, open_to, reason').order('day')),
    ]);
    S.settings = s;
    S.paused = new Map((paused || []).map((p) => [p.day, p.reason]));
    S.extra = new Map((extra || []).map((x) => [x.day, x]));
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
    $('#set-discord-on').checked = Boolean(s.discord_enabled);
    drawDiscordStatus();
    $('#set-reminder').checked = Boolean(s.reminder_enabled);
    $('#set-notify-done').checked = Boolean(s.notify_done);
    const periods = await budgetPeriods();
    if (s.budget_period && !periods.includes(s.budget_period)) periods.unshift(s.budget_period);
    $('#set-budget-period').innerHTML = periods.map((p) => `<option value="${esc(p)}" ${p === s.budget_period ? 'selected' : ''}>${esc(p)}</option>`).join('')
      || `<option value="">還沒有匯入預算書</option>`;
    set('set-privacy', s.privacy_notice);
    const c = s.carry_list || {};
    $('#carry-fields').innerHTML = CARRY_KEYS.map(([k, label]) => `<div><label class="label" for="carry-${k}">${label}</label>
      <textarea class="input min-h-[120px]" id="carry-${k}" autocomplete="off">${esc((c[k] || []).join('\n'))}</textarea></div>`).join('');
    $('#settings-status').textContent = '修改後記得儲存';
    clearErrors($('#form-settings'));
    drawPaused();
    drawExtra();
    $('#extra-day').min = s.start_date;
    $('#extra-day').max = s.end_date;
  }

  // ---------- 加開報帳日 ----------
  const OPEN_LABEL = { all: '所有人都能登記', special: '只有可登記例會授權日的人' };
  function drawExtra() {
    const today = taipeiToday();
    const list = [...S.extra.values()].sort((a, b) => a.day.localeCompare(b.day));
    $('#extra-list').innerHTML = list.length ? list.map((x) => {
      const past = x.day < today;
      const closed = !past && today > x.cutoff_date;
      return `<li class="flex flex-wrap items-center justify-between gap-3 py-2">
        <span class="${past ? 'text-ink-2' : ''}"><strong class="${past ? 'font-normal' : ''}">${fmtDay(x.day, true)} ${hhmm(x.start_time)}–${hhmm(x.end_time)}</strong>${
          x.reason ? `・${esc(x.reason)}` : ''}<br><span class="text-[15px] text-ink-2">${OPEN_LABEL[x.open_to] || ''}・${fmtDay(x.cutoff_date)} 23:59 截止登記${
          past ? '（已過）' : closed ? '（已截止登記）' : ''}${S.paused.has(x.day) ? '・這天也在暫停名單，目前還是暫停' : ''}</span></span>
        <button type="button" class="btn-ghost btn-sm" data-action="extra-remove" data-day="${x.day}" aria-label="移除 ${fmtDay(x.day)} 的加開報帳">移除</button></li>`;
    }).join('') : '<li class="py-3 text-ink-2">目前沒有加開的報帳日。</li>';
  }

  // 選了報帳日：帶入一般報帳的時段，截止日預設前一個週日（已經過了就改前一天，再不行就今天）
  function onExtraDay() {
    const d = $('#extra-day').value;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
    const s = S.settings;
    if (!$('#extra-start').value) $('#extra-start').value = hhmm(s.regular_start);
    if (!$('#extra-end').value) $('#extra-end').value = hhmm(s.regular_end);
    const today = taipeiToday();
    let c = RB.cutoffOf(d);
    if (c < today) c = RB.addDays(d, -1);
    if (c < today) c = d;
    $('#extra-cutoff').value = c;
    $('#extra-cutoff').max = d;
  }

  async function onExtraSubmit(e) {
    e.preventDefault();
    const form = e.currentTarget;
    clearErrors(form);
    const s = S.settings;
    const today = taipeiToday();
    const day = $('#extra-day').value;
    const start = $('#extra-start').value;
    const end = $('#extra-end').value;
    const cutoff = $('#extra-cutoff').value;
    const openTo = $('#extra-open').value === 'special' ? 'special' : 'all';
    const reason = clean($('#extra-reason').value);
    const errs = [];
    if (!day) errs.push([$('#extra-day'), '請選擇報帳日']);
    else if (day < s.start_date || day > s.end_date) errs.push([$('#extra-day'), `要在本學期（${fmtDay(s.start_date)}～${fmtDay(s.end_date)}）之內`]);
    else if (day < today) errs.push([$('#extra-day'), '不能選已經過去的日子']);
    else if (S.extra.has(day)) errs.push([$('#extra-day'), '這一天已經加開過了；要改時段請先移除再新增']);
    if (!start) errs.push([$('#extra-start'), '請填開始時間']);
    if (!end) errs.push([$('#extra-end'), '請填結束時間']);
    else if (start && end <= start) errs.push([$('#extra-end'), '結束時間要晚於開始時間']);
    if (!cutoff) errs.push([$('#extra-cutoff'), '請選登記截止日']);
    else if (day && cutoff > day) errs.push([$('#extra-cutoff'), '截止日不能晚於報帳日']);
    else if (cutoff < today) errs.push([$('#extra-cutoff'), '截止日已經過了，成員會選不到這一天']);
    if (reason.length > 40 || /[<>]/.test(reason)) errs.push([$('#extra-reason'), '說明最多 40 字，不能包含 < 或 >']);
    if (!showErrors(errs)) return;
    await withBusy(form.querySelector('[type=submit]'), async () => {
      try {
        await q(sb.from('rb_extra_dates').insert({ day, start_time: start, end_time: end, cutoff_date: cutoff, open_to: openTo, reason }).select('day'));
      } catch (err) {
        setFieldError($('#extra-day'), /重複|duplicate/.test(errText(err)) ? '這一天已經加開過了' : errText(err));
        return;
      }
      S.extra.set(day, { day, start_time: start, end_time: end, cutoff_date: cutoff, open_to: openTo, reason });
      toast(`已加開 ${fmtDay(day)} ${start}–${end}，${fmtDay(cutoff)} 23:59 截止登記${S.paused.has(day) ? '；這天也在暫停名單，要開放請移除暫停' : ''}`,
        S.paused.has(day) ? 'warn' : 'ok');
      form.reset();
      drawExtra();
      RB.loadPublic();
    });
  }

  async function extraRemove(el) {
    const day = el.dataset.day;
    await loadRecords(true).catch(() => {});
    const n = (A.records || []).filter((r) => r.reimbursement_date === day && ['submitted', 'approved', 'returned'].includes(r.status)).length;
    if (n) {
      const ok = await modal({
        title: `移除 ${fmtDay(day)} 的加開報帳？`,
        body: `<p>那天已經有 ${n} 筆登記。移除後登記會保留，但成員不能再選這一天，也不能自己修改；請另外通知申請人，或在後台幫他們更正日期。</p>`,
        submitLabel: '移除', submitKind: 'danger',
      });
      if (!ok) return;
    }
    await withBusy(el, async () => {
      try {
        await q(sb.from('rb_extra_dates').delete().eq('day', day));
        S.extra.delete(day);
        drawExtra();
        toast(`已移除 ${fmtDay(day)} 的加開報帳`);
        $('#extra-day').focus();
        RB.loadPublic();
      } catch (err) { toast(errText(err), 'error'); }
    });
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
    if (!period || period.length > 20 || /[<>]/.test(period)) errs.push([$('#set-budget-period'), '請先到「預算」上傳預算書，再選預算期別']);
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
      discord_enabled: $('#set-discord-on').checked,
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
    staff_created: '代為登記通知', record_corrected: '更正通知',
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
    $('#mail-sub').textContent = `過去 24 小時還能寄 ${A.mailLeft ?? '—'} 封（上限 ${cap ?? '—'} 封）`;
    const stale = A.emails.filter((m) => ['approved', 'pending_approval'].includes(m.status) && Date.now() - new Date(m.created_at).getTime() > 15 * 60 * 1000).length;
    const tabs = MAIL_TABS.map((t) => ({ ...t, value: `${A.emails.filter(t.match).length} 封` }));
    $('#mail-tabs').innerHTML = segHtml('mail-tab', tabs, A.mailTab, 'mail-list');
    const list = $('#mail-list');
    list.setAttribute('role', 'tabpanel');
    list.setAttribute('aria-labelledby', `mail-tab-${A.mailTab}`);
    const rows = A.emails.filter(MAIL_TABS.find((t) => t.key === A.mailTab).match);
    const warn = stale ? `<div class="notice-warn mb-3">有 ${stale} 封信排隊超過 15 分鐘還沒寄出，可能是今天的寄信額度用完了，或寄信設定失效。</div>` : '';
    if (!rows.length) { list.innerHTML = warn + emptyHtml('這裡沒有信件。'); return; }
    list.innerHTML = `${warn}<div class="dt-wrap"><table class="dt">
      <caption class="sr-only">寄信紀錄</caption>
      <thead><tr><th scope="col">時間</th><th scope="col">類型</th><th scope="col">收件人</th><th scope="col">主旨與內容</th><th scope="col">狀態</th></tr></thead>
      <tbody>${rows.map((m) => {
        const [label] = MAIL_STATUS[m.status] || [m.status];
        const cls = { sent: 'st-done', failed: 'st-returned', blocked: 'st-returned', cancelled: 'st-cancelled' }[m.status] || 'st-submitted';
        return `<tr><td class="whitespace-nowrap tabular-nums">${fmtTime(m.created_at)}</td><td class="whitespace-nowrap">${esc(MAIL_TYPE[m.template_key] || m.template_key)}</td>
          <td class="break-all">${esc(m.to_email)}</td>
          <td class="min-w-[16rem]"><details><summary class="cursor-pointer min-h-[44px] inline-flex items-center">${esc(m.subject)}</summary>
            <pre class="mt-1 whitespace-pre-wrap break-words font-sans text-[14px] bg-canvas border border-line rounded-lg p-2">${esc(m.body)}</pre></details>
            ${m.error ? `<p class="text-[14px] text-red-800 break-words">${esc(m.error)}</p>` : ''}</td>
          <td><span class="st ${cls}">${esc(label)}</span></td></tr>`;
      }).join('')}</tbody></table></div>`;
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
    record_void: '作廢', record_onsite: '代為登記', record_staff_edit: '後台更正', user_approve: '核准帳號', user_disable: '停用帳號', user_enable: '重新啟用帳號',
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
          <td class="min-w-[16rem]">${esc(logSummary(l))}${l.detail ? `<details><summary class="cursor-pointer text-ink-2 min-h-[44px] inline-flex items-center">完整內容</summary>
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
    $('#rec-kind').addEventListener('change', (e) => { A.filters.kind = e.target.value; A.recLimit = 200; drawRecords(); });
    $('#rec-list').addEventListener('change', (e) => {
      const t = e.target;
      if (t.id === 'rec-all') {
        A.selected = t.checked ? new Set(A.visible) : new Set();
        $$('input[data-sel]', $('#rec-list')).forEach((x) => { x.checked = t.checked; });
        drawBulk();
      } else if (t.dataset.sel) {
        if (t.checked) A.selected.add(t.dataset.sel); else A.selected.delete(t.dataset.sel);
        const all = $('#rec-all');
        if (all) all.checked = A.selected.size === A.visible.length;
        drawBulk();
      }
    });
    for (const id of ['rec-list', 'day-list']) {
      $(`#${id}`).addEventListener('keydown', (e) => {
        if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return;
        const btn = e.target.closest('[data-action="open-record"]');
        if (!btn) return;
        const all = $$('[data-action="open-record"]', $(`#${id}`)).filter((x) => x.offsetParent !== null);
        const nxt = all[all.indexOf(btn) + (e.key === 'ArrowDown' ? 1 : -1)];
        if (!nxt) return;
        e.preventDefault();
        nxt.focus();
        if (panelMode()) showDetail(nxt.dataset.id);
      });
    }
    bindTabs($('#rec-tabs'), (key) => { A.recTab = key; A.recLimit = 200; drawRecords(); });
    for (const id of ['rec-list', 'day-list']) {
      $(`#${id}`).addEventListener('click', (e) => {
        if (e.target.closest('button, a, input, label, select')) return;
        // 點到勾選框旁邊的空白也算勾選，不要打開明細
        const chk = e.target.closest('td.chk, th.chk');
        if (chk) { chk.querySelector('input')?.click(); return; }
        const tr = e.target.closest('tr.row[data-id]');
        if (tr) showDetail(tr.dataset.id);
      });
    }
    window.addEventListener('resize', debounce(() => {
      if (!['records', 'day'].includes(A.current)) return;
      if (!panelMode()) closeDetail();
    }, 200));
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
    bindTabs($('#budget-views'), (key) => { A.budget.view = key; drawBudget(); });
    bindTabs($('#dept-views'), (key) => { A.deptView = key; drawDeptBudget('dept', S.profile?.department || '', { readOnly: true }); });
    $('#budget-search').addEventListener('input', debounce((e) => { A.budget.search = e.target.value; drawBudget(); }, 200));
    $('#budget-filter').addEventListener('change', (e) => { A.budget.mode = e.target.value; drawBudget(); });
    bindTabs($('#mail-tabs'), (key) => { A.mailTab = key; drawMail(); });
    $('#form-settings').addEventListener('submit', onSettingsSubmit);
    $('#form-settings').addEventListener('input', () => { $('#settings-status').textContent = '有還沒儲存的修改'; });
    $('#form-paused').addEventListener('submit', onPausedSubmit);
    $('#form-extra').addEventListener('submit', onExtraSubmit);
    $('#extra-day').addEventListener('change', onExtraDay);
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
    'rec-clear': () => {
      A.filters = { search: '', date: '', dept: '', kind: '' };
      $('#rec-search').value = ''; $('#rec-date').value = ''; $('#rec-dept').value = ''; $('#rec-kind').value = '';
      drawRecords();
      $('#rec-search').focus();
    },
    'goto-day': (el) => { A.dayDate = el.dataset.day; RB.go('#/admin/day'); },
    'close-panel': () => { const id = A.lastOpen; closeDetail(); focusOpen(id); },
    'detail-step': (el) => stepDetail(Number(el.dataset.step)),
    'bulk-clear': () => { A.selected.clear(); drawRecords(); },
    'bulk-run': (el) => bulkRun(el),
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
    'print-day-forms': () => dayPrintAll(),
    'rec-print': (el) => recPrint(el),
    'bulk-print': () => bulkPrint(),
    'discord-preview': (el) => discordPreview(el),
    'discord-match': (el) => discordMatch(el),
    'print-forms-group': (el) => { const ids = el.dataset.ids.split(','); return window.RBForms.arrange(A.records.filter((r) => ids.includes(r.id))); },
    'open-onsite': () => openOnsite(),
    'rec-edit': (el) => recEdit(el),
    'user-approve': (el) => userStatus(el, 'approve'),
    'user-reject': (el) => userReject(el),
    'user-disable': (el) => userDisable(el),
    'user-enable': (el) => userStatus(el, 'enable'),
    'user-password': (el) => userPassword(el),
    'open-term-reset': () => termReset(),
    'budget-import': () => budgetImport(),
    'budget-ledger': () => budgetLedgerImport(),
    'budget-history': (el) => budgetHistory(el),
    'budget-dept': (el) => {
      A.budget.dept = el.dataset.dept || '';
      drawBudget();
      $(`#budget-tabs [data-dept="${CSS.escape(A.budget.dept)}"]`)?.focus();
    },
    'ledger-add': () => ledgerAdd(),
    'ledger-del': (el) => ledgerDel(el),
    'budget-add': () => budgetAdd(),
    'budget-edit': (el) => budgetEdit(el),
    'paused-remove': (el) => pausedRemove(el),
    'extra-remove': (el) => extraRemove(el),
    'retry-failed': (el) => retryFailed(el),
    'send-test': () => sendTest(),
  };

  function reset() {
    Object.assign(A, {
      records: null, users: null, emails: null, mailLeft: null, badges: {}, lastOpen: '', recTab: null, recLimit: 200,
      visible: [], selected: new Set(), filters: { search: '', date: '', dept: '', kind: '' }, dayDate: '', daySearch: '', userTab: 'pending', userSearch: '', mailTab: 'all',
      budget: { dept: '', search: '', mode: 'all', view: 'items' }, act: {}, deptView: 'items',
    });
  }

  window.RBAdmin = { render, reset, actions, renderDept };
})();
