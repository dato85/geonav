/* GeoNav · გართობა: YouTube (video only when parked, sound while driving), chess, nardi (backgammon), dominoes.
   Games only while the car stands still. Loaded on demand from app.js. */
(() => {
const $ = id => document.getElementById(id);
const st = { get: (k, d) => { try { const v = localStorage.getItem('fun.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } }, set: (k, v) => localStorage.setItem('fun.' + k, JSON.stringify(v)) };
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const speed = () => (window.gnSpeed ? window.gnSpeed() : 0);
const DRIVE = 2.5; // m/s (~9 km/h): above this the car counts as moving
const moving = () => speed() > DRIVE;

/* ---------- shell ---------- */
const panel = document.createElement('div');
panel.id = 'funPanel'; panel.className = 'card'; panel.hidden = true;
panel.innerHTML = `<div class="fhead"><div class="seg" id="funTabs">
  <button data-t="yt">▶ YouTube</button><button data-t="chess">♞ ჭადრაკი</button><button data-t="nardi">⚀ ნარდი</button><button data-t="domino">🁫 დომინო</button></div>
  <button class="btn sq" id="funClose"><svg viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
  <div id="funBody"></div><div id="funLock" hidden><b>🚗 სვლისას თამაში გამორთულია</b><span>გაჩერდი და გააგრძელე იქიდან, სადაც შეჩერდი</span></div>`;
document.body.appendChild(panel);
let tab = st.get('tab', 'yt');
const TABS = { yt: ytView, chess: chessView, nardi: nardiView, domino: dominoView };
function show(t) {
  tab = t; st.set('tab', t);
  panel.querySelectorAll('#funTabs button').forEach(b => b.classList.toggle('on', b.dataset.t === t));
  $('funBody').innerHTML = ''; TABS[t]($('funBody')); lockCheck(); placePlayer();
}
panel.querySelectorAll('#funTabs button').forEach(b => b.onclick = () => show(b.dataset.t));
$('funClose').onclick = close;
function open() { panel.hidden = false; show(tab); }
function close() { panel.hidden = true; placePlayer(); }
function lockCheck() { $('funLock').hidden = panel.hidden || tab === 'yt' || !moving(); }
setInterval(() => { lockCheck(); placePlayer(); }, 1000);
window.addEventListener('resize', placePlayer);
$('funBody').addEventListener('scroll', () => placePlayer(), { passive: true });

/* ---------- YouTube ---------- */
const player = document.createElement('div'); player.id = 'ytPlayer'; player.hidden = true; document.body.appendChild(player);
const mini = document.createElement('div'); mini.id = 'ytMini'; mini.hidden = true;
mini.innerHTML = `<span id="ytMiniT">♪ YouTube</span><button class="btn small" id="ytMiniOpen">გახსნა</button><button class="btn small" id="ytMiniStop">■</button>`;
document.body.appendChild(mini);
$('ytMiniOpen').onclick = () => { if (tab !== 'yt') tab = 'yt'; open(); };
$('ytMiniStop').onclick = stopYt;
let ytCur = null, ytBig = false;
function ytParse(s) {
  s = s.trim(); let m;
  if ((m = s.match(/[?&]list=([\w-]+)/))) return { list: m[1] };
  if ((m = s.match(/(?:youtu\.be\/|v=|embed\/|shorts\/|live\/)([\w-]{11})/))) return { id: m[1] };
  if (/^[\w-]{11}$/.test(s)) return { id: s };
  return null;
}
function playYt(it) {
  ytCur = it; const rec = st.get('ytRecent', []).filter(r => (r.id || r.list) !== (it.id || it.list));
  rec.unshift(it); st.set('ytRecent', rec.slice(0, 12));
  const src = it.list ? `https://www.youtube.com/embed/videoseries?list=${it.list}&autoplay=1&playsinline=1` : `https://www.youtube.com/embed/${it.id}?autoplay=1&playsinline=1&rel=0`;
  player.innerHTML = `<iframe src="${src}" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe>`;
  player.hidden = false; $('ytMiniT').textContent = '♪ ' + (it.title || 'YouTube');
  if (tab === 'yt' && !panel.hidden) show('yt'); else placePlayer();
}
function stopYt() { ytCur = null; player.innerHTML = ''; player.hidden = true; mini.hidden = true; if (!panel.hidden && tab === 'yt') show('yt'); }
function placePlayer() {
  if (!ytCur) { mini.hidden = true; return; }
  const slot = !panel.hidden && tab === 'yt' && $('ytSlot');
  const drive = moving();
  player.classList.toggle('drive', drive);
  if (slot && !drive) {
    const r = slot.getBoundingClientRect();
    Object.assign(player.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
    mini.hidden = true; return;
  }
  // hub closed or driving: keep the sound, hide the picture
  Object.assign(player.style, { left: '0px', top: '0px', width: '320px', height: '180px' });
  player.classList.add('drive');
  mini.hidden = false;
  if (slot) { const n = $('ytDriveNote'); if (n) n.hidden = !drive; }
}
// Search without an API key: public Piped / Invidious mirrors; if all are down, open YouTube search itself
const PIPED = ['https://pipedapi.kavin.rocks', 'https://pipedapi.adminforge.de', 'https://api.piped.private.coffee'];
const INV = ['https://inv.nadeko.net', 'https://invidious.nerdvpn.de', 'https://yewtu.be'];
async function tryJson(u, ms = 6000) { const c = new AbortController(); const t = setTimeout(() => c.abort(), ms); try { const r = await fetch(u, { signal: c.signal }); if (!r.ok) throw 0; return await r.json(); } finally { clearTimeout(t); } }
async function ytSearch(q) {
  for (const b of PIPED) try {
    const j = await tryJson(`${b}/search?q=${encodeURIComponent(q)}&filter=videos`);
    const it = (j.items || []).filter(x => x.url && x.url.includes('v=')).map(x => ({ id: x.url.split('v=')[1].slice(0, 11), title: x.title, by: x.uploaderName, dur: x.duration }));
    if (it.length) return it;
  } catch {}
  for (const b of INV) try {
    const j = await tryJson(`${b}/api/v1/search?q=${encodeURIComponent(q)}&type=video`);
    const it = (j || []).filter(x => x.videoId).map(x => ({ id: x.videoId, title: x.title, by: x.author, dur: x.lengthSeconds }));
    if (it.length) return it;
  } catch {}
  return null;
}
const fmtDur = s => s > 0 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : '';
function ytList(items) {
  return '<div class="ytlist">' + items.map((x, i) => `<button class="ytit" data-i="${i}"><img loading="lazy" src="https://i.ytimg.com/vi/${x.id}/mqdefault.jpg" alt=""><span><b>${esc(x.title || x.id || 'სია')}</b><small>${esc([x.by, fmtDur(x.dur)].filter(Boolean).join(' · '))}</small></span></button>`).join('') + '</div>';
}
function ytView(el) {
  el.innerHTML = `<form id="ytForm" class="ytform"><input id="ytQ" type="search" placeholder="მოძებნე ან ჩასვი YouTube ბმული" autocomplete="off"><button class="btn" type="submit">ძებნა</button></form>
    ${ytCur ? `<div id="ytSlot" class="ytslot"><div id="ytDriveNote" class="ytnote" hidden>🚗 სვლისას მხოლოდ ხმა ისმის. ვიდეო გაჩერებისას დაბრუნდება</div></div><div class="ytrow"><button class="btn small" id="ytStop">■ გაჩერება</button></div>` : ''}
    <div id="ytRes"></div>`;
  const recent = st.get('ytRecent', []);
  const res = $('ytRes');
  const bind = items => res.querySelectorAll('.ytit').forEach(b => b.onclick = () => playYt(items[+b.dataset.i]));
  if (recent.length) { res.innerHTML = '<div class="fsec">ბოლოს ნანახი</div>' + ytList(recent); bind(recent); }
  else res.innerHTML = '<p class="fhint">მოძებნე სიმღერა, ვიდეო ან პოდკასტი. ვიდეო ჩანს მხოლოდ გაჩერებულზე, სვლისას კი ხმა გაგრძელდება და რუკა ეკრანზე დარჩება.</p>';
  if ($('ytStop')) $('ytStop').onclick = stopYt;
  $('ytForm').onsubmit = async e => {
    e.preventDefault(); const q = $('ytQ').value.trim(); if (!q) return; $('ytQ').blur();
    const p = ytParse(q); if (p) { playYt(p); return; }
    res.innerHTML = '<p class="fhint">ვეძებ…</p>';
    const items = await ytSearch(q);
    if (!items) { res.innerHTML = `<p class="fhint">ძებნის სერვერი ახლა არ პასუხობს. შეგიძლია YouTube-ზე მოძებნო და ბმული აქ ჩასვა.</p><a class="btn" target="_blank" rel="noopener" href="https://m.youtube.com/results?search_query=${encodeURIComponent(q)}">YouTube-ზე ძებნა</a>`; return; }
    res.innerHTML = ytList(items.slice(0, 20)); bind(items);
  };
}

/* ---------- Chess (vs computer or two players) ---------- */
const GLYPH = { K: '♚', Q: '♛', R: '♜', B: '♝', N: '♞', P: '♟' };
const VAL = { P: 100, N: 320, B: 330, R: 500, Q: 900, K: 0 };
const isW = p => p && p === p.toUpperCase(), col = p => p ? (isW(p) ? 'w' : 'b') : null;
function chessNew() {
  const r = 'RNBQKBNR';
  const b = Array(64).fill(null);
  for (let c = 0; c < 8; c++) { b[c] = r[c].toLowerCase(); b[8 + c] = 'p'; b[48 + c] = 'P'; b[56 + c] = r[c]; }
  return { b, turn: 'w', cs: 'KQkq', ep: -1, last: null };
}
function attacked(b, sq, by) {
  const r = sq >> 3, c = sq & 7, at = (rr, cc) => rr >= 0 && rr < 8 && cc >= 0 && cc < 8 ? b[rr * 8 + cc] : undefined;
  const mine = p => p && col(p) === by, T = p => p && p.toUpperCase();
  const pd = by === 'w' ? 1 : -1; // white pawns attack upwards (from higher rows)
  for (const dc of [-1, 1]) { const p = at(r + pd, c + dc); if (mine(p) && T(p) === 'P') return true; }
  for (const [dr, dc] of [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]]) { const p = at(r + dr, c + dc); if (mine(p) && T(p) === 'N') return true; }
  for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) { if (!dr && !dc) continue; const p = at(r + dr, c + dc); if (mine(p) && T(p) === 'K') return true; }
  for (const [dr, dc, k] of [[1, 0, 'R'], [-1, 0, 'R'], [0, 1, 'R'], [0, -1, 'R'], [1, 1, 'B'], [1, -1, 'B'], [-1, 1, 'B'], [-1, -1, 'B']]) {
    let rr = r + dr, cc = c + dc;
    while (rr >= 0 && rr < 8 && cc >= 0 && cc < 8) { const p = b[rr * 8 + cc]; if (p) { if (mine(p) && (T(p) === k || T(p) === 'Q')) return true; break; } rr += dr; cc += dc; }
  }
  return false;
}
function pseudo(s) {
  const b = s.b, me = s.turn, mv = [];
  for (let sq = 0; sq < 64; sq++) {
    const p = b[sq]; if (!p || col(p) !== me) continue;
    const r = sq >> 3, c = sq & 7, T = p.toUpperCase();
    const add = (to, extra = {}) => mv.push({ f: sq, t: to, cap: b[to], ...extra });
    const slide = dirs => { for (const [dr, dc] of dirs) { let rr = r + dr, cc = c + dc; while (rr >= 0 && rr < 8 && cc >= 0 && cc < 8) { const q = b[rr * 8 + cc]; if (q) { if (col(q) !== me) add(rr * 8 + cc); break; } add(rr * 8 + cc); rr += dr; cc += dc; } } };
    if (T === 'P') {
      const d = me === 'w' ? -1 : 1, start = me === 'w' ? 6 : 1, last = me === 'w' ? 0 : 7, one = sq + d * 8;
      const pr = to => (to >> 3) === last ? { promo: me === 'w' ? 'Q' : 'q' } : {};
      if (r + d >= 0 && r + d < 8 && !b[one]) { add(one, pr(one)); if (r === start && !b[one + d * 8]) add(one + d * 8, { dbl: true }); }
      for (const dc of [-1, 1]) { const cc = c + dc, to = (r + d) * 8 + cc; if (cc < 0 || cc > 7 || r + d < 0 || r + d > 7) continue;
        if (b[to] && col(b[to]) !== me) add(to, pr(to)); else if (to === s.ep) mv.push({ f: sq, t: to, cap: me === 'w' ? 'p' : 'P', ep: true }); }
    } else if (T === 'N') { for (const [dr, dc] of [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]]) { const rr = r + dr, cc = c + dc; if (rr < 0 || rr > 7 || cc < 0 || cc > 7) continue; const q = b[rr * 8 + cc]; if (!q || col(q) !== me) add(rr * 8 + cc); } }
    else if (T === 'B') slide([[1, 1], [1, -1], [-1, 1], [-1, -1]]);
    else if (T === 'R') slide([[1, 0], [-1, 0], [0, 1], [0, -1]]);
    else if (T === 'Q') slide([[1, 1], [1, -1], [-1, 1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1]]);
    else if (T === 'K') {
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) { if (!dr && !dc) continue; const rr = r + dr, cc = c + dc; if (rr < 0 || rr > 7 || cc < 0 || cc > 7) continue; const q = b[rr * 8 + cc]; if (!q || col(q) !== me) add(rr * 8 + cc); }
      const opp = me === 'w' ? 'b' : 'w', home = me === 'w' ? 60 : 4;
      if (sq === home && !attacked(b, sq, opp)) {
        const [kc, qc] = me === 'w' ? ['K', 'Q'] : ['k', 'q'];
        if (s.cs.includes(kc) && !b[sq + 1] && !b[sq + 2] && !attacked(b, sq + 1, opp) && !attacked(b, sq + 2, opp)) add(sq + 2, { castle: 'k' });
        if (s.cs.includes(qc) && !b[sq - 1] && !b[sq - 2] && !b[sq - 3] && !attacked(b, sq - 1, opp) && !attacked(b, sq - 2, opp)) add(sq - 2, { castle: 'q' });
      }
    }
  }
  return mv;
}
function make(s, m) {
  const b = s.b.slice(), p = b[m.f];
  b[m.t] = m.promo || p; b[m.f] = null;
  if (m.ep) b[m.t + (s.turn === 'w' ? 8 : -8)] = null;
  if (m.castle === 'k') { b[m.t - 1] = b[m.t + 1]; b[m.t + 1] = null; }
  if (m.castle === 'q') { b[m.t + 1] = b[m.t - 2]; b[m.t - 2] = null; }
  let cs = s.cs;
  const strip = sq => { if (sq === 60) cs = cs.replace(/[KQ]/g, ''); if (sq === 4) cs = cs.replace(/[kq]/g, ''); if (sq === 63) cs = cs.replace('K', ''); if (sq === 56) cs = cs.replace('Q', ''); if (sq === 7) cs = cs.replace('k', ''); if (sq === 0) cs = cs.replace('q', ''); };
  strip(m.f); strip(m.t);
  return { b, turn: s.turn === 'w' ? 'b' : 'w', cs, ep: m.dbl ? (m.f + m.t) / 2 : -1, last: m };
}
function legal(s) {
  return pseudo(s).filter(m => { const n = make(s, m); const k = n.b.indexOf(s.turn === 'w' ? 'K' : 'k'); return !attacked(n.b, k, n.turn); });
}
const inCheck = s => attacked(s.b, s.b.indexOf(s.turn === 'w' ? 'K' : 'k'), s.turn === 'w' ? 'b' : 'w');
function evalB(b) { // from white's view
  let v = 0;
  for (let sq = 0; sq < 64; sq++) { const p = b[sq]; if (!p) continue; const T = p.toUpperCase(), r = sq >> 3, c = sq & 7;
    let x = VAL[T] + (T !== 'K' ? 12 - (Math.abs(3.5 - r) + Math.abs(3.5 - c)) * 3 : 0);
    if (T === 'P') x += (isW(p) ? 6 - r : r - 1) * 6;
    v += isW(p) ? x : -x; }
  return v;
}
function search(s, d, a, bt) {
  const ms = legal(s);
  if (!ms.length) return inCheck(s) ? -100000 - d : 0;
  if (!d) return (s.turn === 'w' ? 1 : -1) * evalB(s.b);
  ms.sort((x, y) => (y.cap ? VAL[y.cap.toUpperCase()] : 0) - (x.cap ? VAL[x.cap.toUpperCase()] : 0));
  for (const m of ms) { const v = -search(make(s, m), d - 1, -bt, -a); if (v > a) a = v; if (a >= bt) break; }
  return a;
}
function bestMove(s, depth) {
  const ms = legal(s); let best = null, bv = -Infinity;
  ms.sort(() => Math.random() - .5);
  for (const m of ms) { const v = -search(make(s, m), depth - 1, -Infinity, -bv); if (v > bv) { bv = v; best = m; } }
  return best;
}
let ch = st.get('chess', null) || { s: chessNew(), mode: 'ai', lvl: 2 }, chSel = -1;
function chessView(el) {
  const s = ch.s, ms = legal(s), mate = !ms.length;
  const status = mate ? (inCheck(s) ? (s.turn === 'w' ? 'შამათი! გაიმარჯვა შავმა' : 'შამათი! გაიმარჯვა თეთრმა') : 'პატი, ფრე')
    : (ch.mode === 'ai' && s.turn === 'b' ? 'კომპიუტერი ფიქრობს…' : (s.turn === 'w' ? 'თეთრის სვლა' : 'შავის სვლა') + (inCheck(s) ? ' · ქიში!' : ''));
  const targets = chSel >= 0 ? ms.filter(m => m.f === chSel).map(m => m.t) : [];
  let h = '<div class="chwrap"><div class="chboard">';
  for (let sq = 0; sq < 64; sq++) {
    const p = s.b[sq], dark = ((sq >> 3) + (sq & 7)) % 2, lm = s.last && (s.last.f === sq || s.last.t === sq);
    h += `<button data-sq="${sq}" class="${dark ? 'd' : 'l'}${sq === chSel ? ' sel' : ''}${lm ? ' lm' : ''}${targets.includes(sq) ? (p ? ' cap' : ' tg') : ''}">${p ? `<i class="${isW(p) ? 'w' : 'b'}">${GLYPH[p.toUpperCase()]}</i>` : ''}</button>`;
  }
  h += `</div><div class="chside"><div class="fstat">${status}</div>
    <div class="seg"><button data-m="ai" class="${ch.mode === 'ai' ? 'on' : ''}">კომპიუტერთან</button><button data-m="two" class="${ch.mode === 'two' ? 'on' : ''}">ორნი</button></div>
    ${ch.mode === 'ai' ? `<div class="seg"><button data-l="1" class="${ch.lvl === 1 ? 'on' : ''}">მარტივი</button><button data-l="2" class="${ch.lvl === 2 ? 'on' : ''}">საშუალო</button><button data-l="3" class="${ch.lvl === 3 ? 'on' : ''}">რთული</button></div>` : ''}
    <button class="btn" id="chUndo">↶ უკან</button><button class="btn" id="chNew">ახალი თამაში</button></div></div>`;
  el.innerHTML = h;
  el.querySelectorAll('.chboard button').forEach(b => b.onclick = () => chessTap(+b.dataset.sq));
  el.querySelectorAll('[data-m]').forEach(b => b.onclick = () => { ch.mode = b.dataset.m; chSave(); show('chess'); aiTurn(); });
  el.querySelectorAll('[data-l]').forEach(b => b.onclick = () => { ch.lvl = +b.dataset.l; chSave(); show('chess'); });
  $('chNew').onclick = () => { ch.s = chessNew(); ch.hist = []; chSel = -1; chSave(); show('chess'); };
  $('chUndo').onclick = () => { const hs = ch.hist || []; if (!hs.length) return; let back = hs.pop(); if (ch.mode === 'ai' && back.turn === 'b' && hs.length) back = hs.pop(); ch.s = back; chSel = -1; chSave(); show('chess'); };
}
function chSave() { st.set('chess', ch); }
function chessTap(sq) {
  if (moving()) return;
  const s = ch.s; if (ch.mode === 'ai' && s.turn === 'b') return;
  const ms = legal(s), m = ms.find(x => x.f === chSel && x.t === sq);
  if (m) { (ch.hist = ch.hist || []).push(s); if (ch.hist.length > 60) ch.hist.shift(); ch.s = make(s, m); chSel = -1; chSave(); show('chess'); aiTurn(); return; }
  chSel = s.b[sq] && col(s.b[sq]) === s.turn ? sq : -1; show('chess');
}
function aiTurn() {
  if (ch.mode !== 'ai' || ch.s.turn !== 'b') return;
  setTimeout(() => {
    const m = bestMove(ch.s, ch.lvl === 1 ? 1 : ch.lvl === 2 ? 2 : 3);
    if (m) { (ch.hist = ch.hist || []).push(ch.s); ch.s = make(ch.s, m); }
    chSave(); if (!panel.hidden && tab === 'chess') show('chess');
  }, 250);
}

/* ---------- Nardi (short nardi / backgammon) vs computer ---------- */
// pos[1..24]: >0 your (white) checkers, <0 computer's. You move 24 → 1 and bear off; computer moves 1 → 24.
function nNew() {
  const pos = Array(25).fill(0);
  pos[24] = 2; pos[13] = 5; pos[8] = 3; pos[6] = 5; pos[1] = -2; pos[12] = -5; pos[17] = -3; pos[19] = -5;
  return { pos, bar: [0, 0], off: [0, 0], dice: [], turn: 'w', score: (nd && nd.score) || [0, 0], msg: 'დააგორე კამათელი' };
}
let nd = null; nd = st.get('nardi', null) || nNew();
let nSel = null;
const roll = () => 1 + Math.floor(Math.random() * 6);
function nMoves(g, side, die) { // single moves for one die
  const w = side === 'w', sg = w ? 1 : -1, out = [], P = g.pos;
  const own = i => P[i] * sg > 0, blocked = i => P[i] * sg <= -2;
  const bi = w ? 0 : 1;
  if (g.bar[bi] > 0) { const to = w ? 25 - die : die; if (!blocked(to)) out.push({ f: 'bar', t: to, d: die }); return out; }
  const home = w ? [1, 6] : [19, 24];
  let allHome = true; for (let i = 1; i <= 24; i++) if (own(i) && (i < home[0] || i > home[1])) { allHome = false; break; }
  for (let i = 1; i <= 24; i++) {
    if (!own(i)) continue;
    const to = w ? i - die : i + die;
    if (to >= 1 && to <= 24) { if (!blocked(to)) out.push({ f: i, t: to, d: die }); continue; }
    if (!allHome) continue;
    const exact = w ? to === 0 : to === 25;
    let higher = false; // a checker further from home blocks bearing off with a bigger die
    if (!exact) for (let k = 1; k <= 24; k++) if (own(k) && (w ? k > i : k < i)) { higher = true; break; }
    if (exact || !higher) out.push({ f: i, t: 'off', d: die });
  }
  return out;
}
function nApply(g, side, m) {
  const w = side === 'w', sg = w ? 1 : -1, bi = w ? 0 : 1, P = g.pos;
  if (m.f === 'bar') g.bar[bi]--; else P[m.f] -= sg;
  if (m.t === 'off') g.off[bi]++;
  else { if (P[m.t] === -sg) { P[m.t] = 0; g.bar[1 - bi]++; } P[m.t] += sg; }
  g.dice.splice(g.dice.indexOf(m.d), 1);
}
const nAll = (g, side) => [...new Set(g.dice)].flatMap(d => nMoves(g, side, d));
const clone = g => ({ ...g, pos: g.pos.slice(), bar: g.bar.slice(), off: g.off.slice(), dice: g.dice.slice() });
function nEval(g) { // computer's view (black)
  const P = g.pos; let v = g.off[1] * 40 - g.off[0] * 40 + g.bar[0] * 25 - g.bar[1] * 25;
  for (let i = 1; i <= 24; i++) {
    if (P[i] < 0) { v += i * -P[i] * 1.2; if (P[i] === -1) { let danger = 0; for (let k = i + 1; k <= 24; k++) if (P[k] > 0) danger++; v -= danger ? 8 + (i > 12 ? 4 : 0) : 0; } if (P[i] <= -2) v += 6 + (i >= 19 ? 4 : 0); }
    if (P[i] > 0) v -= (25 - i) * P[i] * 1.2;
  }
  return v;
}
function nAiSeq(g) { // try every order of moves, keep the best end position
  let best = null, bv = -Infinity;
  const rec = (s, seq) => {
    const ms = nAll(s, 'b');
    if (!ms.length || !s.dice.length) { const v = nEval(s) + seq.length * 30; if (v > bv) { bv = v; best = seq; } return; }
    for (const m of ms) { const n = clone(s); nApply(n, 'b', m); rec(n, [...seq, m]); }
  };
  rec(clone(g), []);
  return best || [];
}
function nRoll() {
  const a = roll(), b = roll();
  nd.dice = a === b ? [a, a, a, a] : [a, b]; nd.rolled = [a, b];
}
function nEndTurn() {
  if (nd.off[0] === 15) { nd.score[0]++; nd.msg = 'შენ მოიგე! 🎉'; nd.over = true; nSave(); return; }
  nd.turn = 'b'; nd.dice = []; nSel = null; nd.msg = 'კომპიუტერის სვლა…'; nSave(); nRender();
  setTimeout(() => {
    nRoll(); const seq = nAiSeq(nd); seq.forEach(m => nApply(nd, 'b', m));
    if (nd.off[1] === 15) { nd.score[1]++; nd.msg = 'კომპიუტერმა მოიგო'; nd.over = true; nd.dice = []; nSave(); nRender(); return; }
    nd.cpu = nd.rolled.slice(); nd.dice = []; nd.turn = 'w'; nd.msg = seq.length ? `კომპიუტერმა გააგორა ${nd.rolled.join('-')}. შენი ჯერია` : `კომპიუტერს სვლა არ ჰქონდა (${nd.rolled.join('-')}). შენი ჯერია`;
    nSave(); nRender();
  }, 900);
}
function nSave() { st.set('nardi', nd); }
function nRender() { if (!panel.hidden && tab === 'nardi') show('nardi'); }
function nardiView(el) {
  const P = nd.pos, myMoves = nd.turn === 'w' && nd.dice.length ? nAll(nd, 'w') : [];
  const fromOk = new Set(myMoves.map(m => m.f)), tos = nSel != null ? myMoves.filter(m => m.f === nSel) : [];
  const toSet = new Set(tos.map(m => m.t));
  const stack = (n, w) => { const k = Math.abs(n); let s = ''; for (let i = 0; i < Math.min(k, 5); i++) s += `<i class="${w ? 'w' : 'b'}">${i === 4 && k > 5 ? k : ''}</i>`; return s; };
  const pt = i => `<button class="pt ${i > 12 ? 'top' : 'bot'} ${(i % 2) ? 'o' : 'e'}${nSel === i ? ' sel' : ''}${fromOk.has(i) && nSel == null ? ' can' : ''}${toSet.has(i) ? ' tg' : ''}" data-p="${i}"><span class="tri"></span><span class="st">${P[i] ? stack(P[i], P[i] > 0) : ''}</span></button>`;
  const row = arr => arr.map(pt).join('');
  const die = n => `<span class="die">${'⚀⚁⚂⚃⚄⚅'[n - 1]}</span>`;
  el.innerHTML = `<div class="nwrap"><div class="nboard">
    <div class="nhalf">${row([13, 14, 15, 16, 17, 18])}</div><div class="nbar top" data-p="barb">${nd.bar[1] ? stack(-nd.bar[1], false) : ''}</div><div class="nhalf">${row([19, 20, 21, 22, 23, 24])}</div>
    <div class="nhalf">${row([12, 11, 10, 9, 8, 7])}</div><button class="nbar bot${nSel === 'bar' ? ' sel' : ''}${fromOk.has('bar') && nSel == null ? ' can' : ''}" data-p="bar">${nd.bar[0] ? stack(nd.bar[0], true) : ''}</button><div class="nhalf">${row([6, 5, 4, 3, 2, 1])}</div>
    </div><div class="nside">
    <div class="fstat">${esc(nd.msg)}</div>
    <div class="ndice">${nd.turn === 'w' && nd.dice.length ? nd.dice.map(die).join('') : nd.cpu && nd.turn === 'w' ? '<small>კომპ.: </small>' + nd.cpu.map(die).join('') : ''}</div>
    ${nd.over ? '<button class="btn go" id="nNew">ახალი თამაში</button>' : nd.turn === 'w' && !nd.dice.length ? '<button class="btn go" id="nRoll">🎲 გაგორება</button>' : ''}
    <button class="btn ${toSet.has('off') ? 'go' : ''}" id="nOff" ${toSet.has('off') ? '' : 'disabled'}>გატანა ⤓ (${nd.off[0]}/15)</button>
    <div class="fhint">ანგარიში: შენ ${nd.score[0]} : ${nd.score[1]} კომპიუტერი · კომპიუტერმა გაიტანა ${nd.off[1]}/15</div>
    <div class="fhint">შენი ქვები თეთრია, მოძრაობენ საათის ისრის საწინააღმდეგოდ ქვედა მარჯვენა კუთხისკენ.</div>
    <button class="btn small" id="nReset">თავიდან დაწყება</button></div></div>`;
  el.querySelectorAll('[data-p]').forEach(b => b.onclick = () => nTap(b.dataset.p === 'bar' ? 'bar' : b.dataset.p === 'barb' ? null : +b.dataset.p));
  if ($('nRoll')) $('nRoll').onclick = () => { if (moving()) return; nRoll(); nd.cpu = null; nd.msg = 'აირჩიე ქვა'; if (!nAll(nd, 'w').length) { nd.msg = `სვლა არ გაქვს (${nd.rolled.join('-')})`; nSave(); show('nardi'); setTimeout(nEndTurn, 1200); return; } nSave(); show('nardi'); };
  if ($('nNew')) $('nNew').onclick = () => { nd = nNew(); nSave(); show('nardi'); };
  $('nReset').onclick = () => { const sc = nd.score; nd = nNew(); nd.score = sc; nSel = null; nSave(); show('nardi'); };
  $('nOff').onclick = () => nTap('off');
}
function nTap(p) {
  if (moving() || nd.turn !== 'w' || !nd.dice.length || p == null) return;
  const ms = nAll(nd, 'w');
  if (nSel != null) {
    const cand = ms.filter(m => m.f === nSel && m.t === p);
    if (cand.length) {
      const m = cand.sort((a, b) => a.d - b.d)[0]; // bearing off: use the smallest die that works
      nApply(nd, 'w', m); nSel = null;
      if (nd.off[0] === 15 || !nd.dice.length || !nAll(nd, 'w').length) { nSave(); show('nardi'); setTimeout(nEndTurn, 500); return; }
      nSave(); show('nardi'); return;
    }
  }
  nSel = ms.some(m => m.f === p) ? p : null; show('nardi');
}

/* ---------- Dominoes (double-six) vs computer ---------- */
function dNew(score) {
  const all = []; for (let a = 0; a <= 6; a++) for (let b = a; b <= 6; b++) all.push([a, b]);
  for (let i = all.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [all[i], all[j]] = [all[j], all[i]]; }
  return { me: all.slice(0, 7), cpu: all.slice(7, 14), pile: all.slice(14), chain: [], score: score || [0, 0], turn: 'me', msg: 'დაიწყე: შეეხე ნებისმიერ ქვას' };
}
let dm = st.get('domino', null) || dNew(), dSel = -1;
const ends = () => dm.chain.length ? [dm.chain[0][0], dm.chain[dm.chain.length - 1][1]] : null;
function fits(t) { const e = ends(); if (!e) return ['r']; const o = []; if (t[0] === e[0] || t[1] === e[0]) o.push('l'); if (t[0] === e[1] || t[1] === e[1]) o.push('r'); return o; }
function place(t, side) {
  const e = ends();
  if (!e) { dm.chain.push(t.slice()); return; }
  if (side === 'l') dm.chain.unshift(t[1] === e[0] ? [t[0], t[1]] : [t[1], t[0]]);
  else dm.chain.push(t[0] === e[1] ? [t[0], t[1]] : [t[1], t[0]]);
}
const pips = h => h.reduce((s, t) => s + t[0] + t[1], 0);
function dFinish(who) {
  let msg;
  if (who === 'me') { dm.score[0] += pips(dm.cpu); msg = `შენ მოიგე! +${pips(dm.cpu)}`; }
  else if (who === 'cpu') { dm.score[1] += pips(dm.me); msg = `კომპიუტერმა მოიგო +${pips(dm.me)}`; }
  else { const a = pips(dm.me), b = pips(dm.cpu); if (a <= b) { dm.score[0] += b; msg = `ჩაიკეტა. შენ ნაკლები გაქვს (${a}:${b}), მოიგე +${b}`; } else { dm.score[1] += a; msg = `ჩაიკეტა. კომპიუტერს ნაკლები აქვს (${b}:${a})`; } }
  dm.over = true; dm.msg = msg; dSave();
}
function dCpu() {
  dm.turn = 'cpu'; dSave(); dRender();
  setTimeout(() => {
    let drew = 0;
    for (;;) {
      const opts = dm.cpu.map((t, i) => ({ t, i, f: fits(t) })).filter(o => o.f.length).sort((a, b) => (b.t[0] + b.t[1]) - (a.t[0] + a.t[1]));
      if (opts.length) { const o = opts[0]; dm.cpu.splice(o.i, 1); place(o.t, o.f[0]); dm.msg = (drew ? `კომპიუტერმა აიღო ${drew} და ` : 'კომპიუტერმა ') + `დადო ${o.t[0]}|${o.t[1]}. შენი ჯერია`; break; }
      if (dm.pile.length) { dm.cpu.push(dm.pile.pop()); drew++; continue; }
      dm.msg = 'კომპიუტერი ტოვებს სვლას. შენი ჯერია'; dm.cpuPass = true; break;
    }
    if (!dm.cpu.length) { dFinish('cpu'); dRender(); return; }
    if (dm.cpuPass && !dm.me.some(t => fits(t).length) && !dm.pile.length) { dFinish('block'); dRender(); return; }
    dm.cpuPass = false; dm.turn = 'me'; dSave(); dRender();
  }, 800);
}
function dSave() { st.set('domino', dm); }
function dRender() { if (!panel.hidden && tab === 'domino') show('domino'); }
const DOTS = { 0: [], 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
const half = n => `<span class="dh">${[...Array(9)].map((_, k) => `<i${DOTS[n].includes(k) ? ' class="on"' : ''}></i>`).join('')}</span>`;
const tile = (t, cls = '', attr = '') => `<button class="dt ${t[0] === t[1] ? 'dbl ' : ''}${cls}" ${attr}>${half(t[0])}${half(t[1])}</button>`;
function dominoView(el) {
  const myTurn = dm.turn === 'me' && !dm.over, canAny = myTurn && dm.me.some(t => fits(t).length);
  const sel = dSel >= 0 && dm.me[dSel], selF = sel ? fits(sel) : [];
  el.innerHTML = `<div class="dwrap">
    <div class="dtop"><span>კომპიუტერი: ${dm.cpu.length} ქვა</span><span>ბაზარში: ${dm.pile.length}</span><span>ანგარიში: შენ ${dm.score[0]} : ${dm.score[1]}</span></div>
    <div class="dchain" id="dChain">${selF.includes('l') && dm.chain.length ? '<button class="btn small dside" id="dL">◀ აქ</button>' : ''}${dm.chain.map(t => tile(t, 'ch')).join('')}${selF.includes('r') ? '<button class="btn small dside" id="dR">აქ ▶</button>' : ''}</div>
    <div class="fstat">${esc(dm.msg)}</div>
    <div class="dhand">${dm.me.map((t, i) => tile(t, (i === dSel ? 'sel ' : '') + (myTurn && fits(t).length ? 'can' : 'no'), `data-i="${i}"`)).join('')}</div>
    <div class="drow">${dm.over ? '<button class="btn go" id="dNext">შემდეგი რაუნდი</button>' : ''}
      ${myTurn && !canAny && dm.pile.length ? '<button class="btn go" id="dDraw">ბაზრიდან აღება</button>' : ''}
      ${myTurn && !canAny && !dm.pile.length ? '<button class="btn go" id="dPass">გამოტოვება</button>' : ''}
      <button class="btn small" id="dReset">ანგარიშის განულება</button></div></div>`;
  const c = $('dChain'); c.scrollLeft = c.scrollWidth;
  el.querySelectorAll('.dhand .dt').forEach(b => b.onclick = () => dTap(+b.dataset.i));
  if ($('dL')) $('dL').onclick = () => dPlay('l');
  if ($('dR')) $('dR').onclick = () => dPlay('r');
  if ($('dNext')) $('dNext').onclick = () => { dm = dNew(dm.score); dSel = -1; dSave(); show('domino'); };
  if ($('dDraw')) $('dDraw').onclick = () => { if (moving()) return; dm.me.push(dm.pile.pop()); dm.msg = 'აიღე ერთი ქვა'; dSave(); show('domino'); };
  if ($('dPass')) $('dPass').onclick = () => { if (dm.cpuPass) { dFinish('block'); show('domino'); return; } dm.msg = 'გამოტოვე'; dCpu(); };
  $('dReset').onclick = () => { dm = dNew([0, 0]); dSel = -1; dSave(); show('domino'); };
}
function dTap(i) {
  if (moving() || dm.turn !== 'me' || dm.over) return;
  const f = fits(dm.me[i]); if (!f.length) { dm.msg = 'ეს ქვა არ ერგება'; show('domino'); return; }
  dSel = i;
  if (f.length === 1 || ends()[0] === ends()[1]) dPlay(f[0]); else { dm.msg = 'აირჩიე, რომელ მხარეს დადო'; show('domino'); }
}
function dPlay(side) {
  const t = dm.me.splice(dSel, 1)[0]; dSel = -1; place(t, side);
  if (!dm.me.length) { dFinish('me'); show('domino'); return; }
  dm.msg = 'კომპიუტერის სვლა…'; dCpu();
}

window.GeoFun = { open, close };
open();
})();
