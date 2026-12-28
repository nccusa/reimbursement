// 政大學生會財務部報帳系統：後端 API
// - 註冊（待財務部核准）、忘記密碼、管理員操作（核准／停用帳號、換屆、重設密碼）
// - 寄信：信件放進佇列，用學生會 Gmail 寄出。兩種寄法擇一（Secrets 有設哪個就用哪個，Apps Script 優先）：
//   a. Google Apps Script 寄信小幫手（google-apps-script/寄信小幫手.gs）：GAS_URL、GAS_KEY
//   b. Gmail API（和聖誕露天電影院同一套）：GMAIL_CLIENT_ID、GMAIL_CLIENT_SECRET、GMAIL_REFRESH_TOKEN、GMAIL_FROM
//   pg_cron 每 5 分鐘帶 Vault 裡的排程密碼呼叫一次（action: "cron"），送出／取消後前端也會請它立刻寄。
// - DC 報帳提醒：報帳日前一天 20:00（pg_cron，action: "discord-remind"）用頻道的 Webhook @ 有登記的人。
//   Webhook 網址放在 Secrets 的 DISCORD_REMIND_WEBHOOK_URL（寄信失敗通知另用 DISCORD_WEBHOOK_URL）；不登入任何帳號、不用機器人。
// - 所有金鑰都放在 Supabase 的 Edge Function Secrets，不寫進程式碼（這份程式碼在公開的 GitHub repo）。
import { createClient } from "npm:@supabase/supabase-js@2";

const env = (k: string) => Deno.env.get(k) ?? "";
const SITE_URL = "https://nccusa.tw/reimbursement/";
const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
  auth: { persistSession: false, autoRefreshToken: false },
});

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const DEPARTMENTS = [
  "會長", "副會長", "研學會", "秘書部", "財務部", "公關部", "權益部", "活動部",
  "學術部", "社團部", "國際事務部", "會計單位", "選委會", "學生議會", "評委會",
];

// 常見打錯的 Email 網域（沿用露天電影院報名系統的清單）
const TYPO_DOMAINS = new Set([
  "gmail.con", "gmail.co", "gmail.cm", "gmail.om", "gmail.cpm", "gmail.cim", "gmail.comm", "gmail.com.tw",
  "gamil.com", "gmial.com", "gmai.com", "gmal.com", "gnail.com", "gmaill.com", "gmail.coom", "gmil.com",
  "nccu.g.edu.tw", "g.ncc.edu.tw", "g.nccu.wdu.tw", "g.nccu.edu.com", "g.nccu.edu", "g.nccu.edu.t", "gnccu.edu.tw",
  "g.nccu.edu.tww", "g.nccu.eud.tw", "g.nccu.ed.tw", "g.nccu.tw", "m2.nccu.edu.tw", "nccu.edu.com",
  "yahoo.con", "yahoo.com.tww", "yaho.com.tw", "yahoo.com.t", "hotmail.con", "hotmial.com", "outlook.con",
  "icloud.con", "iclould.com",
]);

// 頻率限制（同一個網路來源；校園 Wi-Fi 共用對外 IP，上限不能太低）
const LIMITS: Record<string, { perHour: number }> = {
  register: { perHour: 100 },
  "reset-request": { perHour: 20 },
  "reset-confirm": { perHour: 30 },
};

const STATUS_LABEL: Record<string, string> = {
  submitted: "待審核", approved: "待撥款", returned: "退件待修改", done: "已完成", cancelled: "已取消", void: "已作廢",
};
const KIND_LABEL = (k: string, ch: string | null) =>
  k === "advance" ? "預先支用" : k === "reimburse" ? "事後報帳" : k === "transfer" ? "匯款申請"
  : `報收入（${ch === "transfer" ? "匯款" : "現金"}）`;

function validPositions(dept: string): string[] {
  if (dept === "會長") return ["會長"];
  if (dept === "副會長") return ["副會長"];
  if (dept === "學生議會") return ["議長", "副議長", "秘書長", "議員", "秘書處"];
  if (dept === "評委會") return ["主委", "副主委", "委員"];
  if (dept === "選委會") return ["主委", "副主委", "委員"];
  if (DEPARTMENTS.includes(dept)) return ["部長", "次長", "部員"];
  return [];
}

class AppError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" },
  });
}

// 全形轉半形、去頭尾空白、連續空白縮成一個
function clean(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  return v.normalize("NFKC").replace(/\s+/g, " ").trim().slice(0, max);
}

function cleanName(v: unknown, label = "姓名"): string {
  const s = clean(v, 60);
  if (s.length < 1 || s.length > 30 || /[<>\p{Cc}]/u.test(s)) {
    throw new AppError(`${label}格式不正確（1～30 字，不能包含 < 或 >）`);
  }
  return s;
}

function cleanEmail(v: unknown): string {
  const e = clean(v, 200).replace(/\s/g, "").toLowerCase();
  if (!/^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$/.test(e) || e.length > 120) throw new AppError("Email 格式不正確");
  if (TYPO_DOMAINS.has(e.split("@")[1])) {
    throw new AppError("Email 的網域（@ 後面）好像打錯了，請再確認一次；政大學校信箱是「學號@g.nccu.edu.tw」");
  }
  return e;
}

