// 政大學生會 幹部帳號：兩步驟驗證的關卡（2026-12-28，帳號改造第 7 步）
// 四個後台（幹部入口、報帳系統、預購後台、官網後台）登入後都呼叫一次 NccusaMfaGate.check(sb)：
//   - 這個帳號沒開兩步驟驗證 → 直接通過
//   - 有開、而且這次登入還沒驗過 6 碼 → 跳出小視窗要 6 碼，對了才放行；按「登出」就登出
//   - 驗過一次以後，登入狀態會記住，不登出就不會再問
//   - 2026-12-29 會長決定：用 Google 登入的不問（Google 帳號自己有兩步驟驗證）。「記住這個瀏覽器 30 天」他沒有放行，所以密碼登入每次都問。
// 開啟和關閉在幹部入口「我的帳號」。
// 這份檔案在三個 repo 各有一份一樣的（幹部入口 assets/、報帳 assets/、預購 preorder/assets/），改一邊要三邊一起改。
(function () {
  'use strict';
  const CSS = `
#mfa-gate{position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;background:rgba(20,23,28,.55);padding:16px;font-family:"Noto Sans TC","PingFang TC","Microsoft JhengHei",system-ui,sans-serif;color:#14171C}
#mfa-gate .box{background:#F7F8F9;border-radius:16px;padding:26px 24px;width:min(400px,100%);box-shadow:0 20px 60px rgba(0,0,0,.3)}
#mfa-gate h2{margin:0 0 8px;font-size:20px;font-weight:900}
#mfa-gate p{margin:0 0 14px;font-size:15px;line-height:1.6;color:#474E5B}
#mfa-gate input{display:block;width:100%;box-sizing:border-box;height:52px;padding:0 14px;font:inherit;font-size:24px;letter-spacing:.3em;text-align:center;border:1px solid rgba(20,23,28,.28);border-radius:12px;background:#fff}
#mfa-gate input:focus{outline:0;border-color:#14171C;box-shadow:0 0 0 3px rgba(20,23,28,.14)}
#mfa-gate .err{margin:10px 0 0;padding:8px 12px;border-radius:10px;background:#FDECEA;color:#B42318;font-size:14px;font-weight:700}
#mfa-gate .acts{display:flex;gap:10px;justify-content:flex-end;margin-top:16px}
#mfa-gate button{font:inherit;font-weight:700;min-height:44px;padding:0 18px;border-radius:22px;border:0;cursor:pointer}
#mfa-gate .ok{background:#14171C;color:#EEF0F2}#mfa-gate .ok:disabled{opacity:.6}
#mfa-gate .out{background:#E3E6EA;color:#14171C}`;

  function jwtPayload(token) {
    try { return JSON.parse(atob(String(token).split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))); } catch (_) { return null; }
  }

  function ensureCss() {
    if (document.getElementById('mfa-gate-css')) return;
    const s = document.createElement('style'); s.id = 'mfa-gate-css'; s.textContent = CSS; document.head.appendChild(s);
  }

  async function check(sb) {
    let aal;
    try {
      const { data, error } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
      if (error || !data) return true;
      aal = data;
    } catch (_) { return true; }
    if (aal.nextLevel !== 'aal2' || aal.currentLevel === 'aal2') return true;
    // 這次登入是怎麼進來的：用 Google 登入（oauth）就不再問，Google 自己有兩步驟驗證
    try {
      const { data } = await sb.auth.getSession();
      const payload = data && data.session ? jwtPayload(data.session.access_token) : null;
      const methods = ((payload && payload.amr) || []).map((a) => a && a.method);
      if (methods.includes('oauth')) return true;
    } catch (_) { /* 讀不到就照常問 */ }
    let factor = null;
    try {
      const { data } = await sb.auth.mfa.listFactors();
      factor = ((data && data.totp) || []).find((f) => f.status === 'verified') || null;
    } catch (_) { return true; }
    if (!factor) return true;

    ensureCss();
    return new Promise((resolve) => {
      const el = document.createElement('div');
      el.id = 'mfa-gate';
      el.setAttribute('role', 'dialog');
      el.setAttribute('aria-modal', 'true');
      el.setAttribute('aria-labelledby', 'mfa-gate-title');
      el.innerHTML = `<form class="box">
        <h2 id="mfa-gate-title">兩步驟驗證</h2>
        <p>這個帳號有開兩步驟驗證。請打開手機的驗證器 App，輸入「政大學生會 幹部帳號」那組 6 位數。</p>
        <input id="mfa-gate-code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]*" aria-label="6 位數驗證碼">
        <p class="err" id="mfa-gate-err" hidden></p>
        <div class="acts"><button type="button" class="out" id="mfa-gate-out">登出</button><button type="submit" class="ok" id="mfa-gate-ok">確認</button></div>
      </form>`;
      document.body.appendChild(el);
      const input = el.querySelector('#mfa-gate-code'), err = el.querySelector('#mfa-gate-err'), ok = el.querySelector('#mfa-gate-ok');
      const done = (v) => { el.remove(); resolve(v); };
      input.focus();
      el.querySelector('form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const code = input.value.replace(/\D/g, '');
        if (code.length !== 6) { err.textContent = '驗證碼是 6 位數字'; err.hidden = false; input.focus(); return; }
        ok.disabled = true; err.hidden = true;
        try {
          const { error } = await sb.auth.mfa.challengeAndVerify({ factorId: factor.id, code });
          if (error) { err.textContent = /invalid|expired|not valid/i.test(error.message) ? '驗證碼不對或已過期，請看 App 上最新的那組' : error.message; err.hidden = false; input.select(); return; }
          done(true);
        } catch (e2) {
          err.textContent = '驗證失敗：' + (e2 && e2.message ? e2.message : e2); err.hidden = false;
        } finally { ok.disabled = false; }
      });
      el.querySelector('#mfa-gate-out').addEventListener('click', async () => {
        try { await sb.auth.signOut(); } catch (_) { /* ignore */ }
        done(false);
      });
    });
  }

  window.NccusaMfaGate = { check };
})();
