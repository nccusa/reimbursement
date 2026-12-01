# 國立政治大學學生會｜財務部線上報帳與核銷系統

網址：<https://nccusa.github.io/reimbursement/>
財務部後台：<https://nccusa.github.io/reimbursement/#admin>

學生會成員線上登記報帳時段、財務部在後台核銷的系統。

## 架構

| 部分 | 放在哪裡 | 說明 |
| --- | --- | --- |
| 網頁 | 這個 repo（GitHub Pages） | `index.html`、`assets/app.js`、`assets/app.css` |
| 資料庫與登入 | Supabase 專案 `nccu-graduation-scarf`（和畢業領巾共用） | 報帳系統的資料表都以 `rb_` 開頭，和領巾的資料表互不影響 |
| 後端程式 | Supabase Edge Function `rb-api` | 原始碼在 `supabase/functions/rb-api/index.ts` |
| 寄信 | 學生會 Gmail（Gmail API） | 和聖誕露天電影院同一套做法：信件先進佇列，每 5 分鐘寄一輪 |

## 安全性

- 網頁原始碼裡**沒有任何密碼或私鑰**。`assets/app.js` 裡的 Supabase「publishable key」本來就是設計成可以公開的，資料能不能讀寫由資料庫權限規則（RLS）決定。
- 一般成員只看得到自己的報帳單；只有開通「財務部管理權限」的帳號看得到全部資料。
- 送出報帳的日期、截止時間、時段、名額、欄位格式全部在資料庫端再檢查一次，改網頁也繞不過去。
- 欄位過濾沿用露天電影院報名系統的規則：姓名 1～30 字、不能有 `<` `>`，全形字自動轉半形，常見的 Email 網域打錯會擋下，同一個網路來源的註冊／重設密碼次數有上限。
- 密碼由 Supabase Auth 加密保存，財務部也看不到成員的密碼。
- 所有管理動作（核銷、改金額、刪除、權限變更、設定修改）都記錄在 `rb_audit_log`。

## 第一次設定（只要做一次）

1. **開通第一位管理員**：財務部負責人先在前台註冊帳號，再請 Claude 把該帳號設成管理員。之後可以在後台「人員與例會權限管理」自行開通其他人。
2. **Gmail 授權**：在 Supabase 專案 `nccu-graduation-scarf` → Edge Functions → Secrets 設定以下值（和露天電影院用的是同一個 Google OAuth 用戶端與學生會 Gmail）：
   - `GMAIL_CLIENT_ID`
   - `GMAIL_CLIENT_SECRET`
   - `GMAIL_REFRESH_TOKEN`（需重新授權一次，只要 `gmail.send` 權限）
   - `GMAIL_FROM`（學生會 Gmail 地址）
   - `GMAIL_FROM_NAME`（選填，預設「政大學生會財務部」）
   - `DISCORD_WEBHOOK_URL`（選填，寄信失敗時通知 Discord）

   沒設定前，信件會留在佇列裡，設定好之後自動補寄。

## 寄信額度

學生會 Gmail 每天最多寄 500 封。露天電影院設定 450 封，報帳系統設定 40 封（`rb_settings.email_cap_24h`），兩邊加起來不會超過。

## 修改網頁

改了 `index.html` 或 `assets/app.js` 裡的樣式 class 之後，要重新產生 CSS：

```bash
npm install
npm run build:css
```

`assets/vendor/supabase.js` 是 `@supabase/supabase-js` 的瀏覽器版本，更新時執行 `npm run vendor`。