function checkPassword(v: unknown): string {
  const p = typeof v === "string" ? v : "";
  // 2026-12-28 會長決定提高強度：新密碼至少 10 個字元，不能全是數字。舊密碼不受影響，照樣能登入
  if (p.length < 10) throw new AppError("密碼至少需要 10 個字元");
  if (/^\d+$/.test(p)) throw new AppError("密碼不能全部是數字，請加上英文字母");
  if (p.length > 72) throw new AppError("密碼最多 72 個字元");
  return p;
}

async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function taipeiNow(): string {
  return new Date().toLocaleString("sv-SE", { timeZone: "Asia/Taipei" }).slice(0, 16);
}

function hhmm(t: string): string {
  return (t || "").slice(0, 5);
}

function clientIp(req: Request): string {
  const cf = req.headers.get("cf-connecting-ip");
  // 只信 Cloudflare 給的位址。x-forwarded-for 可以自己亂填，拿來算次數會被繞過（2026-12-28 拿掉）
  return cf?.trim() || "unknown";
}

// 人機驗證（Cloudflare Turnstile，和登入頁同一組）。沒通過就丟錯，不往下做。
async function requireHuman(req: Request, token: unknown) {
  const HELP = "人機驗證沒有通過，請重新整理頁面再試一次。還是不行的話，換 Chrome 或 Safari，或改用 Google 登入";
  const t = typeof token === "string" ? token.trim() : "";
  if (!t || t.length > 4096) throw new AppError(HELP, 400);
  const secret = (Deno.env.get("TURNSTILE_SECRET") ?? "").trim();
  if (!secret) throw new AppError("目前無法寄出驗證碼，請直接聯繫財務部協助重設密碼", 503);
  let v: { success?: boolean; hostname?: string } | null = null;
  try {
    const form = new FormData();
    form.append("secret", secret);
    form.append("response", t);
    const ip = req.headers.get("cf-connecting-ip");
    if (ip) form.append("remoteip", ip.trim());
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST", body: form, signal: AbortSignal.timeout(8000),
    });
    v = await res.json();
  } catch (_) {
    throw new AppError("人機驗證暫時沒有回應，請過幾分鐘再試", 503);
  }
  if (!v?.success || v.hostname !== "nccusa.tw") throw new AppError(HELP, 400);
}

async function rateLimit(req: Request, kind: string) {
  const limit = LIMITS[kind];
  if (!limit) return;
  const ipHash = await sha256(`rb|${kind}|${clientIp(req)}`);
  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const { count } = await db.from("rb_req_attempts").select("id", { count: "exact", head: true })
    .eq("kind", kind).eq("ip_hash", ipHash).gte("at", since);
  if ((count ?? 0) >= limit.perHour) {
    throw new AppError("這個網路在 1 小時內已經操作很多次，請稍後再試；急的話可以改用手機行動網路", 429);
  }
  await db.from("rb_req_attempts").insert({ kind, ip_hash: ipHash });
}

async function getCaller(req: Request) {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token || token.startsWith("sb_")) throw new AppError("請先登入", 401);
  const { data, error } = await db.auth.getUser(token);
  if (error || !data?.user) throw new AppError("登入已失效，請重新登入", 401);
  const { data: prof } = await db.from("rb_profiles").select("*").eq("id", data.user.id).maybeSingle();
  if (!prof) throw new AppError("找不到報帳帳號資料", 403);
  return prof;
}

async function requireAdmin(req: Request) {
  const caller = await getCaller(req);
  if (caller.role !== "admin" || caller.status !== "active") throw new AppError("需要財務部管理員權限", 403);
  return caller;
}

function canMail(p: { role: string; status: string }) {
  return p.status === "active" && ["admin", "finance", "accountant"].includes(p.role);
}

async function audit(actor: string | null, action: string, entity: string, entityId: string | null, detail: unknown) {
  await db.from("rb_audit_log").insert({ actor, action, entity, entity_id: entityId, detail });
}

// ---------------- Gmail 寄信（和露天電影院 send-emails 同一套） ----------------

