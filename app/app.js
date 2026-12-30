{
const $ = id => document.getElementById(id);
const MB = 1024 * 1024, LIMIT = 32 * MB, FRAMES = 8;
const PEOPLE = { me: ['나', '#1769b0'], claude: ['Claude', '#b5602a'], muse: ['뮤즈', '#a83a6b'], gpt: ['GPT', '#1c7fc4'], gemini: ['Gemini', '#6a4bc4'], other: ['다른 AI', '#4d5b73'] };
const person = w => Object.hasOwn(PEOPLE, w) ? w : 'other';
const CHECK = '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="9" fill="currentColor"/><path d="M5.8 10.4l2.8 2.8 5.6-6" fill="none" stroke="var(--panel)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const RELAY = 'AI Room Relay';
let mcp = null;
let db, assets, sample, downloads, imgLimit = 0;
let msgs = [], seenOld = [], mats = [], openId = null, busy = false, live = null, loaded = false, matsLoaded = false;

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const blobUrl = id => /^[\w-]+$/.test(id || '') ? '/_blob/' + id : '';
const size = n => n >= 1024 * MB ? (n / 1024 / MB).toFixed(1) + 'GB' : n >= MB ? Math.round(n / MB) + 'MB' : Math.max(1, Math.round(n / 1024)) + 'KB';
const when = t => new Date(t).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const matOf = id => mats.find(m => m.id === id);
const stills = m => Array.isArray(m.stills) ? m.stills : [];

let noteT;
function say(t, stay) { clearTimeout(noteT); $('notice').textContent = t; $('notice').hidden = !t; for (const n of document.querySelectorAll('.dnote')) { n.textContent = t; n.hidden = !t; } if (t && !stay) noteT = setTimeout(() => say(''), 5000); }
const ERR = { quota_or_state: '저장 공간이 가득 찼습니다. 안 쓰는 자료를 지워 주세요.', quota_exceeded: '저장 공간이 가득 찼습니다. 오래된 자료나 대화를 지워 주세요.', rate_limited: '지금은 사용 한도에 걸렸습니다. 잠시 뒤 다시 눌러 주세요.', not_granted: '권한이 허용되지 않아 실행하지 못했습니다. 앱을 다시 열면 다시 물어봅니다.', sampling_disabled: '이 계정에서는 앱 안의 Claude를 쓸 수 없습니다.', session_expired: '로그인이 풀렸습니다. 다시 로그인해 주세요.', refused: 'Claude가 이 요청에는 답하지 않았습니다.', image_rejected: 'Claude가 읽을 수 없는 그림입니다.' };
const why = e => ERR[e?.code] || '처리하지 못했습니다. 잠시 뒤 다시 해 주세요.';

async function copy(t) {
  try { await navigator.clipboard.writeText(t); say('복사했습니다.'); }
  catch { $('mText').value = t; $('manual').showModal(); $('mText').select(); }
}

/* ---- 확인 표시: 대화에서 계산하므로 답을 지우면 표시도 사라진다 ---- */
function ticks(matId) {
  const by = {};
  for (const m of [...seenOld, ...msgs]) if (m.mat === matId && m.who !== 'me' && Logic.saidSeen(m.text)) by[person(m.who)] ??= m;
  return by;
}
function tick(text) { const t = el('span', 'tick'); t.innerHTML = CHECK; t.append(text); return t; }

/* ---- 그리기 ---- */
function drawLog() {
  const log = $('log'), end = log.scrollHeight - log.scrollTop - log.clientHeight < 120;
  log.replaceChildren();
  if (!loaded) return log.append(el('p', 'empty', '대화를 불러오는 중입니다.'));
  if (!msgs.length && !live) { const p = el('p', 'empty'); p.append(el('b', '', '아직 대화가 없습니다'), '아래에 메시지를 쓰거나, 자료방에 사진과 영상을 올려 보세요.'); return log.append(p); }
  for (const m of live ? [...msgs, live] : msgs) {
    const who = person(m.who), [name, color] = PEOPLE[who], box = el('div', who === 'me' ? 'me' : 'msg');
    if (who !== 'me') { const i = el('i', '', name[0]); i.style.setProperty('--c', color); box.append(i, el('span', 'name', name)); }
    const body = el('div'); body.style.cssText = 'display:grid;justify-items:' + (who === 'me' ? 'end' : 'start');
    if (m.mat) { const r = el('button', 'ref', matOf(m.mat)?.name || '삭제된 자료'); r.disabled = !matOf(m.mat); r.onclick = () => openMat(m.mat); body.append(r); }
    body.append(el('div', 'bub', m.text)); box.append(body);
    if (m !== live) {
      const t = el('div', 'tools');
      if (who !== 'me' && m.mat && Logic.saidSeen(m.text)) t.append(tick('자료 확인'));
      t.append(el('span', 'name', when(m.at)));
      const c = el('button', 'quiet', '복사'); c.onclick = () => copy(m.text);
      const d = el('button', 'quiet', '삭제'); twice(d, () => db.doc('messages/' + m.id).delete());
      t.append(c, d); box.append(t);
    }
    log.append(box);
  }
  if (end || live) log.scrollTop = log.scrollHeight;
}
function twice(b, run) {
  const first = b.textContent; let t;
  b.onclick = async () => {
    if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = '한 번 더 누르면 삭제'; t = setTimeout(() => { delete b.dataset.sure; b.textContent = first; }, 4000); return; }
    clearTimeout(t); delete b.dataset.sure; b.textContent = first; b.disabled = true;
    try { await run(); } catch (e) { say(why(e)); } finally { b.disabled = false; }
  };
}
function drawRoom() {
  const keep = $('mat').value;
  $('mat').replaceChildren(new Option('자료 선택 안 함', ''), ...mats.map(m => new Option(m.name, m.id)));
  $('mat').value = matOf(keep) ? keep : '';
  $('grid').replaceChildren();
  if (!mats.length) $('grid').append(el('p', 'sub', matsLoaded ? '아직 올린 자료가 없습니다.' : '자료를 불러오는 중입니다.'));
  for (const m of mats) {
    const c = el('button', 'card'), pic = el('div', 'pic', m.kind === 'photo' ? '사진' : '영상'), src = blobUrl(m.kind === 'photo' ? m.asset : stills(m)[0]);
    if (src) { const i = el('img'); i.src = src; i.alt = ''; i.loading = 'lazy'; pic.append(i); }
    if (m.kind !== 'photo') pic.append(el('span', '', m.asset || m.link ? '영상' : '링크 필요'));
    const info = el('div'); info.append(el('b', '', m.name));
    const by = Object.keys(ticks(m.id));
    info.append(by.length ? tick(by.map(w => PEOPLE[w][0]).join(', ')) : el('span', 'name', '확인 전'));
    c.append(pic, info); c.onclick = () => openMat(m.id); $('grid').append(c);
  }
  if (openId) drawDetail();
}
let mediaFor = null;
function openMat(id) { openId = id; mediaFor = null; $('dLink').value = ''; $('dLinkErr').hidden = true; drawDetail(); if (openId && !$('detail').open) { $('detail').showModal(); $('detail').scrollTop = 0; } }
function drawDetail() {
  const m = matOf(openId);
  if (!m) { openId = null; if ($('detail').open) $('detail').close(); return; }
  $('dName').textContent = m.name;
  const key = m.id + (m.asset || '') + stills(m).length;
  if (mediaFor !== key) {
    mediaFor = key; $('dMedia').replaceChildren();
    if (m.asset) { const v = el(m.kind === 'photo' ? 'img' : 'video'); v.src = blobUrl(m.asset); if (m.kind === 'photo') v.alt = m.name; else { v.controls = true; v.playsInline = true; v.preload = 'metadata'; } $('dMedia').append(v); }
    else if (stills(m)[0]) { const i = el('img'); i.src = blobUrl(stills(m)[0]); i.alt = '영상 첫 장면'; $('dMedia').append(i); }
  }
  $('dInfo').textContent = [m.size ? size(m.size) : '', when(m.at), m.kind !== 'photo' && !m.asset ? (m.link ? '원본은 아래 링크로 받습니다' : '원본이 아직 없습니다. 아래에서 링크를 만들어 주세요') : ''].filter(Boolean).join(' · ');
  const by = ticks(m.id); $('dTicks').replaceChildren();
  for (const w in by) { const d = el('div'); d.append(tick(PEOPLE[w][0] + ' 자료 확인')); d.append(el('span', 'name', '  ' + when(by[w].at) + (by[w].via ? ' · ' + by[w].via : ''))); $('dTicks').append(d); }
  if (!Object.keys(by).length) $('dTicks').append(el('span', 'name', '아직 확인한 AI가 없습니다.'));
  const see = m.kind === 'photo' ? !!m.asset : stills(m).length > 0;
  $('dClaude').disabled = busy || !see || !sample || !imgLimit;
  $('dClaudeNote').textContent = !sample || !imgLimit ? '이 화면에서는 Claude에게 그림을 보낼 수 없습니다.' : !see ? '영상 장면이 없어 앱 안의 Claude는 볼 수 없습니다. 휴대폰에 있는 영상 파일을 직접 올리면 장면을 뽑아 둡니다.' : m.kind === 'photo' ? '' : `Claude는 소리 없이 장면 ${Math.min(stills(m).length, imgLimit)}장으로 봅니다.`;
  $('dOther').textContent = m.link ? '복사한 말에 다운로드 링크가 들어갑니다. 링크를 열지 못하는 AI에는 파일을 직접 첨부하세요.' : '다운로드 링크가 없으면 파일을 저장해 그 AI에 직접 첨부하세요.';
  $('dSave').hidden = !m.asset || !downloads;
  $('dHasLink').hidden = !m.link; $('dLinkForm').hidden = !!m.link;
  if (m.link) { $('dUrl').textContent = m.link; if (/^https:\/\//.test(m.link)) $('dUrlOpen').href = m.link; else $('dUrlOpen').removeAttribute('href'); $('dUrlNote').textContent = m.direct ? '누르면 바로 받는 링크입니다. 새 창에서 한 번 열어 확인해 주세요.' : '바로 받는 링크로 바꿀 수 없는 주소라 그대로 두었습니다.'; }
}
function drawAll() { drawLog(); drawRoom(); }
function tab(room) { $('chat').hidden = room; $('room').hidden = !room; $('tabChat').setAttribute('aria-selected', !room); $('tabRoom').setAttribute('aria-selected', room); if (!room) $('log').scrollTop = $('log').scrollHeight; }

/* ---- 파일 올리기 ---- */
const canvasBlob = (src, w, h, max) => { const k = Math.min(1, max / Math.max(w, h)), c = el('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k); c.getContext('2d').drawImage(src, 0, 0, c.width, c.height); return new Promise(r => c.toBlob(r, 'image/jpeg', .85)); };
const wait = (t, name, ms) => new Promise((ok, no) => { const id = setTimeout(() => no(Error('timeout')), ms); t.addEventListener(name, () => { clearTimeout(id); ok(); }, { once: true }); t.addEventListener('error', () => { clearTimeout(id); no(Error('media')); }, { once: true }); });
async function frames(file) {
  const url = URL.createObjectURL(file), v = el('video'), out = [];
  try {
    v.muted = true; v.playsInline = true; v.preload = 'auto';
    const ready = wait(v, 'loadeddata', 20000); v.src = url; v.load(); await ready;
    if (!isFinite(v.duration) || !v.videoWidth) return out;
    for (let i = 0; i < FRAMES; i++) { const s = wait(v, 'seeked', 8000); v.currentTime = v.duration * (i + .5) / FRAMES; await s; const b = await canvasBlob(v, v.videoWidth, v.videoHeight, 960); if (b) out.push(b); }
  } catch { /* 이 휴대폰이 못 읽는 형식: 뽑힌 장면까지만 쓴다 */ }
  finally { v.removeAttribute('src'); v.load(); URL.revokeObjectURL(url); }
  return out;
}
async function addFile(f) {
  const video = f.type.startsWith('video/') || /\.(mov|mp4|webm|m4v|avi|mkv)$/i.test(f.name), ids = [];
  const row = { name: f.name || (video ? '영상' : '사진'), kind: video ? 'video' : 'photo', size: f.size, at: Date.now() };
  try {
    if (video) {
      say(row.name + ' 장면을 뽑는 중입니다.', true);
      for (const b of await frames(f)) ids.push((await assets.upload(b)).id);
      row.stills = [...ids];
      if (/^video\/(mp4|webm)$/.test(f.type) && f.size <= LIMIT) { say(row.name + ' 올리는 중입니다.', true); row.asset = (await assets.upload(f)).id; ids.push(row.asset); }
    } else {
      say(row.name + ' 올리는 중입니다.', true);
      let b = f;
      if (!/^image\/(jpeg|png|gif|webp)$/.test(f.type) || f.size > LIMIT) {
        const i = new Image(), u = URL.createObjectURL(f);
        try { i.src = u; await i.decode(); b = await canvasBlob(i, i.naturalWidth, i.naturalHeight, 4096); row.name = row.name.replace(/\.\w+$/, '') + '.jpg'; row.size = b.size; }
        catch { say(row.name + '은 이 휴대폰에서 읽을 수 없는 사진 형식입니다. JPG로 바꿔 올려 주세요.', true); return; }
        finally { URL.revokeObjectURL(u); }
      }
      row.asset = (await assets.upload(b)).id; ids.push(row.asset);
    }
    const ref = await db.collection('materials').add(row);
    say(video && !row.asset ? '장면은 저장했습니다. 원본은 다운로드 링크로 전달해 주세요.' : row.name + ' 올렸습니다.');
    if (video && !row.asset) return ref.id;
  } catch (e) {
    for (const id of ids) assets.delete(id).catch(() => {});
    say(row.name + ': ' + why(e), true);
  }
}
$('file').onchange = async () => {
  const files = [...$('file').files]; $('file').value = ''; $('pick').disabled = true; let need;
  for (const f of files) need = await addFile(f) || need;
  $('pick').disabled = false; usage();
  if (need) { for (let i = 0; i < 20 && !matOf(need); i++) await new Promise(r => setTimeout(r, 150)); openMat(need); }
};
$('pick').onclick = () => $('file').click();
$('addLink').onclick = async () => {
  $('addLink').disabled = true;
  try { const r = await db.collection('materials').add({ name: '영상 링크 ' + when(Date.now()), kind: 'video', at: Date.now(), stills: [] }); for (let i = 0; i < 20 && !matOf(r.id); i++) await new Promise(k => setTimeout(k, 150)); openMat(r.id); }
  catch (e) { say(why(e)); } finally { $('addLink').disabled = !db; }
};
async function usage() { try { const u = (await assets.list()).usage; $('usage').textContent = `저장 공간 ${size(u.bytes)} / ${size(u.maxBytes)} 사용. 32MB가 넘는 영상과 아이폰 원본(MOV)은 링크로 전달합니다.`; } catch { } }

/* ---- 대화 ---- */
async function post(who, text, mat, via) {
  const m = { who, text, at: Date.now() }; if (mat) m.mat = mat; if (via) m.via = via;
  if (who !== 'me' && mat && Logic.saidSeen(text)) m.ok = true;
  await db.collection('messages').add(m);
}
const transcript = n => msgs.slice(-n).map(m => line(m)).join('\n\n');
async function pictures(m) {
  let ids = m.kind === 'photo' ? [m.asset] : stills(m);
  if (ids.length > imgLimit) ids = Array.from({ length: imgLimit }, (_, i) => ids[Math.floor(i * ids.length / imgLimit)]);
  return Promise.all(ids.map(async id => { const r = await fetch(blobUrl(id)); if (!r.ok) throw Error('blob'); return r.blob(); }));
}
async function askClaude(prompt, mat) {
  if (busy) return say('Claude가 아직 답하는 중입니다.');
  if (!sample) return say('이 화면에서는 Claude를 부를 수 없습니다.');
  busy = true; live = { who: 'claude', text: '생각하는 중입니다.', at: Date.now(), mat: mat?.id }; drawAll();
  try {
    const opt = { cache: false, onText: ({ text }) => { live.text = text; drawLog(); } }; let via;
    if (mat) { opt.images = await pictures(mat); via = mat.kind === 'photo' ? '사진으로 확인' : `장면 ${opt.images.length}장으로 확인, 소리 제외`; }
    const r = await sample(prompt, opt);
    await post('claude', r.text + (r.truncated ? '\n(답이 길어 중간에 끊겼습니다)' : ''), mat?.id, via);
  } catch (e) { say(why(e), true); }
  finally { busy = false; live = null; drawAll(); }
}
const RELAY_ERR = { server_not_connected: 'Gemini 자동 연결이 아직 없습니다. Claude 커넥터에 “' + RELAY + '”라는 이름으로 등록해 주세요.', needs_reauth: '커넥터의 연결 암호가 맞지 않습니다. 커넥터를 다시 등록해 주세요.', server_unavailable: '중계 서버가 답하지 않습니다. 잠시 뒤 다시 눌러 주세요.', approval_required: 'Gemini 호출이 허용되지 않았습니다. 다시 눌러 허용해 주세요.', consent_required: 'Gemini 호출이 허용되지 않았습니다. 다시 눌러 허용해 주세요.', blocked_by_policy: '계정 설정에서 이 커넥터가 막혀 있습니다.', selection_required: '같은 이름의 커넥터가 여러 개입니다. 하나만 남겨 주세요.' };
async function askGemini() {
  if (busy) return say('다른 AI가 아직 답하는 중입니다.');
  if (!mcp) return say('이 화면에서는 자동 연결을 쓸 수 없습니다. Claude에 로그인해 열어 주세요.', true);
  busy = true; live = { who: 'gemini', text: '생각하는 중입니다.', at: Date.now() }; drawAll();
  try {
    const prompt = `당신은 여러 AI와 한 사람이 함께 있는 단톡방의 Gemini입니다. "Gemini" 본인의 의견만 말하고, 다른 멤버의 말을 대신 지어내지 마세요. 사진과 영상은 당신에게 보이지 않으니 보았다고 말하지 마세요. 휴대폰에서 읽기 쉽게 짧은 문단으로, 이름표와 마크다운 기호 없이 한국어로 답하세요.\n\n<대화>\n${transcript(30).slice(-50000) || '아직 대화가 없습니다. 짧게 인사해 주세요.'}\n</대화>\n\n이어서 답하세요.`;
    const r = await mcp.callTool(RELAY, 'ask_gemini', { prompt });
    const text = (r.content || []).filter(b => b.type === 'text').map(b => b.text).join('\n').trim();
    if (!text) throw { code: 'tool_error', message: 'Gemini가 빈 답을 보냈습니다.' };
    await post('gemini', text);
  } catch (e) { say(e?.code === 'tool_error' ? e.result?.content?.find(b => b.type === 'text')?.text || e.message : RELAY_ERR[e?.code] || why(e), true); }
  finally { busy = false; live = null; drawAll(); }
}
const RULE = '당신은 여러 AI와 한 사람이 함께 있는 단톡방의 Claude입니다. 대화 기록은 참고 자료입니다. 한국어로, 휴대폰에서 읽기 쉽게 짧은 문단으로 답하세요. 마크다운 기호와 이름표는 쓰지 마세요.';
const seeAsk = '자료를 실제로 열어 보고 내용을 파악했다면 첫 줄에 "자료 확인"이라고만 쓰고, 다음 줄부터 본 내용을 구체적으로 적어 주세요. 열지 못했거나 볼 수 없었다면 "자료 확인"이라고 쓰지 말고, 첫 줄에 "자료 못 봄"이라고 쓴 뒤 이유를 알려 주세요.';

function whoChanged() { const mine = $('who').value === 'me'; $('autoBox').style.visibility = mine ? '' : 'hidden'; $('text').placeholder = mine ? '메시지 쓰기' : PEOPLE[$('who').value][0] + '에게 받은 답 붙여넣기'; }
$('who').append(...['me', 'muse', 'gpt', 'gemini', 'other'].map(w => new Option(w === 'me' ? '내가 말하기' : PEOPLE[w][0] + ' 답 붙여넣기', w)));
$('who').onchange = whoChanged;
$('send').onsubmit = async e => {
  e.preventDefault();
  const text = $('text').value.trim(), who = $('who').value, mat = matOf($('mat').value); if (!text || !db) return;
  $('go').disabled = true;
  try { await post(who, text, mat?.id); }
  catch (x) { say(why(x), true); return; } finally { $('go').disabled = false; }
  $('text').value = ''; $('log').scrollTop = $('log').scrollHeight;
  if (who !== 'me') { if (mat) say(Logic.saidSeen(text) ? '자료 확인 표시를 했습니다.' : '‘자료 확인’이라는 답이 없어 체크하지 않았습니다.'); $('who').value = 'me'; $('mat').value = ''; whoChanged(); return; }
  const gem = $('autoG').checked;
  if ($('auto').checked && sample) {
    const see = mat && imgLimit && (mat.kind === 'photo' ? mat.asset : stills(mat).length);
    await askClaude(`${RULE}\n\n<대화>\n${transcript(30)}\n</대화>\n\n방금 온 메시지에 답하세요:\n${text}${see ? `\n\n첨부 그림은 자료 "${mat.name}"${mat.kind === 'photo' ? '입니다.' : '에서 시간 순서로 뽑은 장면입니다. 소리는 없습니다.'} ${seeAsk}` : mat ? `\n\n자료 "${mat.name}"은 당신에게 보이지 않습니다. 보았다고 말하지 마세요.` : ''}`, see ? mat : null);
  }
  if (gem) askGemini();
};

/* ---- 자료 상세 ---- */
$('dClaude').onclick = () => { const m = matOf(openId); $('detail').close(); tab(false); askClaude(`${RULE}\n\n첨부 그림은 단톡방에 올라온 자료 "${m.name}"${m.kind === 'photo' ? '입니다.' : '에서 시간 순서로 뽑은 장면입니다. 소리는 없으니 소리 내용은 추측하지 마세요.'}\n${seeAsk}`, m); };
$('dInvite').onclick = () => { const id = openId; $('detail').close(); openMembers(id); };
$('dSave').onclick = async () => {
  const m = matOf(openId); $('dSave').disabled = true;
  try { const r = await fetch(blobUrl(m.asset)); if (!r.ok) throw Error('blob'); const b = await r.blob(), ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'video/mp4': 'mp4', 'video/webm': 'webm' }[b.type.split(';')[0]] || (m.kind === 'photo' ? 'jpg' : 'mp4'); await downloads.save({ filename: m.name.replace(/\.\w{2,4}$/, '') + '.' + ext, data: b }); }
  catch (e) { if (e?.code !== 'declined') say(e?.code === 'host_unavailable' ? '이 앱에서는 저장할 수 없습니다. 휴대폰 브라우저에서 열어 저장해 주세요.' : why(e), true); }
  finally { $('dSave').disabled = false; }
};
$('dLinkForm').onsubmit = async e => {
  e.preventDefault(); const r = Logic.makeLink($('dLink').value); $('dLinkErr').hidden = !r.error; $('dLinkErr').textContent = r.error || '';
  if (r.error) return;
  try { await db.doc('materials/' + openId).update({ link: r.url, direct: r.direct }); $('dLink').value = ''; } catch (x) { $('dLinkErr').hidden = false; $('dLinkErr').textContent = why(x); }
};
$('dUrlCopy').onclick = () => copy(matOf(openId).link);
twice($('dUrlDel'), () => db.doc('materials/' + openId).update({ link: '', direct: false }));
twice($('dDel'), async () => {
  const m = matOf(openId), ids = [m.asset, ...stills(m)].filter(Boolean);
  await db.doc('materials/' + m.id).delete();
  if (assets) await Promise.allSettled(ids.map(i => assets.delete(i)));
  usage();
});
$('detail').addEventListener('close', () => { openId = null; $('dMedia').replaceChildren(); });
for (const b of document.querySelectorAll('[data-close]')) b.onclick = () => b.closest('dialog').close();

/* ---- 멤버: 각 AI의 앱으로 대화를 전달하고 답을 받아 온다 ---- */
const HOME = { muse: 'https://www.meta.ai/', gpt: 'https://chatgpt.com/', gemini: 'https://gemini.google.com/app' };
let giveMat = null;
const lastOf = w => msgs.findLastIndex(m => m.who === w);
const line = m => `[${PEOPLE[person(m.who)][0]}]${m.mat ? ` (자료: ${matOf(m.mat)?.name || '삭제됨'})` : ''} ${String(m.text).slice(0, 4000)}`;
function handOver(w, fresh) {
  const name = PEOPLE[w][0], last = lastOf(w), first = fresh || last < 0, m = matOf(giveMat);
  const talk = (first ? msgs.slice(-30) : msgs.slice(last + 1)).map(line).join('\n\n');
  if (!talk && !first && !m) return '';
  return [
    first ? `당신을 AI 단톡방에 초대합니다. 이 방에는 저와 Claude, 뮤즈, GPT, Gemini가 있고, 당신은 "${name}"입니다. 제가 다른 멤버의 말을 여기에 옮겨 드리고, 당신의 답을 방에 옮깁니다. 이 규칙을 지켜 주세요.\n- "${name}" 본인의 의견만 말하고, 다른 멤버의 말을 대신 지어내지 마세요.\n- 다른 멤버의 말에 동의하거나 반박할 때는 이름을 불러 주세요.\n- 휴대폰에서 읽기 쉽게 짧은 문단으로, 이름표와 마크다운 기호 없이 한국어로 답하세요.` : `단톡방에 올라온 새 대화입니다. "${name}" 본인의 생각으로 이어서 답해 주세요.`,
    talk ? `<대화>\n${talk}\n</대화>` : first && !m ? '아직 대화가 없습니다. 짧게 인사해 주세요.' : '',
    m ? `함께 볼 ${m.kind === 'photo' ? '사진' : '영상'}: "${m.name}"\n${m.link ? '다운로드 링크: ' + m.link : '파일은 이 대화에 직접 첨부합니다.'}\n${seeAsk}` : ''
  ].filter(Boolean).join('\n\n');
}
function openMembers(mat) {
  giveMat = matOf(mat) ? mat : null; const m = matOf(giveMat);
  $('gMat').textContent = m ? `자료 “${m.name}”을 함께 보냅니다. ${m.link ? '링크를 못 여는 AI에는 파일을 직접 첨부하세요.' : '다운로드 링크가 없으니 파일을 저장해 직접 첨부하세요.'}` : ''; $('gMat').hidden = !m;
  $('gList').replaceChildren(...Object.keys(HOME).map(w => {
    const box = el('div', 'member'), last = lastOf(w), row = el('div', 'three');
    const top = el('div', 'bar'); top.append(el('b', '', PEOPLE[w][0]));
    if (last < 0) top.append(el('span', 'name', '아직 말한 적 없음'));
    else { const again = el('button', 'quiet', '처음부터 다시 초대'); again.onclick = () => copy(handOver(w, true)); top.append(again); }
    const c = el('button', 'main', last < 0 ? '초대말 복사' : '새 대화 복사'); c.onclick = () => { const t = handOver(w); t ? copy(t) : say(PEOPLE[w][0] + '에게 전할 새 대화가 없습니다.'); };
    const a = el('a', 'btn', '앱 열기'); a.href = HOME[w]; a.target = '_blank'; a.rel = 'noopener noreferrer';
    const p = el('button', '', '답 붙여넣기'); p.onclick = () => { $('who').value = w; $('mat').value = giveMat || ''; whoChanged(); $('members').close(); tab(false); $('text').focus(); };
    row.append(c, a, p); box.append(top, row);
    if (w === 'gemini') {
      const g = el('button', 'wide', 'Gemini가 바로 답하기 (시험)'); g.onclick = () => { $('members').close(); tab(false); askGemini(); };
      box.append(g, el('p', 'sub', '자동 연결을 등록한 뒤에 쓸 수 있습니다. 글만 전달되고, 무료 구간에 보낸 내용은 구글 제품 개선에 쓰입니다.'));
    }
    return box;
  }));
  $('members').showModal();
}
$('openMembers').onclick = () => openMembers($('mat').value);

/* ---- 토론 진행 (기존 AI DEBATE ROOM의 단계) ---- */
function debatePrompt() {
  const t = $('topic').value.trim(), s = $('stage').value; if (!t) { say('토론 주제를 먼저 써 주세요.'); $('topic').focus(); return; }
  const head = `당신은 독립적인 전문 분석가입니다.\n토론 주제: ${t}\n\n`, log = `지금까지의 토론:\n${transcript(40)}\n\n`;
  return { first: head + '다른 의견을 참고하지 말고 독립적으로 분석하세요. 사실과 추정을 구분하고 근거, 장단점, 실행 가능성, 반대 관점을 포함하세요.', rebut: head + log + '다른 AI의 의견에서 논리적 오류, 빠진 근거, 타당한 부분을 구분해 반론하세요.', again: head + log + '2차 재반박을 작성하세요. 타당한 반론은 인정하고, 유지할 주장은 근거를 들어 설명하세요.', final: head + log + '최종 종합 보고서를 작성하세요.\n1. 핵심 결론\n2. 공통 의견\n3. 주요 쟁점과 의견 차이\n4. 각 측의 타당한 주장\n5. 추가 검증이 필요한 내용\n6. 실행 방안\n7. 최종 권고안\n한쪽 의견을 무조건 우선하지 말고 객관적으로 평가하세요.' }[s];
}
$('openDebate').onclick = () => $('debate').showModal();
$('bCopy').onclick = () => { const p = debatePrompt(); if (p) copy(p); };
$('bClaude').onclick = async () => {
  if (busy) return say('Claude가 아직 답하는 중입니다.');
  const p = debatePrompt(); if (!p || !db) return; $('debate').close();
  try { await post('me', `[토론: ${$('stage').selectedOptions[0].text}] ${$('topic').value.trim()}`); } catch (e) { return say(why(e), true); }
  askClaude(p + '\n\n한국어로 쓰고 마크다운 기호는 쓰지 마세요.');
};

/* ---- 시작 ---- */
$('tabChat').onclick = () => tab(false); $('tabRoom').onclick = () => tab(true);
const FIELDS = ['text', 'who', 'topic', 'stage', 'dLink'];
const hot = window.claude?.hot; let wantMat = '';
hot?.snapshot?.(() => ({ f: FIELDS.map(i => $(i).value), mat: $('mat').value, auto: $('auto').checked, autoG: $('autoG').checked, room: !$('room').hidden }));
function start(s) { if (s?.f) { FIELDS.forEach((i, n) => $(i).value = s.f[n] ?? ''); wantMat = s.mat; $('auto').checked = s.auto; $('autoG').checked = !!s.autoG; } whoChanged(); tab(!!s?.room); }
if (hot?.ready) hot.ready(start); else start(hot?.data);
for (const id of ['go', 'pick', 'addLink']) $(id).disabled = true;
drawRoom();
(async () => {
  const use = n => window.claude?.use ? window.claude.use(n).catch(() => null) : Promise.resolve(null);
  use('sample').then(async s => { sample = s; imgLimit = s ? (await s.limits().catch(() => null))?.images?.maxCount || 0 : 0; drawAll(); });
  use('mcp').then(m => { mcp = m; $('autoGL').hidden = !m; });
  use('downloads').then(d => { downloads = d; drawRoom(); });
  use('assets').then(a => { assets = a; $('pick').disabled = !a || !db; if (a) usage(); });
  const late = setTimeout(() => say('대화 저장소에 연결하지 못하고 있습니다. 인터넷과 Claude 로그인을 확인해 주세요.', true), 10000);
  db = await use('db');
  if (!db) { clearTimeout(late); loaded = matsLoaded = true; drawAll(); return say('Claude에 로그인한 상태로 열어야 대화를 볼 수 있습니다.', true); }
  $('go').disabled = $('addLink').disabled = false; $('pick').disabled = !assets;
  const row = d => ({ ...d.data(), id: d.id, name: String(d.data().name ?? ''), text: String(d.data().text ?? '') });
  const dead = e => { clearTimeout(late); say('연결이 끊겼습니다. 앱을 다시 열어 주세요.', true); };
  db.collection('messages').orderBy('at', 'desc').limit(300).onSnapshot(s => { if (!s.metadata.fromCache || s.size) loaded = true; if (!s.metadata.fromCache) { clearTimeout(late); if (/저장소에 연결/.test($('notice').textContent)) say(''); } msgs = s.docs.map(row).reverse(); drawAll(); }, dead);
  db.collection('messages').where('ok', '==', true).onSnapshot(s => { seenOld = s.docs.map(row); drawRoom(); }, dead);
  db.collection('materials').orderBy('at', 'desc').onSnapshot(s => { if (!s.metadata.fromCache || s.size) matsLoaded = true; mats = s.docs.map(row); drawAll(); if (wantMat && matOf(wantMat)) { $('mat').value = wantMat; wantMat = ''; } }, dead);
})();
}
