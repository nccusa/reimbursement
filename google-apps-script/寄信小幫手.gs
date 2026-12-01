/**
 * 政大學生會財務部 報帳系統：寄信小幫手（Google Apps Script）
 *
 * 用學生會 Gmail 寄出報帳系統的通知信。報帳系統的後端（Supabase Edge Function rb-api）
 * 會把信件內容 POST 到這個網頁應用程式，這裡檢查金鑰後用 MailApp 寄出。
 *
 * 設定步驟（用學生會 Gmail 登入 https://script.google.com 後）：
 * 1. 新增專案，把這整份程式碼貼上，存檔。
 * 2. 上方函式選單選「setup」→ 按「執行」→ 依畫面授權（只需要「以你的身分傳送電子郵件」）。
 * 3. 執行完在「執行記錄」會看到一串金鑰，複製起來（這就是 Supabase 的 GAS_KEY）。
 * 4. 右上角「部署」→「新增部署作業」→ 類型選「網頁應用程式」
 *    執行身分：我；誰可以存取：所有人 →「部署」→ 複製「網頁應用程式網址」（這就是 GAS_URL）。
 *
 * 注意：
 * - 一般 Gmail 帳號用 Apps Script 每天最多寄 100 封，報帳系統的每日上限請設在 90 以下。
 * - 金鑰不要給其他人；外洩的話重新執行 resetKey()，再到 Supabase 換掉 GAS_KEY。
 * - 改了程式碼要「管理部署作業」→ 編輯 → 版本選「新版本」才會生效，網址不變。
 */

var FROM_NAME = '政大學生會財務部';

function setup() {
  var props = PropertiesService.getScriptProperties();
  var key = props.getProperty('KEY');
  if (!key) {
    key = newKey_();
    props.setProperty('KEY', key);
  }
  Logger.log('今天還能寄 ' + MailApp.getRemainingDailyQuota() + ' 封');
  Logger.log('GAS_KEY（貼到 Supabase）：' + key);
}

function resetKey() {
  var key = newKey_();
  PropertiesService.getScriptProperties().setProperty('KEY', key);
  Logger.log('新的 GAS_KEY（記得到 Supabase 更新）：' + key);
}

function newKey_() {
  return (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
}

function doPost(e) {
  var out;
  try {
    var d = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var key = PropertiesService.getScriptProperties().getProperty('KEY');
    if (!key || typeof d.key !== 'string' || d.key !== key) throw new Error('forbidden');
    if (d.action === 'quota') {
      out = { ok: true, left: MailApp.getRemainingDailyQuota() };
    } else {
      var to = String(d.to || '');
      if (!/^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/.test(to)) throw new Error('收件人格式不正確');
      if (!d.subject || !d.body) throw new Error('缺少主旨或內容');
      var opts = { to: to, subject: String(d.subject).slice(0, 250), body: String(d.body), name: String(d.name || FROM_NAME) };
      if (d.replyTo && /^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/.test(String(d.replyTo))) opts.replyTo = String(d.replyTo);
      MailApp.sendEmail(opts);
      out = { ok: true, left: MailApp.getRemainingDailyQuota() };
    }
  } catch (err) {
    out = { ok: false, error: String((err && err.message) || err) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}
