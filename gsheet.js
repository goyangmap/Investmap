/* 고양현장노트 구글 시트 연동
   - 일반 자료: 담당자 본인의 구글 계정 시트와 주고받는다 (앱이 만든 파일과 직접 고른 파일만 접근)
   - 보호 자료(.enc): 서버(Apps Script)를 거쳐 좌표를 뺀 값만 기관 계정 시트로 보낸다. users 탭에서 그 자료의 권한을 받은 담당자만 쓸 수 있다 */

/* ===== 관리자 설정 ===== */
const GOOGLE_CLIENT_ID = '281868514219-tnkkq6q07pq8l0ejgvbvd6fitup38p5q.apps.googleusercontent.com';   // 구글 클라우드에서 만든 OAuth 클라이언트 ID (….apps.googleusercontent.com)
const GOOGLE_API_KEY = 'AIzaSyBlG-EBwdsukonvq2NP8S6eIyU1wZrsFVQ';     // 선택: 앱이 만들지 않은 기존 시트를 고르게 하려면 Picker API 키
const LINK_BLOCK = /빗물받이/;  // 파일명·업무명에 이 글자가 있으면 일반 연동을 막는다 (.enc만 허용)

const GSH = (() => {
  'use strict';
  const SCOPE = 'https://www.googleapis.com/auth/drive.file';
  const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets', DRIVE = 'https://www.googleapis.com/drive/v3/files';
  const ROOT = '고양현장노트', FOLDER = 'application/vnd.google-apps.folder', XL = 'application/vnd.google-apps.spreadsheet';
  const SYS = { key: '앱번호', memo: '메모', cnt: '사진수', link: '사진링크', kind: '작업구분', lat: '위도', lng: '경도', by: '수정자', at: '수정시각' };
  const PULL_MS = 180000;
  let st = null, timer = 0, busy = false, again = false, seq = 0, note = '', tok = null, okBox = false, want = null, ep = 0, runEp = 0;

  const err = (m, o) => Object.assign(new Error(m), o || {});
  const norm = v => v == null ? '' : v === true ? 'TRUE' : v === false ? 'FALSE' : String(v).replace(/\r\n?/g, '\n').trim();
  const num = v => { const s = norm(v); return s !== '' && xlIsNum(s) && String(+s) === s ? +s : s };
  const nowTxt = () => new Date().toLocaleString('sv-SE').slice(0, 16);
  const hm = t => { const d = new Date(t); return pad(d.getHours()) + ':' + pad(d.getMinutes()) };
  const put = (pid, s) => persist(() => idb.put('kv', s, 'gs:' + pid));
  const stopIf = pid => { if (S.cur !== pid || !st || ep !== runEp) throw err('', { stop: true }) };

  /* ================= 구글 계정 연결 ================= */
  try { tok = JSON.parse(sessionStorage.getItem('fn_gtok') || 'null') } catch (e) {}
  const live = () => !!(tok && tok.uid === statId() && tok.exp > Date.now() + 60000);
  const keep = t => { tok = t; try { t ? sessionStorage.setItem('fn_gtok', JSON.stringify(t)) : sessionStorage.removeItem('fn_gtok') } catch (e) {} };
  const scripts = {};
  const load = src => scripts[src] || (scripts[src] = new Promise((res, rej) => {
    const s = document.createElement('script'); s.src = src; s.async = true; s.onload = res;
    s.onerror = () => { delete scripts[src]; s.remove(); rej(err('구글 연결 도구를 받지 못했습니다. 인터넷이나 기관 방화벽을 확인하세요')) };
    document.head.appendChild(s) }));
  const GIS = 'https://accounts.google.com/gsi/client';
  const warm = () => { if (GOOGLE_CLIENT_ID && navigator.onLine) load(GIS).catch(() => {}) };   // 버튼을 누르기 전에 미리 받아 팝업이 막히지 않게 한다

  function connect(pick) {
    if (!GOOGLE_CLIENT_ID) return Promise.reject(err('관리자 설정 전입니다. 구글 클라이언트 ID가 등록되면 쓸 수 있습니다'));
    if (!(window.google && google.accounts && google.accounts.oauth2)) { warm(); return Promise.reject(err('구글 연결을 준비하는 중입니다. 잠시 뒤 다시 눌러 주세요')) }
    return new Promise((res, rej) => {
      let hint = ''; try { hint = localStorage.getItem('fn_gmail_' + statId()) || '' } catch (e) {}
      google.accounts.oauth2.initTokenClient({
        client_id: GOOGLE_CLIENT_ID, scope: SCOPE,
        callback: async r => {
          if (!r || r.error || !r.access_token) return rej(err('구글 연결을 취소했거나 허용되지 않았습니다'));
          if (!google.accounts.oauth2.hasGrantedAllScopes(r, SCOPE)) return rej(err('드라이브 파일 권한을 체크해야 연결됩니다. 다시 눌러 허용해 주세요'));
          keep({ t: r.access_token, exp: Date.now() + (+r.expires_in || 3600) * 1000, uid: statId(), mail: '' });
          try { const a = await api('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)');
            keep(Object.assign(tok, { mail: (a.user && a.user.emailAddress) || '' })); localStorage.setItem('fn_gmail_' + statId(), tok.mail) } catch (e) {}
          res() },
        error_callback: e => rej(err(e && e.type === 'popup_failed_to_open' ? '팝업이 막혀 있습니다. 브라우저에서 이 앱의 팝업을 허용해 주세요' : '구글 연결 창이 닫혔습니다'))
      }).requestAccessToken(pick ? { prompt: 'select_account' } : Object.assign({ prompt: '' }, hint ? { login_hint: hint } : {})) }) }

  async function api(url, method, body, type) {
    if (!live()) throw err('구글 연결이 필요합니다', { auth: true });
    let r; try { r = await fetch(url, { method: method || 'GET', headers: Object.assign({ Authorization: 'Bearer ' + tok.t }, body ? { 'Content-Type': type || 'application/json' } : {}),
      body: body ? (type ? body : JSON.stringify(body)) : undefined }) } catch (e) { throw err('인터넷 연결을 확인하세요', { net: true }) }
    if (r.status === 401) { keep(null); throw err('구글 연결이 끝났습니다', { auth: true }) }
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { const m = (d.error && d.error.message) || r.status;
      throw err(r.status === 404 ? '구글 시트를 찾을 수 없습니다. 시트가 삭제됐거나 다른 계정으로 연결했습니다' : r.status === 429 ? '구글 사용량이 많아 잠시 뒤 다시 보냅니다' : '구글 오류: ' + m, { code: r.status }) }
    return d }

  /* ================= 시트 읽기·쓰기 도구 ================= */
  const enc = encodeURIComponent, rng = (t, a) => `'${t.replace(/'/g, "''")}'!${a}`;
  const col = xlCol0 => xlCol(xlCol0);
  const readAll = async (id, title) => (await api(`${SHEETS}/${id}/values/${enc(rng(title, 'A1:ZZZ'))}?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING`)).values || [];
  const writeAll = async (id, data) => { for (let k = 0; k < data.length; k += 400) await api(`${SHEETS}/${id}/values:batchUpdate`, 'POST', { valueInputOption: 'RAW', data: data.slice(k, k + 400) }) };
  async function tabOf(id, gid) {
    const m = await api(`${SHEETS}/${id}?fields=spreadsheetUrl,properties.title,sheets.properties`);
    const p = (m.sheets || []).map(s => s.properties).find(p => gid == null || p.sheetId === gid);
    if (!p) throw err('연결한 시트 탭을 찾을 수 없습니다'); return { p, url: m.spreadsheetUrl, name: m.properties.title } }
  const headOf = rows => (rows[0] || []).map(norm);
  /* 원본 엑셀에 같은 이름의 열이 있으면 앱이 쓰는 열은 '앱_' 을 붙여 따로 둔다 */
  function sysOf(H) {
    const at = n => H.includes('앱_' + n) ? '앱_' + n : H.includes(n) ? n : null, o = {};
    if (!at(SYS.key)) return null;
    for (const k in SYS) o[k] = at(SYS[k]); return o }
  const sysNew = fields => { const o = {}; for (const k in SYS) o[k] = fields.includes(SYS[k]) ? '앱_' + SYS[k] : SYS[k]; return o };
  const q = s => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  async function folder(name, parent) {
    const f = await api(`${DRIVE}?fields=files(id)&q=${enc(`name='${q(name)}' and mimeType='${FOLDER}' and trashed=false and '${parent || 'root'}' in parents`)}`);
    if (f.files && f.files.length) return f.files[0].id;
    return (await api(`${DRIVE}?fields=id`, 'POST', { name, mimeType: FOLDER, parents: [parent || 'root'] })).id }

  /* ================= 값 비교 기준(마지막으로 맞춘 값) ================= */
  const ll = p => p.lat.toFixed(7) + ',' + p.lng.toFixed(7);
  const defOf = (f, k) => k[0] === 'a' ? (f.added ? '' : norm(origOf(f, k.slice(2)))) : k === 'k' ? (f.added ? '' : '변동없음') : k === 'll' ? (f.added ? '' : ll(f.orig || f)) : '';
  const baseOf = (f, k) => { const b = st.base[f.gk]; return b && hasOwn(b, k) ? b[k] : defOf(f, k) };
  function setBase(f, k, v) { const b = st.base[f.gk] || (st.base[f.gk] = {}); if (v === defOf(f, k)) delete b[k]; else b[k] = v; if (!Object.keys(b).length) delete st.base[f.gk] }
  const locOf = (f, k) => k === 'm' ? norm(memoOf(f.i)) : k[0] === 'u' ? norm(uvOf(f.i)[k.slice(2)]) : norm(valOf(f, k.slice(2)));
  const allFields = L => { const o = [...(L.fields || [])]; L.features.forEach(f => Object.keys(f.attrs || {}).forEach(k => { if (!o.includes(k)) o.push(k) })); return o };
  function putRec(f, patch) { const o = S.recs.get(f.i) || {}, r = Object.assign({}, o, { key: S.cur + ':' + f.i, proj: S.cur, pid: f.i, memo: o.memo || '' }, patch); S.recs.set(f.i, r); return persist(() => idb.put('rec2', r)) }
  /* 시트에서 바뀐 값을 앱에 넣는다. 원본(f.attrs)은 두고 수정값(edits)으로 겹친다 */
  function take(f, k, v) {
    if (k === 'm') putRec(f, { memo: v });
    else if (k[0] === 'u') { const uv = Object.assign({}, uvOf(f.i)); if (v) uv[k.slice(2)] = v; else delete uv[k.slice(2)]; putRec(f, { uv }) }
    else { const n = k.slice(2);
      if (f.added) f.attrs[n] = v;
      else { const e = Object.assign({}, editsOf(f.i)); if (v === norm(origOf(f, n))) delete e[n]; else e[n] = v; putRec(f, { edits: e, editedAt: Date.now() }) }
      syncNameAddr(f, [n]) }
    setBase(f, k, v) }

  /* ================= 사진 올리기 (일반) ================= */
  async function photos(pid) {
    const list = []; S.layer.features.forEach(f => (S.media.get(f.i) || []).forEach(m => { if (!(st.media[m.id] || {}).link) list.push([f, m]) }));
    if (!list.length) return 0;
    if (!st.pdir) { const r = await folder(ROOT); stopIf(pid); st.pdir = await folder(safeName(st.title) + '_사진', r); stopIf(pid); await put(pid, st) }
    let n = 0;
    for (const [f, m] of list) {
      note = `사진 올리는 중 ${++n}/${list.length}`; bar();
      let d = null;
      if (st.media[m.id]) { const o = await api(`${DRIVE}?fields=files(id,webViewLink)&q=${enc(`appProperties has { key='mid' and value='${m.id}' } and trashed=false`)}`); d = (o.files || [])[0] }   // 지난번에 응답만 못 받은 사진
      if (!d) {
        st.media[m.id] = { key: f.gk }; await put(pid, st);
        const b = await shrink(m.blob, 1600, .8), bd = 'fn' + uid();   // 다시 저장하므로 사진 속 촬영 위치는 남지 않는다
        const body = new Blob([`--${bd}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`, JSON.stringify({ name: `${f.gk}_${m.kind === 'draw' ? '그림' : '사진'}_${m.id}.jpg`, parents: [st.pdir], appProperties: { mid: m.id } }),
          `\r\n--${bd}\r\nContent-Type: image/jpeg\r\n\r\n`, b, `\r\n--${bd}--`]);
        d = await api('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink', 'POST', body, 'multipart/related; boundary=' + bd) }
      stopIf(pid);
      if (!findMedia(m.id)) { st.rm.push({ key: f.gk, link: d.webViewLink, fid: d.id }); delete st.media[m.id] }
      else st.media[m.id] = { key: f.gk, link: d.webViewLink, fid: d.id };
      await put(pid, st) }
    return n }

  /* ================= 새 시트 만들기 ================= */
  async function create() {
    const pid = S.cur, L = S.layer, m = curMeta();
    if (!L || !L.features.length) throw err('먼저 조사점을 불러오세요');
    if (L.secure) throw err('보호 자료는 제한 연동만 쓸 수 있습니다');
    if (LINK_BLOCK.test(L.name) || LINK_BLOCK.test(m.name)) throw err('이 자료는 .enc 보호 파일로만 연동할 수 있습니다');
    saveMemoNow(); await flushLayer();
    if (!st || st.mode !== 'g') st = { mode: 'g', title: m.name, base: {}, media: {}, rm: [], gone: [], ucol: {}, conf: [], ready: false };
    runEp = ep; busy = true; note = '구글 시트 만드는 중…'; bar();
    try {
      const F = allFields(L), sys = sysNew([...F, ...userFields(L).map(u => u.name)]), us = userFields(L);
      const H = [sys.key, ...F, ...us.map(u => u.name), sys.memo, sys.cnt, sys.link, sys.kind, sys.lat, sys.lng, sys.by, sys.at];
      if (!st.id) {
        L.features.forEach(f => { f.gk = 'A-' + pad(f.i + 1, 4); f.gs = 0 }); L.fields = F;
        const d = await api(SHEETS, 'POST', { properties: { title: m.name, locale: 'ko_KR', timeZone: 'Asia/Seoul' }, sheets: [{ properties: { sheetId: 0, title: '조사점', gridProperties: { rowCount: L.features.length + 100, columnCount: H.length + 10, frozenRowCount: 1 } } }] });
        stopIf(pid); Object.assign(st, { id: d.spreadsheetId, gid: 0, url: d.spreadsheetUrl, mail: tok.mail }); await put(pid, st); await persist(() => putLayer(pid, L)) }
      if (!st.moved) { const dir = await folder(ROOT), o = await api(`${DRIVE}/${st.id}?fields=parents`); await api(`${DRIVE}/${st.id}?addParents=${dir}&removeParents=${(o.parents || []).filter(x => x !== dir).join(',')}&fields=id`, 'PATCH', { appProperties: { fn: 'sheet' } }); stopIf(pid); st.moved = true; await put(pid, st) }
      const { p } = await tabOf(st.id, st.gid), snap = L.features.map(f => ({ f, a: F.map(k => norm(valOf(f, k))), u: us.map(u => norm(uvOf(f.i)[u.id])), m: norm(memoOf(f.i)), k: kindOf(f), l: ll(f) }));
      const rows = [H, ...snap.map(o => [o.f.gk, ...o.a.map(num), ...o.u.map(num), o.m, 0, '', o.k, +o.f.lat.toFixed(7), +o.f.lng.toFixed(7), '', ''])];
      for (let k = 0; k < rows.length; k += 2000) { note = `시트에 쓰는 중 ${Math.min(k + 2000, rows.length) - 1}/${rows.length - 1}`; bar();
        await writeAll(st.id, [{ range: rng(p.title, 'A' + (k + 1)), values: rows.slice(k, k + 2000) }]); stopIf(pid) }
      snap.forEach(o => { o.f.gs = 1; F.forEach((k, j) => setBase(o.f, 'a:' + k, o.a[j])); us.forEach((u, j) => setBase(o.f, 'u:' + u.id, o.u[j])); setBase(o.f, 'm', o.m); setBase(o.f, 'k', o.k); setBase(o.f, 'll', o.l) });
      us.forEach(u => st.ucol[u.id] = u.name);
      st.ready = true; st.last = Date.now(); m.link = 'g'; await put(pid, st); await persist(async () => { await putLayer(pid, L); await idb.put('proj', m) });
    } finally { busy = false; note = ''; bar() }
    toast('구글 시트를 만들고 연결했습니다', 3600); touch(0) }

  /* ================= 맞추기 (양방향) ================= */
  async function syncG() {
    const pid = S.cur, L = S.layer; let redo = false;
    if (!st.ready) { busy = false; return create() }
    const ta = $('#memo'); if (S.sel != null && ta && ta.value !== memoOf(S.sel)) saveMemoOnly();
    await flushLayer(); stopIf(pid);
    L.features.forEach(f => { if (!f.gk) { f.gk = 'N-' + uid().slice(-9).toUpperCase(); f.gs = 0 } });
    await persist(() => putLayer(pid, L));   // 앱번호를 먼저 저장해 두어, 중간에 끊겨도 같은 점이 두 번 추가되지 않게 한다
    await photos(pid); stopIf(pid);
    note = '시트와 맞추는 중…'; bar();
    const { p, url } = await tabOf(st.id, st.gid); stopIf(pid); st.url = url;
    let rows = await readAll(st.id, p.title); stopIf(pid);
    const H = headOf(rows), sys = sysOf(H);
    if (!sys) throw err("시트에서 '앱번호' 열을 찾을 수 없습니다. 열 이름을 되돌려 주세요");
    const us = userFields(L), head = [], names = Object.values(sys).filter(Boolean);
    /* 없는 열은 끝에 붙이고, 앱에서 이름을 바꾼 항목은 열 제목도 바꾼다 */
    const addCol = n => { H.push(n); head.push([H.length - 1, n]) };
    for (const k in SYS) if (!sys[k]) { sys[k] = H.includes(SYS[k]) || L.fields.includes(SYS[k]) ? '앱_' + SYS[k] : SYS[k]; addCol(sys[k]); names.push(sys[k]) }
    us.forEach(u => { const o = st.ucol[u.id];
      if (o && o !== u.name && H.includes(o) && !H.includes(u.name)) { const c = H.indexOf(o); H[c] = u.name; head.push([c, u.name]) }
      else if (!H.includes(u.name)) addCol(u.name);
      st.ucol[u.id] = u.name });
    if (head.length) {
      const need = H.length - p.gridProperties.columnCount;
      if (need > 0) await api(`${SHEETS}/${st.id}:batchUpdate`, 'POST', { requests: [{ appendDimension: { sheetId: p.sheetId, dimension: 'COLUMNS', length: need } }] });
      await writeAll(st.id, head.map(([c, n]) => ({ range: rng(p.title, col(c) + '1'), values: [[n]] }))); stopIf(pid) }
    const ucols = us.map(u => u.name), ix = {}; H.forEach((h, c) => { if (h && !hasOwn(ix, h)) ix[h] = c });
    let layDirty = false;
    H.forEach(h => { if (h && !L.fields.includes(h) && !names.includes(h) && !ucols.includes(h) && !Object.values(st.ucol).includes(h)) { L.fields.push(h); layDirty = true } });
    const keys = [...L.fields.filter(k => hasOwn(ix, k) && !names.includes(k)).map(k => ['a:' + k, ix[k]]), ...us.map(u => ['u:' + u.id, ix[u.name]]), ['m', ix[sys.memo]]];
    const map = new Map(); for (let r = 1; r < rows.length; r++) { const k = norm(rows[r][ix[sys.key]]); if (k && !map.has(k)) map.set(k, r) }
    const data = [], done = [], append = [], seen = new Set(), conf = []; let miss = 0, noLoc = 0, pulled = 0; const rm0 = [...st.rm], gone0 = [...st.gone];
    const cell = (r, c, v) => data.push({ range: rng(p.title, col(c) + (r + 1)), values: [[v]] });
    const editing = f => S.sel === f.i && (S.ae || $('#sheet').contains(document.activeElement));
    const linksOf = (f, had) => { const rm = rm0.filter(x => x.key === f.gk).map(x => x.link), own = (S.media.get(f.i) || []).map(m => (st.media[m.id] || {}).link).filter(Boolean);
      return [...new Set([...had.filter(x => !rm.includes(x)), ...own])] };

    for (const f of L.features) {
      seen.add(f.gk); const r = map.get(f.gk);
      if (r == null) { if (f.gs) miss++; else append.push(f); continue }
      if (!f.gs) { f.gs = 1; layDirty = true }
      let ch = false; const R = rows[r], k0 = kindOf(f) === baseOf(f, 'k');
      for (const [k, c] of keys) {
        const rv = norm(R[c]), lv = locOf(f, k), bv = baseOf(f, k);
        if (rv === lv) { if (bv !== lv) setBase(f, k, lv); continue }
        if (rv === bv) { cell(r, c, num(lv)); done.push(() => setBase(f, k, lv)); ch = true }
        else if (lv === bv) { if (editing(f)) { redo = true; continue } take(f, k, rv); pulled++ }
        else conf.push({ gk: f.gk, k, r: rv }) }
      const kd = kindOf(f), pos = ll(f);
      if (k0 && kd !== baseOf(f, 'k')) setBase(f, 'k', kd);   // 시트에서 받아 와서 바뀐 구분은 되돌려 보내지 않는다
      else if (kd !== baseOf(f, 'k')) { if (norm(R[ix[sys.kind]]) !== '신규' || kd === '삭제') cell(r, ix[sys.kind], kd); done.push(() => setBase(f, 'k', kd)); ch = true }
      if (pos !== baseOf(f, 'll')) { cell(r, ix[sys.lat], +f.lat.toFixed(7)); cell(r, ix[sys.lng], +f.lng.toFixed(7)); if (baseOf(f, 'll')) ch = true; done.push(() => setBase(f, 'll', pos)) }
      const had = norm(R[ix[sys.link]]).split(/\s+/).filter(Boolean), lk = linksOf(f, had);
      if (lk.length !== had.length || lk.some((x, i) => x !== had[i])) { cell(r, ix[sys.link], lk.join('\n')); cell(r, ix[sys.cnt], lk.length); ch = true }
      if (ch) { cell(r, ix[sys.by], statId()); cell(r, ix[sys.at], nowTxt()) } }
    for (const k of gone0) { const r = map.get(k); if (r != null) { cell(r, ix[sys.kind], '삭제'); cell(r, ix[sys.by], statId()); cell(r, ix[sys.at], nowTxt()) } }

    /* 다른 폰이나 사무실에서 추가한 줄: 위도·경도가 있으면 지도에 점으로 넣는다 */
    for (let r = 1; r < rows.length; r++) {
      const R = rows[r]; let k = norm(R[ix[sys.key]]);
      if (!R.some(v => norm(v)) || (k && (seen.has(k) || map.get(k) !== r || st.gone.includes(k))) || norm(R[ix[sys.kind]]) === '삭제') continue;
      const lat = parseNum(R[ix[sys.lat]]), lng = parseNum(R[ix[sys.lng]]);
      if (!(lat > 32 && lat < 40 && lng > 123 && lng < 133)) { noLoc++; continue }
      if (!k) { k = 'N-' + uid().slice(-9).toUpperCase(); cell(r, ix[sys.key], k) }
      const f = { i: nextIdx(L), name: '', addr: '', attrs: {}, added: true, createdAt: Date.now(), gk: k, gs: 1 }; L.nextI = f.i + 1;
      setPos(f, lng, lat, L.epsg); L.features.push(f);
      for (const [n, c] of keys) { const v = norm(R[c]); if (v || n[0] === 'a') take(f, n, v) }
      f.name = (L.nameField && f.attrs[L.nameField]) || '지점 ' + (f.i + 1); f.addr = (L.addrField && f.attrs[L.addrField]) || '';
      setBase(f, 'k', norm(R[ix[sys.kind]])); setBase(f, 'll', ll(f)); layDirty = true; pulled++ }

    st.conf = conf; if (layDirty || pulled) await persist(() => putLayer(pid, L));
    await put(pid, st);
    if (data.length) { await writeAll(st.id, data); stopIf(pid); done.forEach(fn => fn()); await put(pid, st) }
    if (append.length) {
      const snap = append.map(f => { const v = {}; keys.forEach(([k]) => v[k] = locOf(f, k)); return { f, v, kd: kindOf(f), pos: ll(f), lk: linksOf(f, []) } });
      for (let n = 0; n < snap.length; n += 1000) {
        const part = snap.slice(n, n + 1000);
        await api(`${SHEETS}/${st.id}/values/${enc(rng(p.title, 'A1'))}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, 'POST', { values: part.map(o => {
          const row = new Array(H.length).fill(''); keys.forEach(([k, c]) => row[c] = num(o.v[k]));
          row[ix[sys.key]] = o.f.gk; row[ix[sys.kind]] = o.kd; row[ix[sys.lat]] = +o.f.lat.toFixed(7); row[ix[sys.lng]] = +o.f.lng.toFixed(7); row[ix[sys.link]] = o.lk.join('\n'); row[ix[sys.cnt]] = o.lk.length; row[ix[sys.by]] = statId(); row[ix[sys.at]] = nowTxt(); return row }) });
        stopIf(pid);
        part.forEach(o => { o.f.gs = 1; keys.forEach(([k]) => setBase(o.f, k, o.v[k])); setBase(o.f, 'k', o.kd); setBase(o.f, 'll', o.pos) });
        await persist(() => putLayer(pid, L)); await put(pid, st) } }
    const trash = rm0; st.rm = st.rm.filter(x => !rm0.includes(x)); st.gone = st.gone.filter(x => !gone0.includes(x)); st.miss = miss; st.noLoc = noLoc;
    for (const x of trash) if (x.fid) await api(`${DRIVE}/${x.fid}`, 'PATCH', { trashed: true }).catch(() => {});   // 앱에서 지운 사진은 드라이브 휴지통으로
    stopIf(pid);
    if (pulled) { refreshAll(); if (S.sel != null && !S.ae && !$('#sheet').contains(document.activeElement)) renderSheet(); const pm = curMeta(); pm.count = L.features.length; await persist(() => idb.put('proj', pm)) }
    return redo }

  /* ================= 기존 시트 연결 ================= */
  async function openSheet(id) {
    if (!$('#impBody')) return; $('#impBody').innerHTML = '<p class="muted">시트를 읽는 중…</p>';
    try {
      const t = await tabOf(id), rows = await readAll(id, t.p.title);
      if (LINK_BLOCK.test(t.name)) throw err('이 자료는 .enc 보호 파일로만 연동할 수 있습니다');
      const I = tableFrom(rows.map(r => r.map(norm)), t.name), hi = rows.findIndex(r => r.some(v => norm(v)));
      if (hi !== 0) throw err('시트의 첫 줄이 열 이름이어야 합니다');
      const sys = sysOf(I.headers);
      if (sys && sys.lat && sys.lng) { I.mode = 'll'; I.latF = sys.lat; I.lngF = sys.lng }
      I.link = true; I.gsrc = { id, gid: t.p.sheetId, url: t.url, title: t.name, H: headOf(rows), n: rows.length, cols: t.p.gridProperties.columnCount, tab: t.p.title };
      IMP = I; renderTbl()
    } catch (e) { IMP = null; const b = $('#impBody'); if (b) b.innerHTML = `<p class="err">${esc(e.message)}</p>` } }
  async function linkExisting(I) {
    const pid = S.cur, L = S.layer, m = curMeta(), G = I.gsrc, H = G.H, had = sysOf(H), names = had ? Object.values(had).filter(Boolean) : [];
    runEp = ep; busy = true; note = '시트 연결하는 중…'; bar();
    try {
      const keyCol = new Array(G.n).fill(null);
      st = { mode: 'g', id: G.id, gid: G.gid, url: G.url, title: G.title, mail: tok && tok.mail, moved: true, base: {}, media: {}, rm: [], gone: [], ucol: {}, conf: [], ready: false };
      const drop = [];
      for (const f of L.features) {
        const row = I.rowNo[f.ri]; f.gk = had ? norm(f.attrs[had.key]) : ''; const isNew = !f.gk; if (isNew) f.gk = 'A-' + pad(row, 4) + '-' + uid().slice(-4).toUpperCase();
        if (isNew) keyCol[row - 1] = f.gk;
        if (had) { if (norm(f.attrs[had.kind]) === '삭제') drop.push(f); const mm = had.memo ? norm(f.attrs[had.memo]) : ''; if (mm) { await putRec(f, { memo: mm }); setBase(f, 'm', mm); setBase(f, 'k', kindOf(f)) }
          names.forEach(n => delete f.attrs[n]) }
        f.gs = 1; delete f.ri; setBase(f, 'll', had && had.lat ? ll(f) : '') }
      L.features = L.features.filter(f => !drop.includes(f)); L.fields = L.fields.filter(n => !names.includes(n));
      if (names.includes(L.nameField)) L.nameField = ''; if (names.includes(L.addrField)) L.addrField = '';
      st.gone = drop.map(f => f.gk);
      let c = had ? H.indexOf(had.key) : H.length;
      if (!had) { if (c + 1 > G.cols) await api(`${SHEETS}/${st.id}:batchUpdate`, 'POST', { requests: [{ appendDimension: { sheetId: G.gid, dimension: 'COLUMNS', length: 10 } }] }); keyCol[0] = H.includes(SYS.key) ? '앱_' + SYS.key : SYS.key }
      const data = []; keyCol.forEach((k, r) => { if (k) { const last = data[data.length - 1]; if (last && last.end === r - 1) { last.values.push([k]); last.end = r } else data.push({ at: r, end: r, values: [[k]] }) } });
      await writeAll(st.id, data.map(d => ({ range: rng(G.tab, col(c) + (d.at + 1)), values: d.values }))); stopIf(pid);
      st.ready = true; st.last = Date.now(); m.link = 'g'; m.count = L.features.length;
      await put(pid, st); await persist(async () => { await putLayer(pid, L); await idb.put('proj', m) }); refreshAll()
    } catch (e) { if (!e.stop) { st = null; m.link = ''; await persist(async () => { await idb.del('kv', 'gs:' + pid); await idb.put('proj', m) }) } throw e }
    finally { busy = false; note = ''; bar() }
    toast('구글 시트와 연결했습니다', 3600); touch(0) }
  async function pickList() {
    if (!live()) return askConnect(pickList);
    const b = $('#impBody'); if (!b) return; b.innerHTML = '<p class="muted">내 시트를 찾는 중…</p>';
    try {
      const d = await api(`${DRIVE}?pageSize=30&orderBy=modifiedTime desc&fields=files(id,name,modifiedTime)&q=${enc(`mimeType='${XL}' and trashed=false`)}`);
      b.innerHTML = `<p style="font-weight:700;margin-top:14px">연결할 시트 고르기</p><ul class="pjlist">${(d.files || []).map(f => `<li><button class="pj" data-lk="open" data-id="${esc(f.id)}"><b>${esc(f.name)}</b><small>${fmtDate(Date.parse(f.modifiedTime))} 수정</small></button></li>`).join('') || '<li class="muted">이 앱으로 만든 시트가 없습니다.</li>'}</ul>
      ${GOOGLE_API_KEY ? '<button class="btn" style="width:100%" data-lk="picker">다른 구글 시트 찾기</button>' : '<p class="muted">이 앱으로 만들었거나 연결한 적이 있는 시트만 보입니다. 다른 시트는 엑셀로 내려받아 "파일 올려서 시트 만들기"를 쓰세요.</p>'}`;
      b.scrollIntoView({ block: 'nearest' })
    } catch (e) { b.innerHTML = `<p class="err">${esc(e.message)}</p>` } }
  async function picker() {
    try { await load('https://apis.google.com/js/api.js'); await new Promise(r => gapi.load('picker', r));
      const v = new google.picker.DocsView(google.picker.ViewId.SPREADSHEETS).setMode(google.picker.DocsViewMode.LIST);
      new google.picker.PickerBuilder().addView(v).setOAuthToken(tok.t).setDeveloperKey(GOOGLE_API_KEY).setAppId(GOOGLE_CLIENT_ID.split('-')[0]).setLocale('ko')
        .setCallback(d => { if (d.action === google.picker.Action.PICKED) openSheet(d.docs[0].id) }).build().setVisible(true)
    } catch (e) { toast(e.message, 4000) } }

  /* ================= 제한 연동 (.enc) =================
     조사 기록이 있는 곳만 보낸다. 좌표는 열 이름과 값으로 찾아 항상 막고, 주소는 관리자가 '주소차단'을 켠 자료만 막는다.
     서버도 같은 기준으로 다시 거른다. */
  const X_NAME = /좌표|위도|경도|coord|crd|^lat|^lon|^lng|latitude|longitude|^[xy]$|^[xy][_ ]|[_ ][xy]$|^(tm|utm|gps|point|pos|pt)[xy]$|동서|남북|easting|northing|geom|wkt|shape/i;
  const X_LIKE = /(?<!\d)(3[2-9]|12[3-9]|13[0-2])\.\d{4,}|(?<!\d)\d{6,7}(\.\d+)?\s*[,/ ]\s*\d{6,7}(?!\d)|^\s*\d{6,7}\.\d+\s*$/;
  const A_NAME = /주소|도로명|지번|필지|pnu|addr|adr|jibun|location|소재|위치/i, A_LIKE = /[가-힣]+\d*(동|리|로|길|\d가)\s*(산\s*)?\d+(-\d+)?(?![\d-]|[개장회건명시분초일월년m미cC㎝%]|번(?!지))/, PNU = /^\d{19}$/;
  /* 보낼 수 있는 열. 이름이 좌표가 아니어도 실제 점 위치와 같은 숫자가 든 열은 막는다 */
  function secFields(L, addrOk) {
    const F = allFields(L), pts = L.features.slice(0, 300).map(f => { const o = f.orig || f, v = [o.x, o.y];
      [5186, 5185, 5187, 5179].forEach(e => v.push(...tmForward(o.lng, o.lat, CRS[e]))); return { f, v, g: [o.lng, o.lat] } });
    return F.filter(k => !X_NAME.test(k) && (addrOk || (k !== L.addrField && !A_NAME.test(k))) && !pts.some(p => { const n = parseNum(origOf(p.f, k));
      return isFinite(n) && (p.v.some(x => Math.abs(x) > 1000 && Math.abs(x - n) < 2) || p.g.some(x => Math.abs(x - n) < 1e-4)) })) }
  const secVal = (v, addrOk) => X_LIKE.test(v) || (!addrOk && (A_LIKE.test(v) || PNU.test(v))) ? '' : v;
  let tagOf = null;
  async function secNo(f) {   // 같은 .enc 파일이면 어느 폰에서나 같은 번호가 나온다
    const L = S.layer;
    if (!tagOf || tagOf.L !== L) {
      const s = L.features.filter(x => !x.added).map(x => { const o = x.orig || x; return x.i + ':' + o.x.toFixed(2) + ',' + o.y.toFixed(2) }).join('|');
      const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))); tagOf = { L, t: [...h.slice(0, 2)].map(b => pad(b.toString(16), 2)).join('').toUpperCase() } }
    return f.added ? 'T' + tagOf.t + '-N' + (f.createdAt || 0).toString(36).toUpperCase() : 'T' + tagOf.t + '-' + pad(f.i + 1, 4) }
  const statField = () => userFields(S.layer).find(u => u.name === '상태');
  async function rs(body) {
    let r; try { r = await AUTH.api(Object.assign({ name: S.layer.secure }, body)) } catch (e) { throw err(e.message, { net: true }) }
    if (!r || !r.ok) throw err(r && r.rs ? r.error : '제한 연동을 쓸 수 없습니다. 서버에 제한 연동 코드가 있는지 관리자에게 확인하세요'); return r }
  const b64 = blob => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(blob) });
  async function startSec() {
    const pid = S.cur, L = S.layer, m = curMeta(); await rs({ action: 'rsInfo' }); stopSec(pid);
    if (!statField()) { L.userFields = userFields(L); L.userFields.push({ id: uid(), name: '상태', type: 'select', options: ['양호', '막힘', '파손', '기타'] }); await saveLayer() }
    st = { mode: 'sec', sent: {}, media: {}, rm: [], ready: true, last: Date.now() }; m.link = 'sec'; await put(pid, st); await persist(() => idb.put('proj', m));
    closeModal(); refreshAll(); toast('제한 연동을 시작했습니다. 좌표는 보내지 않습니다', 3600); touch(0) }
  const stopSec = pid => { if (S.cur !== pid) throw err('', { stop: true }) };
  async function syncSec() {
    const pid = S.cur, L = S.layer, u = statField(), rows = []; let held = 0;
    const addrOk = !!(await rs({ action: 'rsInfo' })).addr; stopIf(pid);
    const F = secFields(L, addrOk), U = userFields(L).filter(x => x !== u && !X_NAME.test(x.name) && (addrOk || !A_NAME.test(x.name)));
    const ta = $('#memo'); if (S.sel != null && ta && ta.value !== memoOf(S.sel)) saveMemoOnly();
    for (const f of L.features) {
      const r = S.recs.get(f.i), md = S.media.get(f.i) || [], old = st.sent[f.i]; if (!r && !md.length && !old) continue;
      let memo = norm(memoOf(f.i)); if (memo && !secVal(memo, addrOk)) { held++; memo = '' }
      const attrs = {}; F.forEach(k => attrs[k] = secVal(norm(valOf(f, k)), addrOk)); U.forEach(x => attrs[x.name] = secVal(norm(uvOf(f.i)[x.id]), addrOk));
      const v = { status: u ? norm(uvOf(f.i)[u.id]) : '', memo }, key = JSON.stringify([v.status, v.memo, attrs]), ph = md;
      if (!old && !v.status && !v.memo && !ph.length && !Object.keys(editsOf(f.i)).length && !hasUv(f.i)) continue;
      if (old !== key) rows.push({ i: f.i, key, d: { no: await secNo(f), status: v.status, memo: v.memo, attrs, at: new Date(Math.max((r && r.updated) || 0, (r && r.editedAt) || 0, ...ph.map(m => m.ts), 0) || Date.now()).toLocaleString('sv-SE').slice(0, 16) } }) }
    await flushLayer(); stopIf(pid);
    for (let k = 0; k < rows.length; k += 50) { const part = rows.slice(k, k + 50); note = '좌표를 뺀 값 보내는 중…'; bar();
      await rs({ action: 'rsPush', rows: part.map(x => x.d) }); stopIf(pid); part.forEach(x => st.sent[x.i] = x.key); await put(pid, st) }
    const list = []; L.features.forEach(f => mediaOf(f.i).forEach(m => { if (!st.media[m.id]) list.push([f, m]) }));
    let n = 0;
    for (const [f, m] of list) { note = `사진 보내는 중 ${++n}/${list.length}`; bar();
      const no = await secNo(f); await rs({ action: 'rsPhoto', no, mid: m.id, kind: m.kind === 'draw' ? 'draw' : 'photo', data: await b64(await shrink(m.blob, 1600, .8)) }); stopIf(pid);
      if (findMedia(m.id)) st.media[m.id] = { no }; else st.rm.push({ no, mid: m.id }); await put(pid, st) }
    while (st.rm.length) { await rs(Object.assign({ action: 'rsPhotoDel' }, st.rm[0])); stopIf(pid); st.rm.shift(); await put(pid, st) }
    st.held = held }

  /* ================= 실행 시점 ================= */
  async function run(byUser) {
    if (!st || !S.layer || S.volatile) return;
    if (busy) { again = true; return }
    if (!navigator.onLine) { st.dirty = true; bar(); if (byUser) toast('인터넷에 연결되면 자동으로 보냅니다'); return }
    if (st.mode === 'g' && !live()) { bar(); if (byUser) askConnect(() => { closeModal(); run(true) }); return }
    const pid = S.cur, s0 = seq, cur = st; runEp = ep; busy = true; st.err = ''; note = '맞추는 중…'; bar(); let redo = false;
    try {
      if (st.mode === 'g') redo = await syncG(); else await syncSec();
      if (S.cur === pid && st) { st.last = Date.now(); st.dirty = seq !== s0; await put(pid, st);
        if (byUser && !st.conf?.length) toast('시트와 맞췄습니다') }
    } catch (e) { if (!e.stop && S.cur === pid && st) { st.err = e.auth ? '' : e.message; st.dirty = true; await put(pid, st); if (byUser) toast(e.message, 4500); if (e.net || e.code === 429 || e.code >= 500) again = 'later' } else if (!e.stop) cur.dirty = true }
    busy = false; note = ''; bar();
    if (again === 'later') { again = false; clearTimeout(timer); timer = setTimeout(run, 30000) }
    else if (again || redo || (st && st.dirty && !st.err)) { again = false; if (st && (st.mode === 'sec' || live())) { clearTimeout(timer); timer = setTimeout(run, redo ? 15000 : 3000) } } }
  function touch(ms) { if (!st) return; seq++; st.dirty = true; clearTimeout(timer); timer = setTimeout(run, ms == null ? 4000 : ms); bar() }
  setInterval(() => { if (st && st.mode === 'g' && !document.hidden && navigator.onLine && live() && !busy) run() }, PULL_MS);
  addEventListener('online', () => { if (st) run() });
  addEventListener('offline', () => bar());
  document.addEventListener('visibilitychange', () => { if (!document.hidden && st && Date.now() - (st.last || 0) > 60000) run() });

  async function open(pid) {
    clearTimeout(timer); ep++; st = null; again = false; note = '';
    try { const s = await idb.get('kv', 'gs:' + pid); if (S.cur === pid && s) st = s } catch (e) {}
    bar(); if (st) { if (st.mode === 'g') warm(); timer = setTimeout(run, 1500) } }
  async function unlink() {
    if (!st) return false; const pid = S.cur, m = curMeta(); clearTimeout(timer); ep++; st = null; if (m) m.link = '';
    await persist(async () => { await idb.del('kv', 'gs:' + pid); if (m) await idb.put('proj', m) }); bar(); return true }

  /* ================= 화면 ================= */
  function bar() {
    const el = $('#gsBar'); if (!el) return;
    if (!st) { el.hidden = true; return }
    const sec = st.mode === 'sec', need = !sec && !live(), lab = sec ? '제한 연동' : '시트 연동', nc = (st.conf || []).length;
    const t = note || (st.err ? st.err : !navigator.onLine ? '인터넷 없음, 폰에 저장 중' : need ? '구글 연결이 필요합니다' : st.dirty ? '전송 대기' : st.last ? hm(st.last) + ' 반영됨' : '준비 중');
    const sub = [nc ? `값이 겹친 곳 ${nc}건` : '', st.miss ? `시트에서 지워진 줄 ${st.miss}개` : '', st.noLoc ? `위치 없는 줄 ${st.noLoc}개` : '', st.held ? `위치로 보여 보내지 않은 메모 ${st.held}개` : ''].filter(Boolean).join(' · ');
    el.hidden = false; el.classList.toggle('bad', !!(st.err || need || nc));
    el.innerHTML = `<div class="gt"><b>${lab}</b> ${esc(t)}${sub ? `<small>${sub}</small>` : ''}</div>${nc ? '<button data-lk="conf">확인</button>' : ''}${need && !note ? '<button data-lk="reconnect">연결</button>' : ''}${!sec && st.url && !nc ? '<button data-lk="sheet">시트 열기</button>' : ''}${note || need ? '' : '<button data-lk="sync">새로고침</button>'}` }

  const CHECK = '공개제한 자료와 개인정보가 없는 자료입니다.';
  const chk = () => `<label class="chk lkchk"><input type="checkbox" id="lkOk" ${okBox ? 'checked' : ''}> ${CHECK}</label>`;
  const acct = () => !GOOGLE_CLIENT_ID ? '<p class="warn">일반 파일 연동은 관리자 설정이 끝난 뒤 쓸 수 있습니다.</p>'
    : `<div class="lkacc"><span>${live() ? '연결됨: ' + esc(tok.mail || '구글 계정') : '구글 계정이 아직 연결되지 않았습니다'}</span><button class="btn sm" data-lk="${live() ? 'switch' : 'connect'}">${live() ? '계정 변경' : '구글 계정으로 연결'}</button></div>`;
  function card() {
    okBox = false; warm();
    return `<div class="lkcard on"><h3>구글 시트 연동</h3><p class="muted">고친 값, 메모, 사진이 구글 시트에 반영됩니다. 보호 파일(.enc)은 자동으로 제한 연동됩니다.</p>
      <div id="lkAcct">${acct()}</div>${chk()}
      <button class="btn ok" style="width:100%" data-lk="file">파일 올려서 시트 만들기</button>
      ${GOOGLE_CLIENT_ID ? '<button class="btn" style="width:100%;margin-top:8px" data-lk="list">이미 있는 구글 시트 고르기</button>' : ''}</div>` }
  function askConnect(next) {
    want = next; warm();
    openModal(`<div class="dlg"><h2>구글 계정 연결</h2><p class="muted">시트 연동에 필요합니다. 비밀번호는 구글 화면에서만 입력하고, 이 앱에는 저장되지 않습니다.</p>
      <ul class="lkperm"><li><b>가능</b> 이 앱이 만든 시트와 사진 저장</li><li><b>가능</b> 내가 직접 고른 시트 열기</li><li><b class="no">불가</b> 다른 드라이브 파일, 메일, 연락처 보기</li></ul>
      <p class="err" id="lkMsg"></p><button class="btn ok" style="width:100%" data-lk="connectGo">구글 계정으로 연결</button>
      <div class="row"><button class="btn" data-act="close">나중에 하기</button></div></div>`) }
  function openStart() {
    if (!S.layer || !S.layer.features.length) return toast('먼저 조사점을 불러오세요');
    if (S.layer.secure) return openSec(); okBox = false;
    openModal(`<div class="dlg"><h2>시트 연동으로 전환</h2><p class="muted">'${esc(curMeta().name)}' 업무로 구글 시트를 새로 만들고, 지금까지의 기록과 사진을 올립니다. 폰의 기록은 그대로 남습니다.</p>
      <div id="lkAcct">${acct()}</div>${chk()}<div class="row"><button class="btn" data-act="projects">취소</button><button class="btn ok" data-lk="start">시트 만들고 시작</button></div></div>`); warm() }
  function openSec() {
    const r = (a, b, c) => `<li><span>${a}</span><b class="${c}">${b}</b></li>`;
    openModal(`<div class="dlg"><h2>${esc(S.layer.secure)} 제한 연동</h2><p class="muted">이 자료의 권한을 받은 담당자만 쓸 수 있고, 권한이 끝나면 연동도 멈춥니다.</p>
      <div class="lkcard"><h3>시트로 보내는 값</h3><ul class="lkrows">${r('관리번호, 시설 속성', '보냄', '')}${r('주소, 지번', '보냄', '')}${r('상태, 메모, 조사 항목', '보냄', '')}${r('사진, 그림 메모', '위치정보 지우고 보냄', '')}</ul></div>
      <div class="lkcard no"><h3>자동 차단</h3><ul class="lkrows">${r('좌표 (위도·경도, X·Y)', '차단', 'no')}${r('사진 속 촬영 위치', '차단', 'no')}</ul></div>
      <p class="muted">조사 기록이 있는 곳만 보냅니다. 메모에 좌표로 보이는 글자가 있으면 그 메모는 보내지 않습니다. 사진 배경의 간판이나 그림에 쓴 글자는 가려지지 않으니 주의하세요.</p>
      <p class="err" id="lkMsg"></p><div class="row"><button class="btn" data-act="close">취소</button><button class="btn ok" data-lk="secGo">제한 연동 시작</button></div></div>`) }
  const labK = (f, k) => k === 'm' ? '메모' : k[0] === 'u' ? (userFields(S.layer).find(u => u.id === k.slice(2)) || {}).name || '항목' : k.slice(2);
  function openConf() {
    const L = S.layer, by = new Map(L.features.map(f => [f.gk, f]));
    openModal(`<div class="dlg"><h2>값이 겹친 곳</h2><p class="muted">앱과 시트에서 같은 칸을 서로 다르게 고쳤습니다. 남길 값을 고르세요.</p>${(st.conf || []).slice(0, 50).map((c, n) => { const f = by.get(c.gk); return f ? `<div class="lkcard"><h3>${esc(f.name)} · ${esc(labK(f, c.k))}</h3>
      <button class="btn lkv" data-lk="mine" data-n="${n}"><small>앱 값</small>${esc(locOf(f, c.k) || '(비어 있음)')}</button><button class="btn lkv" data-lk="theirs" data-n="${n}"><small>시트 값</small>${esc(c.r || '(비어 있음)')}</button></div>` : '' }).join('')}<div class="row"><button class="btn" data-act="close">닫기</button></div></div>`) }
  async function resolve(n, mine) {
    const c = st.conf[n], f = c && S.layer.features.find(x => x.gk === c.gk); if (!f) return;
    if (mine) setBase(f, c.k, c.r); else take(f, c.k, c.r);
    st.conf.splice(n, 1); await put(S.cur, st); await persist(() => putLayer(S.cur, S.layer)); refreshAll(); if (S.sel === f.i) renderSheet();
    st.conf.length ? openConf() : closeModal(); touch(500) }

  async function doConnect(b, pick, then) {
    const m = $('#lkMsg'); b.disabled = true;
    try { await connect(pick); b.disabled = false; const a = $('#lkAcct'); if (a) a.innerHTML = acct(); bar(); if (then) await then(); else toast('구글 계정을 연결했습니다') }
    catch (e) { b.disabled = false; if (m && m.isConnected) m.textContent = e.message; else toast(e.message, 4500) } }
  const guard = fn => fn().catch(e => { bar(); if (!e.stop) { if (e.auth) return askConnect(() => { closeModal(); return guard(fn) }); toast(e.message, 5000) } });
  const okd = () => { if ($('#lkOk') && $('#lkOk').checked) return true; toast('공개제한 자료와 개인정보가 없는지 확인하고 체크해 주세요', 3600); return false };
  document.addEventListener('change', e => { if (e.target.id === 'lkOk') okBox = e.target.checked });
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-lk]'); if (!b) return; const n = +b.dataset.n;
    switch (b.dataset.lk) {
      case 'connect': doConnect(b); break;
      case 'switch': doConnect(b, true); break;
      case 'connectGo': { const w = want; doConnect(b, false, w); break }
      case 'reconnect': doConnect(b, false, () => run(true)); break;
      case 'file': $('#lnkIn').click(); break;
      case 'list': if (okd()) pickList().catch(x => toast(x.message)); break;
      case 'open': openSheet(b.dataset.id); break;
      case 'picker': picker(); break;
      case 'start': if (okd()) { closeModal(); guard(create) } break;
      case 'convert': (async () => { if (b.dataset.id !== S.cur && await loadProject(b.dataset.id) === false) return; refreshAll(); fit(); openStart() })(); break;
      case 'secGo': b.disabled = true; startSec().catch(x => { b.disabled = false; const m = $('#lkMsg'); if (m) m.textContent = x.message }); break;
      case 'sync': run(true); break;
      case 'sheet': if (st && st.url) window.open(st.url, '_blank', 'noopener'); break;
      case 'conf': openConf(); break;
      case 'mine': resolve(n, true); break;
      case 'theirs': resolve(n, false); break;
      case 'unlink': if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = '한 번 더 누르면 해제'; break }
        unlink().then(() => { toast('연동을 해제했습니다. 폰 기록과 시트는 그대로 남습니다', 3600); renderProjects() }); break } });
  /* 연동용 파일 선택 */
  addEventListener('DOMContentLoaded', () => $('#lnkIn').addEventListener('change', async e => {
    const fs = [...e.target.files]; e.target.value = ''; if (!fs.length) return;
    const one = fs.length === 1 && /\.(xlsx|xlsm|xls|csv|tsv|txt)$/i.test(fs[0].name);
    if (one) await onXlsPicked(fs[0]); else await onShpPicked(fs);
    if (!IMP) return; const sec = !!IMP.g.secure;
    const bad = sec ? '' : [...fs.map(f => f.name), IMP.g.name].some(n => LINK_BLOCK.test(n)) ? '이 자료는 .enc 보호 파일로만 연동할 수 있습니다' : !GOOGLE_CLIENT_ID ? '일반 파일 연동은 관리자 설정이 끝난 뒤 쓸 수 있습니다. 지금은 "폰에 저장"으로 불러와 주세요' : !okBox ? '위의 확인란을 체크한 뒤 파일을 다시 골라 주세요' : '';
    if (bad) { IMP = null; $('#impBody').innerHTML = `<p class="err">${esc(bad)}</p>`; $('#impMerge').innerHTML = ''; $('#impGo').disabled = true; return }
    IMP.link = true; renderImp(); $('#impBody').scrollIntoView({ block: 'start' }) }));

  return {
    card, bar, open, unlink, touch: () => touch(),
    on: () => !!st,
    after(I) { if (S.layer.secure) openSec(); else guard(I.gsrc ? () => linkExisting(I) : create) },
    mediaDel(id, pid) { if (!st) return; const o = st.media[id]; if (!o) { touch(); return }
      delete st.media[id]; if (st.mode === 'sec') st.rm.push({ no: o.no, mid: id }); else if (o.link) st.rm.push({ key: o.key, link: o.link, fid: o.fid }); put(S.cur, st); touch() },
    ptGone(f) { if (st && st.mode === 'g' && f.gk && f.gs) { st.gone.push(f.gk); put(S.cur, st); touch() } },
    drop: id => idb.del('kv', 'gs:' + id),
    secNo,
    projRow: p => p.link ? `<button class="btn sm lkpj" data-lk="unlink" ${p.id === S.cur ? '' : 'hidden'}>연동 해제</button>` : p.hasLayer && !p.sample ? `<button class="btn sm lkpj" data-lk="convert" data-id="${p.id}">구글 시트 연동</button>` : '',
    badge: p => p.link === 'g' ? '<span class="lkb">시트 연동</span>' : p.link === 'sec' ? '<span class="lkb sec">제한 연동</span>' : '<span class="lkb off">폰 저장</span>',
    _t: { api, state: () => st, run, setTok: keep } };
})();
