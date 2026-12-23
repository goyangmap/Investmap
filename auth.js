/* 로그인·권한 확인. 보호 자료의 키는 메모리에만 두고 저장하지 않는다. */
const AUTH_URL = 'https://script.google.com/macros/s/AKfycbyAoJ_Gs9TjnjnCGatu9T3FG1A9BEJ-LK9lmvMSGRqi4rApjBup43qfEAFu7NwVU2V4/exec';   // ← 권한관리용 Apps Script 웹 앱(/exec) 주소

const AUTH = (() => {
  let localKey = null, done;
  const ready = new Promise(r => done = r);
  const get = k => { try { return localStorage.getItem(k) || '' } catch (e) { return '' } };
  const set = (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k) } catch (e) {} };
  let token = get('fn_token');

  const expired = () => {
    try { return !(JSON.parse(atob(token.split('.')[0].replace(/-/g, '+').replace(/_/g, '/'))).exp > Date.now()) }
    catch (e) { return true }
  };
  const call = async body => {
    if (!AUTH_URL) throw new Error('서버 주소가 설정되지 않았습니다.');
    try { return await (await fetch(AUTH_URL, { method: 'POST', body: JSON.stringify(body) })).json() }
    catch (e) { throw new Error('서버에 연결할 수 없습니다. 인터넷을 확인하세요.') }
  };
  const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const aes = s => crypto.subtle.importKey('raw', b64(s), 'AES-GCM', false, ['encrypt', 'decrypt']);
  const dec = (key, iv, data) => crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, data);

  // 보호 자료를 열 때마다 서버에서 승인·만료 여부를 다시 확인한다.
  async function keys() {
    const r = await call({ action: 'key', token });
    if (!r.ok) throw new Error(r.error);
    localKey = await aes(r.localKey);
    return aes(r.key);
  }

  function showLogin() {
    if (document.getElementById('login')) return;
    const d = document.createElement('div');
    d.id = 'login';
    d.style.cssText = 'position:fixed;inset:0;z-index:100000;background:#f2f3ef;color:#111;display:flex;align-items:center;justify-content:center';
    const css = 'display:block;width:100%;box-sizing:border-box;margin:8px 0;padding:12px;font-size:16px';
    d.innerHTML = `<form style="width:260px"><h2>고양현장노트 로그인</h2>
      <input name="uid" placeholder="아이디" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" required style="${css}">
      <input name="pw" type="password" placeholder="비밀번호" autocomplete="current-password" required style="${css}">
      <div hidden><p>처음 로그인입니다. 새 비밀번호를 정하세요.<br>(8자 이상, 영문+숫자)</p>
      <input name="pw1" type="password" placeholder="새 비밀번호" autocomplete="new-password" style="${css}">
      <input name="pw2" type="password" placeholder="새 비밀번호 확인" autocomplete="new-password" style="${css}"></div>
      <button style="${css}">로그인</button><p role="alert" style="color:#b00020"></p></form>`;
    document.body.appendChild(d);
    const form = d.querySelector('form'), msg = d.querySelector('[role=alert]'), change = form.querySelector('div');
    form.onsubmit = async e => {
      e.preventDefault();
      if (!change.hidden && form.pw1.value !== form.pw2.value) { msg.textContent = '새 비밀번호가 서로 다릅니다.'; return }
      msg.textContent = '확인 중…';
      try {
        const r = await call({ action: 'login', id: form.uid.value.trim(), password: form.pw.value,
          newPassword: change.hidden ? '' : form.pw1.value });
        if (r.change) change.hidden = false;
        if (!r.ok) throw new Error(r.error);
        token = r.token; set('fn_token', token);
        d.remove(); done();
      } catch (err) { msg.textContent = err.message }
    };
  }

  function logout() { token = ''; set('fn_token', ''); location.reload() }

  async function start() {
    if (token && !expired()) {
      try {
        const r = await call({ action: 'check', token });
        if (r.ok) return done();
      } catch (e) { return done() }          // 통신 불가: 유효시간 안에서는 일반 자료만 사용
      token = ''; set('fn_token', '');
    }
    showLogin();
  }

  document.addEventListener('visibilitychange', async () => {
    if (document.hidden || !token) return;
    if (expired()) return logout();
    try {
      const r = await call({ action: localKey ? 'key' : 'check', token });
      if (!r.ok) localKey ? location.reload() : logout();
    } catch (e) {}
  });
  addEventListener('DOMContentLoaded', start);

  return {
    ready, logout,
    async decryptFile(buf) {                 // encrypt.html 로 만든 .enc 파일
      const key = await keys();
      try { return await dec(key, buf.slice(0, 12), buf.slice(12)) }
      catch (e) { throw new Error('파일을 열 수 없습니다. 암호화한 키가 서버의 키와 다릅니다.') }
    },
    async seal(layer) {                      // 폰에 저장하기 전에 암호화
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, localKey, new TextEncoder().encode(JSON.stringify(layer)));
      return { sealed: true, iv, data };
    },
    async open(rec) {
      await keys();
      return JSON.parse(new TextDecoder().decode(await dec(localKey, rec.iv, rec.data)));
    }
  };
})();