function b64url(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
const enc = new TextEncoder();
const b64 = (t: string) => b64url(enc.encode(t)).replace(/-/g, "+").replace(/_/g, "/");
const encHeader = (t: string) => `=?UTF-8?B?${b64(t)}?=`;

const DEFAULT_FROM_NAME = () => env("GMAIL_FROM_NAME") || "政大學生會財務部";

function buildRaw(to: string, subject: string, body: string, replyTo: string, fromName = DEFAULT_FROM_NAME()): string {
  if (/[\r\n]/.test(to) || /[\r\n]/.test(subject) || /[\r\n]/.test(replyTo)) throw new Error("標頭含有換行字元");
  const lines = [
    `From: ${encHeader(fromName)} <${env("GMAIL_FROM")}>`,
    `To: <${to}>`,
    ...(replyTo ? [`Reply-To: <${replyTo}>`] : []),
    `Subject: ${encHeader(subject)}`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    (b64(body).match(/.{1,76}/g) ?? []).join("\r\n"),
  ];
  return b64url(enc.encode(lines.join("\r\n")));
}

function gmailReady(): boolean {
  return Boolean(env("GMAIL_CLIENT_ID") && env("GMAIL_CLIENT_SECRET") && env("GMAIL_REFRESH_TOKEN") && env("GMAIL_FROM"));
}

function gasReady(): boolean {
  return /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(env("GAS_URL")) && env("GAS_KEY").length >= 32;
}

const mailReady = () => gasReady() || gmailReady();

// Apps Script 網頁應用程式：POST 後 Google 會轉址到結果頁，fetch 會自動跟著轉址拿到 JSON
async function gasSend(to: string, subject: string, body: string, replyTo: string, fromName = DEFAULT_FROM_NAME()) {
  if (/[\r\n]/.test(to) || /[\r\n]/.test(subject)) throw new Error("標頭含有換行字元");
  const r = await fetch(env("GAS_URL"), {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify({ key: env("GAS_KEY"), to, subject, body, replyTo, name: fromName }),
    redirect: "follow",
  });
  const text = await r.text();
  let d: { ok?: boolean; error?: string };
  try {
    d = JSON.parse(text);
  } catch (_) {
    throw new Error(`GAS_AUTH:Apps Script 回應不是 JSON（${r.status}），請確認部署成「網頁應用程式」、存取權是「所有人」`);
  }
  if (!d.ok) throw new Error(d.error === "forbidden" ? "GAS_AUTH:Apps Script 金鑰不符，請確認 GAS_KEY" : `Apps Script：${d.error}`);
}

type Sender = (to: string, subject: string, body: string, replyTo: string, fromName?: string) => Promise<void>;

async function makeSender(): Promise<Sender> {
  if (gasReady()) return gasSend;
  const token = await gmailToken();
  return (to, subject, body, replyTo, fromName) => gmailSend(token, to, subject, body, replyTo, fromName);
}

async function gmailToken(): Promise<string> {
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env("GMAIL_CLIENT_ID"),
      client_secret: env("GMAIL_CLIENT_SECRET"),
      refresh_token: env("GMAIL_REFRESH_TOKEN"),
      grant_type: "refresh_token",
    }),
  });
  const d = await r.json();
  if (!r.ok) throw new Error("GMAIL_AUTH:" + (d.error_description || d.error || r.status));
  return d.access_token;
}

async function gmailSend(token: string, to: string, subject: string, body: string, replyTo: string, fromName?: string) {
  const r = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ raw: buildRaw(to, subject, body, replyTo, fromName) }),
  });
  if (!r.ok) throw new Error(`Gmail ${r.status}: ${(await r.text()).slice(0, 300)}`);
}

async function notifyDiscord(text: string) {
  const url = env("DISCORD_WEBHOOK_URL");
  if (!url) return;
  try {
    await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: text.slice(0, 1900) }),
    });
  } catch (_) { /* 通知失敗不影響寄信 */ }
}

async function financeEmail(): Promise<string> {
  const { data } = await db.from("rb_settings").select("finance_email").eq("id", 1).single();
  return data?.finance_email ?? "";
}

// 把佇列裡已核准的信寄出（每日上限由資料庫 rb_claim_emails 控制）
async function flushQueue(max: number) {
  if (!mailReady()) return { sent: 0, failed: 0, skipped: "寄信尚未設定（Apps Script 或 Gmail），信件先留在佇列" };
  const { data: batch, error } = await db.rpc("rb_claim_emails", { p_max: max });
  if (error) throw new Error(error.message);
  if (!batch?.length) return { sent: 0, failed: 0 };

  let send: Sender;
  try {
    send = await makeSender();
  } catch (e) {
    for (const m of batch) await db.rpc("rb_finish_email", { p_id: m.id, p_ok: false, p_error: String(e) });
    await notifyDiscord("⚠️【報帳系統寄信】寄信設定失效，信件暫停寄出。\n處理步驟：\n1. 打開報帳系統後台「寄信」確認失敗的信\n2. 請 Claude 協助檢查寄信設定\n3. 修好後，在寄信紀錄按「重新寄送失敗的信」");
    return { sent: 0, failed: batch.length, error: "寄信設定失效" };
  }

  const replyTo = await financeEmail();
  let sent = 0, failed = 0;
  for (const m of batch) {
    try {
      await send(m.to_email, m.subject, m.body, replyTo);
      await db.rpc("rb_finish_email", { p_id: m.id, p_ok: true, p_error: null });
      sent++;
    } catch (e) {
      await db.rpc("rb_finish_email", { p_id: m.id, p_ok: false, p_error: String(e) });
      failed++;
    }
  }
  if (failed) {
    await notifyDiscord(`⚠️【報帳系統寄信】這一輪有 ${failed} 封寄送失敗（成功 ${sent} 封）。\n處理步驟：\n1. 打開報帳系統後台「寄信」查看原因\n2. 修正後按「重新寄送失敗的信」`);
  }
  return { sent, failed };
}

async function queueStatus(id: string | null) {
  if (!id) return { status: "blocked", error: "信件沒有產生" };
  const { data } = await db.from("rb_email_queue").select("status, error").eq("id", id).single();
  return data ?? { status: "unknown", error: null };
}

// ---------------- actions ----------------

// 2026-12-27 會長決定：暫停信箱註冊。補上人機驗證後改成 true 就會恢復。現有帳號的登入、忘記密碼都不受影響。
const REGISTER_OPEN: boolean = false;

