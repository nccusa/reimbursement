// 幹部登入的人機驗證（Cloudflare Turnstile），擋掉程式大量試密碼。2026-12-27 會長決定加的。
// 報帳系統、幹部入口（nccusa.tw/admin）、領巾後台和掃描器用同一份，改了三個 repo 都要換。
// 用法：mount(放驗證框的元素) → 登入前 await token() → 登入後 reset()（一個驗證碼只能用一次）。
// 平常不會看到驗證框，Cloudflare 覺得可疑時才會出現。
// 載不到驗證程式時 token() 回傳 undefined，照樣送出，由 Supabase 決定收不收。
// 用 Google 登入不需要這個驗證碼。
(function () {
  'use strict';
  const SITE_KEY = '0x4AAAAAAGtpyomN3JfzXVF2';   // 和領巾預購頁同一個 widget；本來就公開，不是密碼
  const SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
  const HOSTS = ['nccusa.tw'];
  let id = null, tok = '', box = null, failed = false, loading = null;

  const wanted = () => HOSTS.includes(location.hostname);
  function load() {
    if (window.turnstile) return Promise.resolve();
    if (loading) return loading;
    loading = new Promise((ok, no) => {
      const s = document.createElement('script');
      s.src = SRC; s.async = true;
      s.onload = () => ok(); s.onerror = () => { loading = null; no(new Error('blocked')); };
      document.head.appendChild(s);
    });
    return loading;
  }
  async function mount(el) {
    if (!wanted() || !el || (el === box && id !== null)) return;
    if (id !== null) { try { window.turnstile.remove(id); } catch (_) { /* 舊的已經不在畫面上 */ } }
    box = el; id = null; tok = ''; failed = false;
    try { await load(); } catch (_) { failed = true; return; }
    if (box !== el || id !== null) return;
    try {
      id = window.turnstile.render(el, {
        sitekey: SITE_KEY, action: 'staff-login', language: 'zh-tw', theme: 'light', appearance: 'interaction-only',
        callback: (t) => { tok = t; failed = false; },
        'expired-callback': () => { tok = ''; },
        'error-callback': () => { tok = ''; failed = true; return true; },
      });
    } catch (_) { failed = true; }
  }
  // 等驗證完成（最多 ms 毫秒；需要他動手勾選時，多給一點時間）
  async function token(ms) {
    if (!wanted()) return undefined;
    const end = Date.now() + (ms || 20000);
    while (!tok && !failed && Date.now() < end) await new Promise((r) => setTimeout(r, 150));
    const t = tok; tok = '';
    return t || undefined;
  }
  function reset() {
    tok = '';
    if (id === null) { const el = box; box = null; mount(el); return; }   // 上次沒載到，再試一次
    failed = false;
    try { window.turnstile.reset(id); } catch (_) { failed = true; }
  }
  const isError = (m) => /captcha/i.test(String(m || ''));
  const MSG = '人機驗證沒有通過，請再按一次登入。還是不行的話，重新整理頁面、換 Chrome 或 Safari，或改用 Google 登入。';
  window.NccusaLoginCaptcha = { mount, token, reset, isError, MSG };
})();
