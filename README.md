# 政大學生會 財務部線上報帳系統

學生會內部使用的報帳登記與核銷工具。操作說明、交接資料與各項設定紀錄放在學生會內部文件，不放在這裡。

## 開發

- 網頁：`index.html`、`assets/app.js`（成員端）、`assets/admin.js`（後台），由 GitHub Pages 發布。
- 後端：Supabase（資料庫、登入、Edge Function，原始碼在 `supabase/functions/`）。
- 帳號、金鑰等設定都不在這個 repo。

改了 `index.html`、`assets/*.js` 裡的樣式 class 之後，要重新產生 CSS：

```bash
npm install
npm run build:css
```

`assets/vendor/supabase.js` 是 `@supabase/supabase-js` 的瀏覽器版本，更新時執行 `npm run vendor`。