async function register(req: Request, body: Record<string, unknown>) {
  if (!REGISTER_OPEN) throw new AppError("幹部帳號不開放自行建立，請聯絡會長或你的部長開通；已經有帳號的請直接登入", 403);
  await rateLimit(req, "register");
  const fullName = cleanName(body.fullName);
  const email = cleanEmail(body.email);
  const password = checkPassword(body.password);
  const department = clean(body.department, 20);
  const position = clean(body.position, 20);
  if (!DEPARTMENTS.includes(department)) throw new AppError("請選擇部門");
  if (!validPositions(department).includes(position)) throw new AppError("請選擇正確的職位");
  if (body.consent !== true) throw new AppError("請先閱讀並同意個人資料蒐集告知");

  const { data: created, error } = await db.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { app: "nccusa-reimbursement" },
  });
  if (error || !created?.user) {
    const msg = (error?.message ?? "").toLowerCase();
    if (msg.includes("already") || msg.includes("registered") || msg.includes("exists")) {
      throw new AppError("這個 Email 已經註冊過了，請直接登入；忘記密碼可以用「忘記密碼？」重設");
    }
    if (msg.includes("password")) throw new AppError("密碼強度不足，請換一組較長的密碼");
    throw new AppError("建立帳號失敗，請稍後再試", 500);
  }

  const { error: pErr } = await db.from("rb_profiles").insert({
    id: created.user.id,
    full_name: fullName,
    email,
    department,
    position,
    can_special: position === "部長",
    status: "pending",
    role: "member",
    consent_at: new Date().toISOString(),
  });
  if (pErr) {
    await db.auth.admin.deleteUser(created.user.id);
    const m = pErr.message ?? "";
    if (m.includes("名額已滿") || m.includes("部門與職位")) throw new AppError(m);
    throw new AppError("建立帳號失敗，請稍後再試", 500);
  }
  await audit(created.user.id, "register", "rb_profiles", created.user.id, { name: fullName, department, position });
  return { ok: true };
}

async function kick(req: Request) {
  await getCaller(req);
  return { ok: true, ...(await flushQueue(10)) };
}

async function adminTest(req: Request) {
  const caller = await getCaller(req);
  if (!canMail(caller)) throw new AppError("需要財務部權限", 403);
  const to = await financeEmail();
  const { data: id } = await db.rpc("rb_enqueue_email", {
    p_key: "test", p_to: to, p_vars: { "時間": taipeiNow() }, p_record_id: null, p_priority: 1,
  });
  await audit(caller.id, "email_test", "rb_email_queue", id, null);
  const flush = await flushQueue(5);
  return { ok: true, ...flush, ...(await queueStatus(id)) };
}

async function adminSummary(req: Request) {
  const caller = await getCaller(req);
  if (!canMail(caller)) throw new AppError("需要財務部權限", 403);
  const ts = taipeiNow();
  const { data: settings } = await db.from("rb_settings").select("semester_name, finance_email").eq("id", 1).single();
  const { data: recs } = await db.from("rb_records").select("*").in("status", ["submitted", "approved", "returned", "done"])
    .order("reimbursement_date", { ascending: true }).order("arrival_time", { ascending: true }).limit(2000);
  const lines = (recs ?? []).map((r, i) =>
    `${i + 1}. [${r.reimbursement_date} ${hhmm(r.arrival_time)}] ${r.department}｜${r.submitter_name}（領錢人：${r.payee}）｜類款：${r.category_code}｜${r.account_name}｜${KIND_LABEL(r.kind, r.income_channel)}｜申請：NT$${r.amount}｜實際：${r.actual_amount !== null ? "NT$" + r.actual_amount : "未填"}｜狀態：${STATUS_LABEL[r.status] ?? r.status}`
  );
  const vars = {
    "學期": settings?.semester_name ?? "",
    "彙整時間": ts,
    "有效筆數": String(lines.length),
    "總表內容": lines.length ? lines.join("\n") : "（目前尚無有效報帳單據）",
  };
  const { data: id } = await db.rpc("rb_enqueue_email", {
    p_key: "summary", p_to: settings?.finance_email ?? "", p_vars: vars, p_record_id: null, p_priority: 1,
  });
  await audit(caller.id, "email_summary", "rb_email_queue", id, { count: lines.length });
  const flush = await flushQueue(5);
  const { data: row } = await db.from("rb_email_queue").select("*").eq("id", id).single();
  return { ok: true, ...flush, email: row };
}

