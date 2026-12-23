/* 依登記內容產生學生會紙本單據：報帳單、收入憑證、轉帳申請書。
   這是正式文件：線條位置照會辦空白單的掃描檔量出來（單位 mm），只用黑色，字體用標楷體；
   沒有標楷體的電腦、手機改用同字形的全字庫正楷體（assets/fonts/twkai）。單據編號、簽名欄、「以下請款人請勿填寫」都留白。 */
(function () {
  const { esc } = window.RB;
  const KAI_LOCAL = ['DFKai-SB', '標楷體', 'BiauKai'];
  const KAI_WEB_FAMILY = 'TW-Kai NCCUSA';
  const FONT = `${KAI_LOCAL.map((f) => `'${f}'`).join(',')},'${KAI_WEB_FAMILY}',serif`;
  const LINE = 0.25; // 線寬（mm）

  /* ---------- 數字 ---------- */
  const DIG = '零壹貳參肆伍陸柒捌玖';
  function cnSmall(n) {
    if (!n) return '零';
    const units = ['', '拾', '佰', '仟'];
    const ds = String(n).split('').map(Number);
    let out = '';
    let zero = false;
    ds.forEach((d, i) => {
      if (d === 0) { zero = true; return; }
      if (zero && out) out += '零';
      zero = false;
      out += DIG[d] + units[ds.length - 1 - i];
    });
    return out;
  }
  // 「新台幣 _萬 _仟 _佰 _拾 _元整」各格；前面沒有的位數也寫「零」，避免被加字
  function cnSlots(amount) {
    const n = Math.round(Number(amount) || 0);
    return [cnSmall(Math.floor(n / 10000)), DIG[Math.floor(n / 1000) % 10], DIG[Math.floor(n / 100) % 10], DIG[Math.floor(n / 10) % 10], DIG[n % 10]];
  }
  const num = (n) => Math.round(Number(n) || 0).toLocaleString('zh-TW');
  const roc = (d) => { if (!d) return ['', '', '']; const [y, m, day] = d.split('-').map(Number); return [y - 1911, m, day]; };
  const total = (list) => list.reduce((t, r) => t + (Number(r.amount) || 0), 0);

  /* ---------- 畫圖小工具（座標都是 mm） ---------- */
  const f2 = (v) => Math.round(v * 100) / 100;
  // 估字寬：中文 1 字＝1 個字高，英數約 0.55
  const textW = (s, size) => [...String(s)].reduce((w, ch) => w + (/[\x20-\x7e]/.test(ch) ? 0.55 : 1), 0) * size;
  function page(X0, body) {
    return `<section class="pf"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 210 297" width="210mm" height="297mm" font-family="${FONT}" fill="#000">
      <g transform="translate(${f2(X0)} 0)">${body}</g></svg></section>`;
  }
  const line = (x1, y1, x2, y2) => `<line x1="${f2(x1)}" y1="${f2(y1)}" x2="${f2(x2)}" y2="${f2(y2)}" stroke="#000" stroke-width="${LINE}" stroke-linecap="square"/>`;
  const hline = (y, x1, x2) => line(x1, y, x2, y);
  const vline = (x, y1, y2) => line(x, y1, x, y2);
  const rect = (x, y, w, h) => `<rect x="${f2(x)}" y="${f2(y)}" width="${f2(w)}" height="${f2(h)}" fill="none" stroke="#000" stroke-width="${LINE}"/>`;
  // y 是文字的垂直中心
  function text(x, y, s, { size = 4.23, anchor = 'start', len = 0, weight = 400 } = {}) {
    if (s === '' || s == null) return '';
    const extra = len ? ` textLength="${f2(len)}" lengthAdjust="spacing"` : '';
    return `<text x="${f2(x)}" y="${f2(y)}" font-size="${f2(size)}" text-anchor="${anchor}" dominant-baseline="central" font-weight="${weight}"${extra}>${esc(s)}</text>`;
  }
  // 放進固定寬度：太長先縮字（最小 2.9mm），還放不下就斷成兩行
  function fit(x, y, s, maxW, { size = 4.23, anchor = 'start', twoLines = false, lineGap = 1.25 } = {}) {
    s = String(s || '');
    let sz = size;
    const floor = twoLines ? Math.min(size, 3.6) : 2.9; // 可以斷行的格子，字不要縮太小，改成兩行
    while (sz > floor && textW(s, sz) > maxW) sz -= 0.1;
    if (textW(s, sz) <= maxW || !twoLines) return text(x, y, s, { size: sz, anchor });
    sz = size;
    const chars = [...s];
    let cut = chars.length;
    while (sz > 2.9) {
      let w = 0;
      cut = 0;
      while (cut < chars.length && w + textW(chars[cut], sz) <= maxW) { w += textW(chars[cut], sz); cut += 1; }
      if (textW(chars.slice(cut).join(''), sz) <= maxW) break;
      sz -= 0.1;
    }
    sz = Math.max(sz, 2.9);
    const d = (sz * lineGap) / 2;
    return text(x, y - d, chars.slice(0, cut).join(''), { size: sz, anchor }) + text(x, y + d, chars.slice(cut).join(''), { size: sz, anchor });
  }
  // 放進固定的方框（寬 maxW、高 maxH）：先縮字，放不下就自動斷成多行；真的太長才在最後加「…」
  // box＝[上緣, 下緣]：斷成多行時改成在這一格裡垂直置中（單行仍然放在 yc）
  function fitBox(x, yc, s, maxW, maxH, { size = 4.0, anchor = 'start', min = 2.2, box = null } = {}) {
    s = String(s || '');
    if (!s) return '';
    if (box) maxH = Math.max(maxH, box[1] - box[0] - 1.2);
    const chars = [...s];
    const wrap = (sz) => {
      const lines = [];
      let cur = '';
      let w = 0;
      for (const ch of chars) {
        const cw = textW(ch, sz);
        if (w + cw > maxW && cur) { lines.push(cur); cur = ''; w = 0; }
        cur += ch; w += cw;
      }
      if (cur) lines.push(cur);
      return lines;
    };
    const draw = (lines, sz) => {
      const lh = sz * 1.18;
      const mid = box && lines.length > 1 ? (box[0] + box[1]) / 2 : yc;
      const top = mid - ((lines.length - 1) * lh) / 2;
      return lines.map((ln, i) => text(x, top + i * lh, ln, { size: sz, anchor })).join('');
    };
    // 先試一行（縮到 2.9mm 為止），還放不下才斷行
    for (let sz = size; sz >= Math.max(2.9, min) - 1e-9; sz = Math.round((sz - 0.1) * 100) / 100) {
      if (textW(s, sz) <= maxW) return text(x, yc, s, { size: sz, anchor });
    }
    for (let sz = size; sz >= min - 1e-9; sz = Math.round((sz - 0.1) * 100) / 100) {
      const lines = wrap(sz);
      if (lines.length * sz * 1.18 - 0.18 * sz <= maxH) return draw(lines, sz);
    }
    const n = Math.max(1, Math.floor((maxH + 0.18 * min) / (min * 1.18)));
    const lines = wrap(min).slice(0, n);
    lines[n - 1] = `${[...lines[n - 1]].slice(0, -1).join('')}…`;
    return draw(lines, min);
  }
  // 勾選框
  function checkbox(x, yc, on) {
    const s = 3.4;
    const y = yc - s / 2;
    return rect(x, y, s, s) + (on ? `<path d="M${f2(x + 0.6)} ${f2(y + 1.8)} L${f2(x + 1.45)} ${f2(y + 2.75)} L${f2(x + 2.9)} ${f2(y + 0.55)}" fill="none" stroke="#000" stroke-width="0.45"/>` : '');
  }

  /* ---------- 報帳單（寬 185.4mm） ---------- */
  function claimSheet(rows) {
    const W = 185.4;
    const r0 = rows[0];
    const [ry, rm, rd] = roc(r0.reimbursement_date);
    const sum = total(rows);
    const slots = cnSlots(sum);
    let g = '';
    // 標題
    g += text(122.2, 12.2, '單據編號：', { size: 3.66 });
    g += text(W / 2, 21.9, '國立政治大學學生會報帳單', { size: 8.2, anchor: 'middle', len: 99, weight: 700 });
    // 請款人、主辦單位、日期
    g += rect(0, 27.4, W, 24.5) + hline(40.8, 0, W) + vline(94.3, 27.4, 40.8);
    g += text(2.5, 31.3, '請款人：') + text(97.0, 31.3, '主辦單位：');
    g += fitBox(20.2, 31.3, r0.payee, 72, 5, { size: 4.23, box: [27.4, 40.8] }) + fitBox(118.6, 31.3, r0.department, W - 120, 5, { size: 4.23, box: [27.4, 40.8] });
    g += text(2.5, 44.5, '請款日期：中華民國') + text(56.1, 44.5, '年') + text(72.4, 44.5, '月') + text(89.2, 44.5, '日');
    g += text(48.3, 44.5, ry, { anchor: 'middle' }) + text(66.4, 44.5, rm, { anchor: 'middle' }) + text(82.9, 44.5, rd, { anchor: 'middle' });
    // 明細表
    const top = 58.5;
    const rowLines = [65.2, 79.2, 92.1, 104.8, 117.5, 130.0];
    const totBottom = 142.2;
    const chk = [150.0, 157.6, 165.0];
    const bottom = 186.2;
    g += rect(0, top, W, bottom - top);
    rowLines.forEach((y) => { g += hline(y, 0, W); });
    g += hline(totBottom, 0, W);
    chk.forEach((y) => { g += hline(y, 0, W); });
    [10.2, 21.1, 32.2].forEach((x) => { g += vline(x, top, 130.0); });
    g += vline(42.8, top, totBottom) + vline(139.0, top, totBottom);
    [46.2, 92.0, 138.3].forEach((x) => { g += vline(x, 165.0, bottom); });
    const hy = 61.85;
    g += text(5.1, hy, '類', { anchor: 'middle' }) + text(15.65, hy, '款', { anchor: 'middle' }) + text(26.65, hy, '科', { anchor: 'middle' })
      + text(37.5, hy, '目', { anchor: 'middle' }) + text(90.9, hy, '科目名稱', { anchor: 'middle' }) + text(162.2, hy, '金額', { anchor: 'middle' });
    const colC = [5.1, 15.65, 26.65, 37.5];
    for (let i = 0; i < 5; i += 1) {
      const y1 = rowLines[i];
      const y2 = rowLines[i + 1];
      const yc = (y1 + y2) / 2;
      g += text(142.4, y1 + 3.4, '$');
      const r = rows[i];
      if (!r) continue;
      String(r.category_code || '').split('-').slice(0, 4).forEach((p, k) => { g += fit(colC[k], yc, p, 9, { anchor: 'middle' }); });
      g += fitBox(44.8, yc, r.account_name, 92, y2 - y1 - 1.6, { size: 4.23 });
      if (Number(r.amount)) g += text(W - 3.5, yc, num(r.amount), { anchor: 'end' });
    }
    // 總計
    const ty = 133.1;
    g += text(1.5, ty, '總計') + text(44.7, ty, '新台幣') + text(66.8, ty, '萬') + text(79.8, ty, '仟') + text(92.7, ty, '佰')
      + text(105.7, ty, '拾') + text(115.8, ty, '元整(大寫)') + text(142.4, ty, '$');
    if (sum) {
      [[62.1, 9], [75.4, 8.4], [88.35, 8.4], [101.3, 8.4], [112.85, 5.6]].forEach(([cx, w], k) => { g += fitBox(cx, ty, slots[k], w, 5, { size: 4.23, anchor: 'middle', box: [rowLines[5], totBottom] }); });
      g += text(W - 3.5, ty, num(sum), { anchor: 'end' });
    }
    // 類型
    const kinds = [['reimburse', '事後報帳（附憑證）'], ['advance', '預先支用（附請款單，並於二週內繳回憑證）'], ['transfer', '轉帳申請（附轉帳申請書，補上匯款證明、憑證）']];
    [146.1, 153.8, 161.3].forEach((yc, k) => { g += checkbox(0.6, yc, r0.kind === kinds[k][0]) + text(4.6, yc, kinds[k][1]); });
    // 簽名
    g += text(0.6, 168.0, '主辦單位主管簽名：') + text(47.0, 168.0, '會計長簽名：') + text(92.8, 168.0, '財務部部長簽名：') + text(139.0, 168.0, '請款人領款後簽名：');
    // 以下請款人請勿填寫
    g += text(W / 2, 195.8, '以下請款人請勿填寫', { anchor: 'middle', weight: 700 });
    const ot = 199.2;
    g += rect(0, ot, W, 257.3 - ot);
    [207.2, 247.3].forEach((y) => { g += hline(y, 0, W); });
    [216.8, 226.8].forEach((y) => { g += hline(y, 0, 95.3); });
    g += hline(236.8, 0, W);
    g += vline(95.3, ot, 247.3) + vline(47.5, 207.2, 236.8) + vline(140.2, 207.2, 236.8);
    g += text(47.65, 203.2, '財務部', { anchor: 'middle' }) + text((95.3 + W) / 2, 203.2, '會計單位', { anchor: 'middle' });
    [['支付金額', 212.0], ['收據金額', 221.8], ['收回差額', 231.8]].forEach(([t, y]) => { g += text(2.3, y, t) + text(50.3, y, '$'); });
    g += text(97.8, 217.0, '核定金額') + text(142.8, 217.0, '$');
    g += text(2.3, 240.1, '財務部部長簽名：') + text(97.8, 240.1, '會計長簽名：') + text(2.3, 250.8, '會長簽名：');
    g += text(W / 2, 264.2, '憑證請黏貼於背後', { size: 5.3, anchor: 'middle' });
    return page((210 - W) / 2, g);
  }

  /* ---------- 收入憑證（寬 165.2mm） ---------- */
  function incomeSheet(rows) {
    const W = 165.2;
    const S = 4.0;
    const r0 = rows[0];
    const [ry, rm, rd] = roc(r0.reimbursement_date);
    const sum = total(rows);
    const slots = cnSlots(sum);
    let g = '';
    g += text(114.1, 16.0, '單據編號：', { size: 3.66 });
    g += text(W / 2, 25.1, '國立政治大學學生會收入憑證', { size: 8.4, anchor: 'middle', len: 104, weight: 700 });
    g += rect(0, 31.1, W, 19.7) + hline(42.8, 0, W) + vline(83.0, 31.1, 42.8);
    g += text(2.0, 36.95, '經手人：', { size: S }) + text(85.6, 36.95, '主辦單位：', { size: S });
    g += fitBox(18.6, 36.95, r0.payee, 62, 10, { size: S }) + fitBox(106.3, 36.95, r0.department, W - 108, 10, { size: S });
    g += text(2.0, 46.8, '現金入庫日期：中華民國', { size: S }) + text(63.3, 46.8, '年', { size: S }) + text(83.0, 46.8, '月', { size: S }) + text(103.5, 46.8, '日', { size: S });
    g += text(54.6, 46.8, ry, { size: S, anchor: 'middle' }) + text(75.1, 46.8, rm, { size: S, anchor: 'middle' }) + text(95.3, 46.8, rd, { size: S, anchor: 'middle' });
    const top = 56.7;
    const rowLines = [63.5, 76.2, 88.5, 101.2, 113.7, 126.4];
    const totB = 138.9;
    const sig = [151.6, 164.5];
    const bottom = 177.4;
    g += rect(0, top, W, bottom - top);
    [...rowLines, totB, ...sig].forEach((y) => { g += hline(y, 0, W); });
    g += vline(40.1, top, totB) + vline(124.5, top, totB) + vline(82.4, totB, sig[1]);
    g += text(20.05, 60.1, '科目名稱', { size: S, anchor: 'middle' }) + text(82.3, 60.1, '摘要', { size: S, anchor: 'middle' }) + text(144.85, 60.1, '金額', { size: S, anchor: 'middle' });
    for (let i = 0; i < 5; i += 1) {
      const yc = (rowLines[i] + rowLines[i + 1]) / 2;
      g += text(127.5, yc, '$', { size: S });
      const r = rows[i];
      if (!r) continue;
      const b = window.RB.budgetById(r.budget_item_id);
      const bname = b ? b.name : r.account_name;
      const rh = rowLines[i + 1] - rowLines[i];
      g += fit(1.6, rowLines[i] + 2.6, r.category_code, 37, { size: 3.4 }) + fitBox(1.6, rowLines[i] + 2.6 + (rh - 2.6) / 2 + 0.6, bname, 37, rh - 5.6, { size: 3.4 });
      const memo = `${b && b.name === r.account_name ? '' : `${r.account_name}・`}${r.income_channel === 'transfer' ? '匯款' : '現金'}`;
      g += fitBox(42.0, yc, memo, 80, rh - 1.6, { size: S });
      if (Number(r.amount)) g += text(W - 3.5, yc, num(r.amount), { size: S, anchor: 'end' });
    }
    const ty = 132.65;
    g += text(1.7, ty, '總計（大寫）', { size: S }) + text(41.9, ty, '新台幣', { size: S }) + text(60.2, ty, '萬', { size: S }) + text(70.3, ty, '仟', { size: S })
      + text(80.3, ty, '佰', { size: S }) + text(90.2, ty, '拾', { size: S }) + text(100.6, ty, '元整', { size: S }) + text(127.5, ty, '$', { size: S });
    if (sum) {
      [[57.05, 6.0], [67.25, 5.6], [77.3, 5.6], [87.25, 5.6], [97.4, 5.6]].forEach(([cx, w], k) => { g += fitBox(cx, ty, slots[k], w, 5, { size: S, anchor: 'middle', box: [rowLines[5], totB] }); });
      g += text(W - 3.5, ty, num(sum), { size: S, anchor: 'end' });
    }
    g += text(1.7, 145.25, '經手人簽名：', { size: S }) + text(84.6, 145.25, '主辦單位主管簽名：', { size: S });
    g += text(1.7, 158.05, '財務部部長簽名：', { size: S }) + text(84.6, 158.05, '會計長簽名：', { size: S });
    g += text(1.7, 170.95, '會長簽名：', { size: S });
    return page((210 - W) / 2, g);
  }

  /* ---------- 轉帳申請書（寬 164.5mm）：銀行、帳號、戶名系統不收，留白手寫 ---------- */
  function transferSheet(r) {
    const W = 164.5;
    const S = 3.9;
    const [ry, rm, rd] = roc(r.reimbursement_date);
    const slots = cnSlots(r.amount);
    const ys = [39.4, 51.0, 62.7, 74.4, 86.2, 97.8, 109.8, 121.5, 132.9];
    const c = (i) => (ys[i] + ys[i + 1]) / 2;
    let g = '';
    g += text(112.3, 24.6, '單據編號：', { size: 3.66 });
    g += text(W / 2, 33.9, '國立政治大學學生會轉帳申請書', { size: 7.6, anchor: 'middle', len: 110, weight: 700 });
    g += rect(0, ys[0], W, ys[8] - ys[0]);
    ys.slice(1, 8).forEach((y) => { g += hline(y, 0, W); });
    g += vline(82.1, ys[7], ys[8]);
    g += text(1.8, c(0), '日期：中華民國', { size: S }) + text(46.7, c(0), '年', { size: S }) + text(67.4, c(0), '月', { size: S }) + text(87.3, c(0), '日', { size: S });
    g += text(37.9, c(0), ry, { size: S, anchor: 'middle' }) + text(59.0, c(0), rm, { size: S, anchor: 'middle' }) + text(79.3, c(0), rd, { size: S, anchor: 'middle' });
    g += text(1.8, c(1), '受款銀行：', { size: S }) + text(52.6, c(1), '銀行', { size: S }) + text(89.9, c(1), '分行', { size: S });
    g += text(1.8, c(2), '收款人帳號：', { size: S }) + text(1.8, c(3), '收款人戶名：', { size: S });
    g += text(1.8, c(4), '匯款金額（大寫）：', { size: S }) + text(36.1, c(4), '新台幣', { size: S }) + text(67.0, c(4), '萬', { size: S }) + text(78.4, c(4), '仟', { size: S })
      + text(89.9, c(4), '佰', { size: S }) + text(100.4, c(4), '拾', { size: S }) + text(111.4, c(4), '元整', { size: S });
    if (Number(r.amount)) [[57.4, 18], [74.65, 6.5], [86.1, 6.5], [97.1, 5.5], [107.85, 6.0]].forEach(([cx, w], k) => { g += fitBox(cx, c(4), slots[k], w, 6.5, { size: S, anchor: 'middle' }); });
    g += text(1.8, c(5), '匯款金額（阿拉伯數字）：$', { size: S }) + (Number(r.amount) ? text(52.0, c(5), num(r.amount), { size: S }) : '');
    g += text(1.8, c(6), '申請人簽名：', { size: S });
    g += text(1.8, c(7), '會計長簽名：', { size: S }) + text(84.3, c(7), '財務部部長簽名：', { size: S });
    return page((210 - W) / 2, g);
  }

  /* ---------- 分張 ---------- */
  const chunk = (list, n) => { const out = []; for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n)); return out; };
  const KIND_ZH = { reimburse: '事後報帳', advance: '預先支用', transfer: '轉帳申請' };
  const printable = (records) => records.filter((r) => ['submitted', 'approved', 'done'].includes(r.status))
    .sort((a, b) => (a.reimbursement_date + a.arrival_time).localeCompare(b.reimbursement_date + b.arrival_time) || a.id.localeCompare(b.id));
  const baseKey = (r) => [r.reimbursement_date, r.payee, r.department, r.kind].join('|');
  // 同一天、同一個領錢人、同部門、同類型，而且申請人選了同一張的，印在同一張（一張最多 5 列，超過自動接下一張）；
  // 匯款申請另外每筆一張轉帳申請書
  function build(records) {
    const rows = printable(records);
    const groups = new Map();
    for (const r of rows) {
      const k = `${baseKey(r)}|${r.sheet_no || 1}`;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(r);
    }
    const pages = [];
    for (const list of groups.values()) {
      const income = list[0].kind === 'income';
      const sheet = income ? incomeSheet : claimSheet;
      for (const part of chunk(list, 5)) pages.push({ label: income ? '收入憑證' : `報帳單・${KIND_ZH[list[0].kind] || ''}`, rows: part, html: sheet(part) });
      if (list[0].kind === 'transfer') list.forEach((r) => pages.push({ label: '轉帳申請書', rows: [r], html: transferSheet(r) }));
    }
    return { html: pages.map((x) => x.html).join(''), count: pages.length, pages };
  }

  /* ---------- 字體：有標楷體就用；沒有就先載入全字庫正楷體再列印 ---------- */
  function hasLocalKai() {
    const c = document.createElement('canvas').getContext('2d');
    const probe = '國立政治大學學生會報帳單';
    c.font = '40px monospace';
    const base = c.measureText(probe).width;
    return KAI_LOCAL.some((f) => { c.font = `40px '${f}', monospace`; return c.measureText(probe).width !== base; });
  }
  async function ensureFont(html) {
    if (hasLocalKai()) return;
    if (!document.getElementById('kai-web')) {
      const l = document.createElement('link');
      l.id = 'kai-web';
      l.rel = 'stylesheet';
      l.href = 'assets/fonts/twkai/twkai.css';
      document.head.appendChild(l);
      await new Promise((ok) => { l.onload = ok; l.onerror = ok; setTimeout(ok, 5000); });
    }
    // 只下載這幾張單用得到的字
    const chars = [...new Set((html || '').replace(/<[^>]+>/g, '').replace(/&[a-z]+;/g, ''))].join('');
    const want = [`16px '${KAI_WEB_FAMILY}'`, `bold 16px '${KAI_WEB_FAMILY}'`];
    await Promise.race([Promise.all(want.map((f) => document.fonts.load(f, chars).catch(() => {}))), new Promise((ok) => setTimeout(ok, 15000))]);
  }

  /* ---------- 列印預覽：先看到要印的單、可以調整分張，再按「列印」 ---------- */
  const docName = (r) => (r.kind === 'income' ? '收入憑證' : `報帳單・${KIND_ZH[r.kind] || ''}`);
  // LINE、FB、IG 等 App 內建的瀏覽器多半不能列印
  const inAppBrowser = () => /\bLine\/|FBAN|FBAV|FB_IAB|Instagram|MicroMessenger|; wv\)/i.test(navigator.userAgent || '');

  // 紙張設定直接換掉 @page（不靠具名頁面，舊版 Safari 也正確）
  function setPage(kind) {
    let st = document.getElementById('print-page');
    if (!st) { st = document.createElement('style'); st.id = 'print-page'; document.head.appendChild(st); }
    st.textContent = kind === 'forms' ? '@page { size: A4 portrait; margin: 0; }' : '@page { size: A4 landscape; margin: 12mm; }';
  }
  // 一定要在按鈕的點擊裡直接呼叫（中間不能先等網路），手機瀏覽器才不會擋掉列印
  function printNow(html, kind) {
    document.getElementById('print-area').innerHTML = html;
    setPage(kind);
    window.print();
  }

  async function arrange(records, opts = {}) {
    const RB = window.RB;
    const rows = printable(records).map((r) => ({ ...r }));
    if (!rows.length) { RB.toast('沒有可以列印的單（已取消、退件的不會印）', 'warn'); return false; }
    const orig = new Map(rows.map((r) => [r.id, r.sheet_no || 1]));
    const groups = [];
    for (const r of rows) {
      let g = groups.find((x) => x.key === baseKey(r));
      if (!g) groups.push(g = { key: baseKey(r), items: [] });
      g.items.push(r);
    }
    const multi = groups.filter((g) => g.items.length > 1);
    const sel = (r, n) => `<select class="input w-auto min-w-[7.5rem]" id="sh-${esc(r.id)}" data-sheet-for="${esc(r.id)}" autocomplete="off">${
      Array.from({ length: n }, (_, i) => `<option value="${i + 1}" ${(r.sheet_no || 1) === i + 1 ? 'selected' : ''}>第 ${i + 1} 張</option>`).join('')}</select>`;
    const arrangeHtml = multi.length ? `<details class="pp-arrange" open>
        <summary class="cursor-pointer font-semibold min-h-[44px] inline-flex items-center">調整哪幾筆印在同一張</summary>
        <p class="text-ink-2 text-[15px] mt-1">同一張只能放同一個領錢人、同部門、同類型的單，一張最多 5 筆，超過會接到下一張。</p>
        ${multi.map((g) => {
          const r0 = g.items[0];
          return `<section class="mt-3 space-y-2">
            <h3 class="font-semibold">${esc(docName(r0))}<span class="font-normal text-ink-2">・${RB.fmtDay(r0.reimbursement_date)}・${esc(r0.payee)}・${esc(r0.department)}</span></h3>
            <div class="ls">${g.items.map((r) => `<div class="px-3 py-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <span class="min-w-0"><span class="block break-words">${esc(r.account_name)}</span>
                <span class="text-[14px] text-ink-2 tabular-nums">${esc(r.category_code)}・${RB.money(r.amount)}</span></span>
              <span><label class="sr-only" for="sh-${esc(r.id)}">${esc(r.account_name)} 印在第幾張</label>${sel(r, g.items.length)}</span>
            </div>`).join('')}</div></section>`;
        }).join('')}
      </details>` : '';
    const current = () => rows.map((r) => {
      const el = document.getElementById(`sh-${r.id}`);
      return el ? { ...r, sheet_no: Number(el.value) || 1 } : r;
    });
    const btn = () => document.querySelector('#modal-foot button[type=submit]');
    let fontReady = false;
    let pageCount = 0;
    const label = () => (fontReady ? `列印（${pageCount} 張）` : '準備字型中…');
    const drawPages = () => {
      const { pages } = build(current());
      pageCount = pages.length;
      const box = document.getElementById('pp-pages');
      if (box) box.innerHTML = pages.map((pg, i) => `<figure class="pv-page"><figcaption>第 ${i + 1} 張・${esc(pg.label)}・${pg.rows.length} 筆</figcaption>
        <div class="pv-sheet" aria-hidden="true">${pg.html}</div></figure>`).join('');
      const cnt = document.getElementById('pp-count');
      if (cnt) cnt.textContent = `共 ${pages.length} 張`;
      const b = btn();
      if (b && !b.dataset.busy) { b.textContent = label(); b.disabled = !fontReady; }
    };
    const warn = inAppBrowser()
      ? '<p class="notice-warn">LINE、Facebook、Instagram 裡面開的網頁通常不能列印。請按右上角選單，改用 Chrome 或 Safari 開啟，或到會辦電腦列印。</p>' : '';
    const ok = await RB.modal({
      title: '列印報帳單',
      size: 'wide',
      body: `${warn}${opts.intro ? `<p class="font-semibold">${esc(opts.intro)}</p>` : ''}<p class="text-ink-2">下面就是會印出來的樣子（A4 直式）。簽名欄留白，到會辦印出來、本人簽名就可以核銷。手機可以在列印畫面選「儲存為 PDF」，到會辦再印。</p>
        ${arrangeHtml}
        <div class="flex items-baseline justify-between gap-3"><h3 class="font-semibold">預覽</h3><span class="text-ink-2 text-[15px]" id="pp-count"></span></div>
        <div id="pp-pages" class="pp-pages"></div>`,
      submitLabel: '準備字型中…',
      onOpen: () => {
        drawPages();
        document.getElementById('modal-body')?.addEventListener('change', (e) => { if (e.target.dataset.sheetFor) drawPages(); });
        ensureFont(build(rows).html).finally(() => { fontReady = true; drawPages(); });
      },
      onSubmit: async () => {
        const list = current();
        const { html, count } = build(list);
        if (!count) return false;
        printNow(html, 'forms');
        // 只存有選單、而且真的改過的
        const changes = list.filter((r) => document.getElementById(`sh-${r.id}`) && r.status !== 'done' && (r.sheet_no || 1) !== orig.get(r.id)).map((r) => ({ id: r.id, sheet: r.sheet_no || 1 }));
        if (changes.length) {
          try {
            for (let i = 0; i < changes.length; i += 50) await RB.rpc('rb_set_sheets', { p_items: changes.slice(i, i + 50) }); // 一次最多 50 筆
            changes.forEach((c) => { const r = records.find((x) => x.id === c.id); if (r) r.sheet_no = c.sheet; });
          } catch (err) {
            RB.toast('單子印好了，但分張方式沒有存到，下次列印要重新選', 'warn');
          }
        }
        return true;
      },
    });
    return ok;
  }

  // 直接列印（不開預覽）；給測試或之後需要時用
  async function print(records) {
    const { html, count } = build(records);
    if (!count) { window.RB.toast('沒有可以列印的單（已取消、退件的不會印）', 'warn'); return 0; }
    await ensureFont(html);
    printNow(html, 'forms');
    return count;
  }

  window.RBForms = { build, print, arrange, setPage, printNow, cnSlots, cnSmall, ensureFont };
})();
