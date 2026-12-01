/* 依登記內容產生學生會紙本單據（報帳單、收入憑證、轉帳申請書），用瀏覽器列印或另存 PDF。
   版面照會辦櫃子裡的空白單；簽名欄、單據編號、「以下請款人請勿填寫」都留白給人手寫。 */
(function () {
  const { esc, hhmm, fmtDay } = window.RB;
  const DIG = '零壹貳參肆伍陸柒捌玖';

  // 0～9999 的國字大寫（例如 12 → 壹拾貳）
  function cnSmall(n) {
    if (!n) return '零';
    const units = ['', '拾', '佰', '仟'];
    const ds = String(n).split('').map(Number);
    let out = '';
    let zero = false;
    ds.forEach((d, i) => {
      const u = units[ds.length - 1 - i];
      if (d === 0) { zero = true; return; }
      if (zero && out) out += '零';
      zero = false;
      out += DIG[d] + u;
    });
    return out;
  }
  // 填到「新台幣 _萬 _仟 _佰 _拾 _元整」的各格；前面沒有的位數也寫「零」，避免被加字
  function cnSlots(amount) {
    const n = Math.round(Number(amount) || 0);
    return { wan: cnSmall(Math.floor(n / 10000)), qian: DIG[Math.floor(n / 1000) % 10], bai: DIG[Math.floor(n / 100) % 10], shi: DIG[Math.floor(n / 10) % 10], yuan: DIG[n % 10] };
  }
  const num = (n) => Math.round(Number(n) || 0).toLocaleString('zh-TW');
  const roc = (d) => { const [y, m, day] = d.split('-').map(Number); return { y: y - 1911, m, d: day }; };
  const sum = (list) => list.reduce((t, r) => t + (Number(r.amount) || 0), 0);
  const upperLine = (total) => {
    const s = cnSlots(total);
    return `新台幣 <b>${s.wan}</b> 萬 <b>${s.qian}</b> 仟 <b>${s.bai}</b> 佰 <b>${s.shi}</b> 拾 <b>${s.yuan}</b> 元整`;
  };
  const dateLine = (d) => { const r = roc(d); return `中華民國 <b>${r.y}</b> 年 <b>${r.m}</b> 月 <b>${r.d}</b> 日`; };
  const foot = (rows) => `<p class="pf-sys">系統登記單號：${rows.map((r) => esc(r.id)).join('、')}・${fmtDay(rows[0].reimbursement_date)} ${hhmm(rows[0].arrival_time)} 報帳</p>`;
  const chunk = (list, n) => { const out = []; for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n)); return out; };
  const codeCells = (code) => {
    const p = String(code || '').split('-');
    return [0, 1, 2, 3].map((i) => `<td class="c">${esc(p[i] || '')}</td>`).join('');
  };

  function claimSheet(rows) {
    const r0 = rows[0];
    const lines = [...rows, ...Array(5 - rows.length).fill(null)];
    const box = (k) => (r0.kind === k ? '☑' : '☐');
    return `<section class="pf">
      <p class="pf-no">單據編號：</p>
      <h1 class="pf-title">國立政治大學學生會報帳單</h1>
      <table class="pf-t">
        <colgroup><col style="width:58%"><col></colgroup>
        <tr><td>請款人：<b>${esc(r0.payee)}</b></td><td>主辦單位：<b>${esc(r0.department)}</b></td></tr>
        <tr><td colspan="2">請款日期：${dateLine(r0.reimbursement_date)}</td></tr>
      </table>
      <table class="pf-t pf-items">
        <colgroup><col style="width:5.5%"><col style="width:5.5%"><col style="width:5.5%"><col style="width:5.5%"><col><col style="width:22%"></colgroup>
        <tr class="h"><th>類</th><th>款</th><th>科</th><th>目</th><th>科目名稱</th><th>金額</th></tr>
        ${lines.map((r) => (r
          ? `<tr class="row">${codeCells(r.category_code)}<td>${esc(r.account_name)}</td><td class="amt">$ <b>${num(r.amount)}</b></td></tr>`
          : '<tr class="row"><td></td><td></td><td></td><td></td><td></td><td class="amt">$</td></tr>')).join('')}
        <tr class="tot"><td colspan="4">總計</td><td class="up">${upperLine(sum(rows))}（大寫）</td><td class="amt">$ <b>${num(sum(rows))}</b></td></tr>
        <tr><td colspan="6">${box('reimburse')}事後報帳（附憑證）</td></tr>
        <tr><td colspan="6">${box('advance')}預先支用（附請款單，並於二週內繳回憑證）</td></tr>
        <tr><td colspan="6">${box('transfer')}轉帳申請（附轉帳申請書，補上匯款證明、憑證）</td></tr>
      </table>
      <table class="pf-t pf-sign">
        <tr><td>主辦單位主管簽名：</td><td>會計長簽名：</td><td>財務部部長簽名：</td><td>請款人領款後簽名：</td></tr>
      </table>
      <p class="pf-mid">以下請款人請勿填寫</p>
      <table class="pf-t pf-office">
        <colgroup><col style="width:24%"><col style="width:26%"><col style="width:22%"><col></colgroup>
        <tr class="h"><th colspan="2">財務部</th><th colspan="2">會計單位</th></tr>
        <tr><td>支付金額</td><td>$</td><td rowspan="3">核定金額</td><td rowspan="3">$</td></tr>
        <tr><td>收據金額</td><td>$</td></tr>
        <tr><td>收回差額</td><td>$</td></tr>
        <tr class="s"><td colspan="2">財務部部長簽名：</td><td colspan="2">會計長簽名：</td></tr>
        <tr class="s"><td colspan="4">會長簽名：</td></tr>
      </table>
      <p class="pf-back">憑證請黏貼於背後</p>
      ${foot(rows)}
    </section>`;
  }

  function incomeSheet(rows) {
    const r0 = rows[0];
    const lines = [...rows, ...Array(5 - rows.length).fill(null)];
    const budgetName = (r) => {
      const b = window.RB.budgetById(r.budget_item_id);
      return `${esc(r.category_code)} ${esc(b ? b.name : r.account_name)}`;
    };
    const memo = (r) => {
      const b = window.RB.budgetById(r.budget_item_id);
      const name = b && b.name === r.account_name ? '' : esc(r.account_name);
      return `${name}${name ? '・' : ''}${r.income_channel === 'transfer' ? '匯款' : '現金'}`;
    };
    return `<section class="pf">
      <p class="pf-no">單據編號：</p>
      <h1 class="pf-title">國立政治大學學生會收入憑證</h1>
      <table class="pf-t">
        <colgroup><col style="width:58%"><col></colgroup>
        <tr><td>經手人：<b>${esc(r0.payee)}</b></td><td>主辦單位：<b>${esc(r0.department)}</b></td></tr>
        <tr><td colspan="2">現金入庫日期：${dateLine(r0.reimbursement_date)}</td></tr>
      </table>
      <table class="pf-t pf-items">
        <colgroup><col style="width:28%"><col><col style="width:22%"></colgroup>
        <tr class="h"><th>科目名稱</th><th>摘要</th><th>金額</th></tr>
        ${lines.map((r) => (r
          ? `<tr class="row"><td>${budgetName(r)}</td><td>${memo(r)}</td><td class="amt">$ <b>${num(r.amount)}</b></td></tr>`
          : '<tr class="row"><td></td><td></td><td class="amt">$</td></tr>')).join('')}
        <tr class="tot"><td>總計（大寫）</td><td class="up">${upperLine(sum(rows))}</td><td class="amt">$ <b>${num(sum(rows))}</b></td></tr>
      </table>
      <table class="pf-t pf-sign2">
        <tr><td>經手人簽名：</td><td>主辦單位主管簽名：</td></tr>
        <tr><td>財務部部長簽名：</td><td>會計長簽名：</td></tr>
        <tr><td colspan="2">會長簽名：</td></tr>
      </table>
      ${foot(rows)}
    </section>`;
  }

  // 匯款資料（銀行、帳號、戶名）系統不收，留白手寫
  function transferSheet(r) {
    return `<section class="pf">
      <p class="pf-no">單據編號：</p>
      <h1 class="pf-title">國立政治大學學生會轉帳申請書</h1>
      <table class="pf-t pf-tr">
        <tr><td colspan="2">日期：${dateLine(r.reimbursement_date)}</td></tr>
        <tr><td colspan="2">受款銀行：<span class="gap"></span>銀行<span class="gap"></span>分行</td></tr>
        <tr><td colspan="2">收款人帳號：</td></tr>
        <tr><td colspan="2">收款人戶名：</td></tr>
        <tr><td colspan="2">匯款金額（大寫）：${upperLine(r.amount)}</td></tr>
        <tr><td colspan="2">匯款金額（阿拉伯數字）：$ <b>${num(r.amount)}</b></td></tr>
        <tr><td colspan="2">申請人簽名：</td></tr>
        <tr><td>會計長簽名：</td><td>財務部部長簽名：</td></tr>
      </table>
      <p class="pf-memo">用途：${esc(r.category_code)} ${esc(r.account_name)}・${esc(r.department)}</p>
      ${foot([r])}
    </section>`;
  }

  // 同一天、同一個領錢人、同部門、同類型的合成一張（一張最多 5 列）
  function build(records) {
    const rows = records.filter((r) => ['submitted', 'approved', 'done'].includes(r.status))
      .sort((a, b) => (a.reimbursement_date + a.arrival_time).localeCompare(b.reimbursement_date + b.arrival_time) || a.id.localeCompare(b.id));
    const groups = new Map();
    for (const r of rows) {
      const k = [r.reimbursement_date, r.payee, r.department, r.kind, r.kind === 'income' ? '' : ''].join('|');
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(r);
    }
    const pages = [];
    for (const list of groups.values()) {
      const sheet = list[0].kind === 'income' ? incomeSheet : claimSheet;
      for (const part of chunk(list, 5)) pages.push(sheet(part));
      if (list[0].kind === 'transfer') list.forEach((r) => pages.push(transferSheet(r)));
    }
    return { html: pages.join(''), count: pages.length };
  }

  function print(records) {
    const { html, count } = build(records);
    if (!count) { window.RB.toast('沒有可以列印的單（已取消、退件的不會印）', 'warn'); return 0; }
    const area = document.getElementById('print-area');
    area.innerHTML = html;
    area.classList.add('pf-mode');
    const done = () => { area.classList.remove('pf-mode'); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    window.print();
    return count;
  }

  window.RBForms = { build, print, cnSlots, cnSmall };
})();