async function resetRequest(req: Request, body: Record<string, unknown>) {
  await rateLimit(req, "reset-request");
  await requireHuman(req, body.captchaToken);   // 2026-12-28 加的：擋掉用程式一直觸發寄信
  const email = cleanEmail(body.email);
  const generic = { ok: true, message: "若此信箱已註冊，驗證碼已寄出，請到信箱查收（15 分鐘內有效）。" };
  const { data: prof } = await db.from("rb_profiles").select("*").eq("email", email).maybeSingle();
  if (!prof || prof.status === "disabled") return generic;

  const { data: existing } = await db.from("rb_reset_codes").select("last_sent_at").eq("user_id", prof.id).maybeSingle();
  if (existing && Date.now() - new Date(existing.last_sent_at).getTime() < 60 * 1000) {
    throw new AppError("剛剛已寄出驗證碼，請等 1 分鐘後再重新寄送", 429);
  }
  if (!mailReady()) throw new AppError("目前無法寄出驗證碼，請直接聯繫財務部協助重設密碼", 503);
  const { data: left } = await db.rpc("rb_emails_left_24h");
  if ((left ?? 0) <= 0) throw new AppError("今天的寄信額度已用完，請直接聯繫財務部協助重設密碼", 503);

  const code = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));
  await db.from("rb_reset_codes").upsert({
    user_id: prof.id,
    code_hash: await sha256(`${prof.id}:${code}`),
    expires_at: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
    attempts: 0,
    last_sent_at: new Date().toISOString(),
  });

  // 驗證碼信直接寄出，不經過排程；寄信紀錄裡只留一份把驗證碼遮掉的版本
  const { data: tpl } = await db.from("rb_email_templates").select("subject, body").eq("key", "password_reset").single();
  // 2026-12-28 會長決定：這封信以「政大學生會」寄出（帳號三個後台共用，不只報帳），回信回到學生會信箱。
  // 部門和職位一樣（例如會長）只寫一次
  const dept = String(prof.department ?? ""), pos = String(prof.position ?? "");
  const who = dept === pos || pos.includes(dept) ? pos : dept.includes(pos) ? dept : `${dept} ${pos}`;
  const render = (c: string) => (tpl?.body ?? "")
    .replaceAll("{{姓名}}", prof.full_name).replaceAll("{{部門職位}}", who)
    .replaceAll("{{部門}}", dept).replaceAll("{{職位}}", pos).replaceAll("{{驗證碼}}", c);
  const subject = tpl?.subject ?? "[政大學生會] 幹部帳號密碼重設驗證碼";
  const { data: logRow } = await db.from("rb_email_queue").insert({
    template_key: "password_reset",
    to_email: prof.email,
    subject,
    body: render("●●●●●●（已隱藏）"),
    priority: 0,
    status: "sending",
    sent_at: new Date().toISOString(),
  }).select("id").single();
  const logId = logRow?.id;
  try {
    const send = await makeSender();
    await send(prof.email, subject, render(code), "", "政大學生會");
    await db.rpc("rb_finish_email", { p_id: logId, p_ok: true, p_error: null });
  } catch (e) {
    await db.rpc("rb_finish_email", { p_id: logId, p_ok: false, p_error: String(e) });
    await db.from("rb_reset_codes").delete().eq("user_id", prof.id);
    throw new AppError("目前無法寄出驗證碼，請直接聯繫財務部協助重設密碼", 503);
  }
  return generic;
}

async function resetConfirm(req: Request, body: Record<string, unknown>) {
  await rateLimit(req, "reset-confirm");
  const email = cleanEmail(body.email);
  const code = clean(body.code, 10).replace(/\s/g, "");
  const password = checkPassword(body.newPassword);
  const { data: prof } = await db.from("rb_profiles").select("id").eq("email", email).maybeSingle();
  const { data: row } = prof
    ? await db.from("rb_reset_codes").select("*").eq("user_id", prof.id).maybeSingle()
    : { data: null };
  if (!prof || !row || new Date(row.expires_at).getTime() < Date.now()) {
    throw new AppError("驗證碼已過期或不存在，請重新寄送驗證碼");
  }
  if (row.attempts >= 5) throw new AppError("嘗試次數過多，請重新寄送驗證碼");
  if ((await sha256(`${prof.id}:${code}`)) !== row.code_hash) {
    await db.from("rb_reset_codes").update({ attempts: row.attempts + 1 }).eq("user_id", prof.id);
    throw new AppError("驗證碼不正確，請檢查信件後重試");
  }
  const { error } = await db.auth.admin.updateUserById(prof.id, { password });
  if (error) throw new AppError("密碼更新失敗，請換一組密碼再試");
  await db.from("rb_reset_codes").delete().eq("user_id", prof.id);
  await audit(prof.id, "password_reset", "rb_profiles", prof.id, null);
  return { ok: true };
}

const BAN_FOREVER = "876000h";

async function adminUserStatus(req: Request, body: Record<string, unknown>) {
  const caller = await requireAdmin(req);
  const userId = clean(body.userId, 40);
  const action = clean(body.op, 20);
  const reason = clean(body.reason, 200);
  if (/[<>]/.test(reason)) throw new AppError("原因不能包含 < 或 >");
  if (userId === caller.id) throw new AppError("不能變更自己的帳號狀態");
  const { data: target } = await db.from("rb_profiles").select("*").eq("id", userId).maybeSingle();
  if (!target) throw new AppError("找不到這位人員", 404);

  if (action === "approve") {
    if (target.status !== "pending") throw new AppError("只有審核中的帳號可以核准");
    const { error } = await db.from("rb_profiles").update({
      status: "active", approved_by: caller.id, approved_at: new Date().toISOString(),
    }).eq("id", userId);
    if (error) throw new AppError(error.message.includes("名額") ? error.message : "核准失敗，請稍後再試");
    await db.rpc("rb_enqueue_email", {
      p_key: "account_approved", p_to: target.email,
      p_vars: { "姓名": target.full_name, "部門": target.department, "職位": target.position, "網址": SITE_URL },
      p_record_id: null, p_priority: 2,
    });
    await flushQueue(5);
  } else if (action === "disable") {
    if (target.status === "disabled") throw new AppError("這個帳號已經停用");
    await db.from("rb_profiles").update({
      status: "disabled", disabled_at: new Date().toISOString(), disabled_reason: reason || null,
    }).eq("id", userId);
    await db.auth.admin.updateUserById(userId, { ban_duration: BAN_FOREVER });
  } else if (action === "enable") {
    if (target.status !== "disabled") throw new AppError("只有停用中的帳號可以重新啟用");
    const { error } = await db.from("rb_profiles").update({
      status: "active", disabled_at: null, disabled_reason: null, approved_by: caller.id, approved_at: new Date().toISOString(),
    }).eq("id", userId);
    if (error) throw new AppError(error.message.includes("名額") ? error.message + "；請先停用目前的人，或改他的職位" : "啟用失敗，請稍後再試");
    await db.auth.admin.updateUserById(userId, { ban_duration: "none" });
  } else if (action === "reject") {
    if (target.status !== "pending") throw new AppError("只有審核中的帳號可以拒絕");
    const { count } = await db.from("rb_records").select("id", { count: "exact", head: true }).eq("submitter_id", userId);
    if ((count ?? 0) > 0) throw new AppError("這個帳號已經有報帳紀錄，請改用「停用」");
    const { error } = await db.auth.admin.deleteUser(userId);
    if (error) throw new AppError("拒絕失敗，請稍後再試", 500);
  } else {
    throw new AppError("未知的操作");
  }
  await audit(caller.id, `user_${action}`, "rb_profiles", userId, {
    name: target.full_name, email: target.email, department: target.department, position: target.position, reason: reason || null,
  });
  return { ok: true };
}

