/* 在瀏覽器裡讀 Excel（.xlsx）：不用外部函式庫。
 * .xlsx 是 ZIP 壓縮包，裡面是 XML；用瀏覽器內建的 DecompressionStream 解壓，再用 DOMParser 讀表格。
 * 只讀「值」（公式讀快取的計算結果），夠用來匯入預算書。
 */
'use strict';

(() => {
  const td = new TextDecoder();

  async function openZip(buf) {
    const u8 = new Uint8Array(buf);
    const dv = new DataView(buf);
    let eocd = -1;
    for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i -= 1) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('這不是 Excel 檔（.xlsx），請另存成 .xlsx 再上傳');
    const count = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const files = {};
    for (let n = 0; n < count; n += 1) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      const method = dv.getUint16(p + 10, true);
      const csize = dv.getUint32(p + 20, true);
      const nameLen = dv.getUint16(p + 28, true);
      const extraLen = dv.getUint16(p + 30, true);
      const commentLen = dv.getUint16(p + 32, true);
      const local = dv.getUint32(p + 42, true);
      files[td.decode(u8.subarray(p + 46, p + 46 + nameLen))] = { method, csize, local };
      p += 46 + nameLen + extraLen + commentLen;
    }
    return async (name) => {
      const f = files[name];
      if (!f) return null;
      const start = f.local + 30 + dv.getUint16(f.local + 26, true) + dv.getUint16(f.local + 28, true);
      const data = u8.subarray(start, start + f.csize);
      if (f.method === 0) return td.decode(data);
      if (f.method !== 8 || typeof DecompressionStream === 'undefined') throw new Error('這個瀏覽器讀不了這個檔案，請改用電腦版 Chrome 或 Edge');
      const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return td.decode(await new Response(stream).arrayBuffer());
    };
  }

  const xml = (text) => new DOMParser().parseFromString(text || '<x/>', 'application/xml');
  const byTag = (node, tag) => Array.from(node.getElementsByTagNameNS('*', tag));
  function colIndex(ref) {
    const letters = (ref.match(/^[A-Z]+/) || ['A'])[0];
    let n = 0;
    for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
    return n - 1;
  }

  // 回傳 [{ name: 工作表名稱, rows: [[儲存格值…]…] }]，rows 的索引就是 Excel 的列號減 1
  async function readXlsx(file) {
    if (file.size > 10 * 1024 * 1024) throw new Error('檔案太大（上限 10MB）');
    const read = await openZip(await file.arrayBuffer());
    const wb = xml(await read('xl/workbook.xml'));
    const rels = xml(await read('xl/_rels/workbook.xml.rels'));
    const target = {};
    for (const r of byTag(rels, 'Relationship')) target[r.getAttribute('Id')] = r.getAttribute('Target');
    const shared = byTag(xml(await read('xl/sharedStrings.xml')), 'si').map((si) => byTag(si, 't').map((t) => t.textContent).join(''));
    const sheets = [];
    for (const s of byTag(wb, 'sheet')) {
      const rid = s.getAttribute('r:id') || s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
      let path = target[rid] || '';
      path = path.startsWith('/') ? path.slice(1) : `xl/${path.replace(/^\.\//, '')}`;
      const doc = xml(await read(path));
      const rows = [];
      for (const row of byTag(doc, 'row')) {
        const r = Number(row.getAttribute('r')) - 1;
        const cells = [];
        for (const c of byTag(row, 'c')) {
          const t = c.getAttribute('t');
          const v = byTag(c, 'v')[0]?.textContent ?? '';
          let val;
          if (t === 's') val = shared[Number(v)] ?? '';
          else if (t === 'inlineStr') val = byTag(c, 't').map((x) => x.textContent).join('');
          else val = v;
          cells[colIndex(c.getAttribute('r') || 'A')] = val;
        }
        rows[r] = cells;
      }
      sheets.push({ name: s.getAttribute('name') || '', rows });
    }
    return sheets;
  }

  window.readXlsx = readXlsx;
})();
