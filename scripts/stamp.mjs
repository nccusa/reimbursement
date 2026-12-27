// 在 index.html 的 CSS／JS 網址後面加上版本號（?v=時間），更新後瀏覽器一定拿到同一版的檔案
import { readFileSync, writeFileSync } from 'node:fs';
const v = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12);
const file = new URL('../index.html', import.meta.url);
const html = readFileSync(file, 'utf8');
const out = html.replace(/(["'])(assets\/(?:app\.css|app\.js|forms\.js|xlsx-lite\.js|admin\.js|google-login\.js|login-captcha\.js|vendor\/supabase\.js))(?:\?v=[\w.-]*)?\1/g, `$1$2?v=${v}$1`);
writeFileSync(file, out);
console.log('版本號', v, (out.match(/\?v=/g) || []).length, '個檔案');