// 換屆：停用所有帳號（保留自己，可選擇保留其他財務部／會計單位帳號），報帳紀錄全部保留
async function adminTermReset(req: Request, body: Record<string, unknown>) {
  const caller = await requireAdmin(req);
  if (clean(body.confirm, 10) !== "換屆") throw new AppError("請輸入「換屆」確認");
  const keepStaff = body.keepStaff === true;
  let q = db.from("rb_profiles").select("id, role").neq("id", caller.id).neq("status", "disabled");
  if (keepStaff) q = q.eq("role", "member");
  const { data: list } = await q;
  const now = new Date().toISOString();
  let n = 0;
  for (const p of list ?? []) {
    await db.from("rb_profiles").update({ status: "disabled", disabled_at: now, disabled_reason: "換屆停用" }).eq("id", p.id);
    await db.auth.admin.updateUserById(p.id, { ban_duration: BAN_FOREVER });
    n++;
  }
  await audit(caller.id, "term_reset", "rb_profiles", null, { disabled: n, keepStaff });
  return { ok: true, disabled: n };
}

async function adminSetPassword(req: Request, body: Record<string, unknown>) {
  const caller = await requireAdmin(req);
  const userId = clean(body.userId, 40);
  const password = checkPassword(body.newPassword);
  const { data: target } = await db.from("rb_profiles").select("id, full_name").eq("id", userId).maybeSingle();
  if (!target) throw new AppError("找不到這位人員", 404);
  const { error } = await db.auth.admin.updateUserById(userId, { password });
  if (error) throw new AppError("密碼更新失敗，請換一組密碼再試");
  await audit(caller.id, "admin_set_password", "rb_profiles", userId, { name: target.full_name });
  return { ok: true };
}

// ---------------- DC 報帳提醒（頻道 Webhook，不登入任何帳號、不用機器人） ----------------

const webhookUrl = () => env("DISCORD_REMIND_WEBHOOK_URL").trim(); // 和寄信失敗通知用的 DISCORD_WEBHOOK_URL 分開
const discordReady = () => /^https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/\d{15,22}\/[\w-]{20,}$/.test(webhookUrl());
type Settings = Record<string, unknown> & { discord_enabled: boolean; discord_channel: string };

const WEEK_ZH = "日一二三四五六";
function taipeiDate(offsetDays = 0) {
  return new Date(Date.now() + 8 * 3600e3 + offsetDays * 86400e3).toISOString().slice(0, 10);
}
function dayLabel(d: string) {
  const [y, m, dd] = d.split("-").map(Number);
  return `${m}/${dd}（${WEEK_ZH[new Date(Date.UTC(y, m - 1, dd)).getUTCDay()]}）`;
}
const hhmm5 = (t: unknown) => String(t ?? "").slice(0, 5);
const ntd = (n: number) => `NT$${Math.round(n).toLocaleString("en-US")}`;
// DC 會把 * _ ~ ` | > 當格式符號，名字裡有的話要跳脫
const dcEsc = (t: string) => t.replace(/([*_~`|>\\])/g, "\\$1").replace(/@/g, "@\u200b");

async function loadSettings(): Promise<Settings> {
  const { data } = await db.from("rb_settings").select("*").eq("id", 1).single();
  return data as Settings;
}

// 組提醒訊息：@ 有登記的人（財務部在後台填了 DC 編號的才會 @，沒填的只寫名字）
async function buildReminder(day: string, s: Settings) {
  const { data: rows } = await db.from("rb_records")
    .select("id, submitter_id, submitter_name, payee, arrival_time, kind, amount, status")
    .eq("reimbursement_date", day).in("status", ["submitted", "approved"]).order("arrival_time");
  if (!rows?.length) return null;
  const ids = [...new Set(rows.map((r) => r.submitter_id as string))];
  const { data: profs } = await db.from("rb_profiles").select("id, full_name, discord_id").in("id", ids);
  const byId = new Map((profs ?? []).map((p) => [p.id as string, p as { full_name: string; discord_id: string | null }]));
  const dow = new Date(`${day}T00:00:00Z`).getUTCDay();
  const special = Number(s.special_day) === dow && Number(s.regular_day) !== dow;
  // 加開的報帳日用自己的時段
  const { data: extra } = await db.from("rb_extra_dates").select("start_time, end_time").eq("day", day).maybeSingle();
  const win = extra
    ? `${hhmm5(extra.start_time)}–${hhmm5(extra.end_time)}`
    : `${hhmm5(special ? s.special_start : s.regular_start)}–${hhmm5(special ? s.special_end : s.regular_end)}`;
  const lines: string[] = [];
  const preview: string[] = [];
  const mentions: string[] = [];
  const unmatched: string[] = [];
  for (const id of ids) {
    const mine = rows.filter((r) => r.submitter_id === id);
    const p = byId.get(id);
    const name = p?.full_name ?? String(mine[0].submitter_name);
    const out = mine.filter((r) => r.kind !== "income").reduce((t, r) => t + Number(r.amount), 0);
    const inc = mine.filter((r) => r.kind === "income").reduce((t, r) => t + Number(r.amount), 0);
    const money = [out ? `支出 ${ntd(out)}` : "", inc ? `收入 ${ntd(inc)}` : ""].filter(Boolean).join("・");
    const payees = [...new Set(mine.map((r) => String(r.payee)))].filter((x) => x !== name);
    const rest = `　${hhmm5(mine[0].arrival_time)}・${mine.length} 筆（${money}）${payees.length ? `・領錢人 ${payees.map(dcEsc).join("、")}` : ""}`;
    if (p?.discord_id) { mentions.push(p.discord_id); lines.push(`<@${p.discord_id}>${rest}`); } else { unmatched.push(name); lines.push(`${dcEsc(name)}${rest}`); }
    preview.push(`${p?.discord_id ? "@" : ""}${name}${rest}`);
  }
  const head = `**報帳提醒｜明天 ${dayLabel(day)} ${win} 在會辦報帳**`;
  const tail = ["", "記得帶：系統印好的報帳單（到會辦本人簽名）、發票或收據正本（統編 03807654）。領錢的人要本人到場簽名。",
    `報帳單可以在報帳系統「我的報帳」列印：${SITE_URL}`];
  return { day, text: [head, ...lines, ...tail].join("\n"), preview: [head, ...preview, ...tail].join("\n"), mentions, unmatched };
}

// 超過 DC 一則 2000 字的上限就分段發
function splitMessage(text: string, max = 1900) {
  const parts: string[] = [];
  let cur = "";
  for (const line of text.split("\n")) {
    if (cur && (cur + "\n" + line).length > max) { parts.push(cur); cur = line; } else cur = cur ? `${cur}\n${line}` : line;
  }
  if (cur) parts.push(cur);
  return parts;
}

async function postWebhook(text: string, mentions: string[]) {
  const ids: string[] = [];
  for (const part of splitMessage(text)) {
    const res = await fetch(`${webhookUrl()}?wait=true`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: part, username: "財務部報帳提醒", allowed_mentions: { parse: [], users: mentions.slice(0, 100) } }),
    });
    const data = await res.json().catch(() => ({})) as { id?: string; message?: string };
    if (!res.ok) throw new AppError(`DC 沒有收下訊息：${data.message ?? `HTTP ${res.status}`}`, 502);
    if (data.id) ids.push(data.id);
  }
  return ids;
}

async function discordRemind(req: Request) {
  const given = req.headers.get("x-cron-secret") ?? "";
  if (!given) throw new AppError("forbidden", 403);
  const { data: ok } = await db.rpc("rb_cron_ok", { p_secret: given });
  if (ok !== true) throw new AppError("forbidden", 403);
  const s = await loadSettings();
  if (!s.discord_enabled) return { ok: true, skipped: "off" };
  if (!discordReady()) return { ok: true, skipped: "no-webhook" };
  const day = taipeiDate(1);
  const { data: done } = await db.from("rb_discord_sent").select("day").eq("day", day).maybeSingle();
  if (done) return { ok: true, skipped: "already-sent" };
  const r = await buildReminder(day, s);
  if (!r) return { ok: true, skipped: "no-records" };
  const ids = await postWebhook(r.text, r.mentions);
  await db.from("rb_discord_sent").insert({ day, message_ids: ids, mentioned: r.mentions.length, unmatched: r.unmatched });
  await audit(null, "discord_remind", "rb_discord_sent", day, { mentioned: r.mentions.length, unmatched: r.unmatched });
  return { ok: true, sent: ids.length };
}

// 後台「預覽下一次的提醒」：不發送，只回傳訊息內容和還沒填 DC 編號的人
async function adminDiscordPreview(req: Request) {
  await requireAdmin(req);
  const s = await loadSettings();
  const { data: next } = await db.from("rb_records").select("reimbursement_date")
    .gte("reimbursement_date", taipeiDate(1)).in("status", ["submitted", "approved"]).order("reimbursement_date").limit(1);
  const day = (next?.[0]?.reimbursement_date as string | undefined) ?? null;
  const r = day ? await buildReminder(day, s) : null;
  return { ok: true, ready: discordReady(), enabled: s.discord_enabled, channel: s.discord_channel, day,
    text: r?.preview ?? "", mentioned: r?.mentions.length ?? 0, unmatched: r?.unmatched ?? [] };
}

// 一次性：用官方機器人（不是個人帳號）讀一次伺服器成員，照「DC 暱稱＝本名」幫大家帶入 DC 編號。
// 機器人金鑰暫時放在 Secrets 的 DISCORD_BOT_TOKEN，用完可以刪掉；平常的提醒只用 Webhook。
type Member = { nick?: string | null; user: { id: string; username: string; global_name?: string | null; bot?: boolean } };
const nameTokens = (x: string | null | undefined) =>
  String(x ?? "").split(/[\s|｜/／\-_－–—・·.,，、()（）\[\]【】「」]+/).filter(Boolean);
async function adminDiscordMatch(req: Request, body: Record<string, unknown>) {
  const caller = await requireAdmin(req);
  const token = env("DISCORD_BOT_TOKEN").trim();
  if (token.length < 40) throw new AppError("還沒放機器人金鑰（DISCORD_BOT_TOKEN）", 400);
  const s = await loadSettings();
  const guild = String(s.discord_guild_id ?? "");
  if (!/^\d{15,22}$/.test(guild)) throw new AppError("還沒設定 DC 伺服器", 400);
  const headers = { Authorization: `Bot ${token}`, "User-Agent": "NCCUSA-reimbursement (https://nccusa.tw, 1)" };
  const members: Member[] = [];
  let after = "0";
  for (let page = 0; page < 10; page++) {
    const res = await fetch(`https://discord.com/api/v10/guilds/${guild}/members?limit=1000&after=${after}`, { headers });
    const data = await res.json().catch(() => null) as Member[] | { message?: string } | null;
    if (!res.ok) {
      const msg = (data as { message?: string })?.message ?? `HTTP ${res.status}`;
      throw new AppError(res.status === 403
        ? "機器人沒有讀成員名單的權限：請到 DC 開發者後台的 Bot 頁面打開「SERVER MEMBERS INTENT」"
        : `DC 回應錯誤：${msg}`, 502);
    }
    const list = data as Member[];
    members.push(...list.filter((m) => !m.user.bot));
    if (list.length < 1000) break;
    after = list[list.length - 1].user.id;
  }
  const overwrite = body.overwrite === true;
  const { data: profs } = await db.from("rb_profiles").select("id, full_name, discord_id, status").neq("status", "disabled");
  const matched: string[] = [];
  const missing: string[] = [];
  const ambiguous: string[] = [];
  for (const p of (profs ?? []) as Array<{ id: string; full_name: string; discord_id: string | null }>) {
    if (p.discord_id && !overwrite) continue;
    const name = p.full_name.replace(/\s+/g, "");
    const names = (m: Member) => [m.nick, m.user.global_name, m.user.username];
    let hits = members.filter((m) => names(m).some((x) => x === name || nameTokens(x).includes(name)));
    if (!hits.length && name.length >= 3) hits = members.filter((m) => names(m).some((x) => String(x ?? "").replace(/\s+/g, "").includes(name)));
    const uniq = [...new Map(hits.map((m) => [m.user.id, m])).values()];
    if (uniq.length === 1) {
      await db.from("rb_profiles").update({ discord_id: uniq[0].user.id }).eq("id", p.id);
      matched.push(p.full_name);
    } else if (uniq.length > 1) ambiguous.push(p.full_name);
    else missing.push(p.full_name);
  }
  await audit(caller.id, "discord_match", "rb_profiles", null, { members: members.length, matched: matched.length, missing, ambiguous });
  return { ok: true, members: members.length, matched, missing, ambiguous };
}

// 測試訊息：確認 Webhook 發得出去（不 @ 任何人）。管理員或排程密碼才能呼叫
async function discordTest(req: Request) {
  const given = req.headers.get("x-cron-secret") ?? "";
  let ok = false;
  if (given) ok = (await db.rpc("rb_cron_ok", { p_secret: given })).data === true;
  if (!ok) await requireAdmin(req);
  if (!discordReady()) throw new AppError("還沒設定 DC Webhook", 400);
  const ids = await postWebhook([
    "**財務部報帳提醒｜測試訊息**",
    "這是報帳系統的測試訊息，確認可以發到這個頻道。",
    "之後每個報帳日的前一天晚上 8 點，會在這裡提醒有登記報帳的人：幾點到、幾筆、要帶什麼。",
  ].join("\n"), []);
  await audit(null, "discord_test", "rb_discord_sent", null, { messages: ids.length });
  return { ok: true, sent: ids.length };
}

async function cron(req: Request) {
  const given = req.headers.get("x-cron-secret") ?? "";
  if (!given) throw new AppError("forbidden", 403);
  const { data: ok } = await db.rpc("rb_cron_ok", { p_secret: given });
  if (ok !== true) throw new AppError("forbidden", 403);
  return await flushQueue(40);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    switch (clean(body.action, 40)) {
      case "register": return json(await register(req, body));
      case "kick": return json(await kick(req));
      case "admin-test-email": return json(await adminTest(req));
      case "admin-summary-email": return json(await adminSummary(req));
      case "reset-request": return json(await resetRequest(req, body));
      case "reset-confirm": return json(await resetConfirm(req, body));
      case "admin-user-status": return json(await adminUserStatus(req, body));
      case "admin-term-reset": return json(await adminTermReset(req, body));
      case "admin-set-password": return json(await adminSetPassword(req, body));
      case "cron": return json(await cron(req));
      case "discord-remind": return json(await discordRemind(req));
      case "admin-discord-preview": return json(await adminDiscordPreview(req));
      case "admin-discord-match": return json(await adminDiscordMatch(req, body));
      case "discord-test": return json(await discordTest(req));
      default: return json({ error: "未知的操作" }, 400);
    }
  } catch (e) {
    if (e instanceof AppError) return json({ error: e.message }, e.status);
    console.error(e);
    return json({ error: "系統發生錯誤，請稍後再試" }, 500);
  }
});
