/* GeoNav access lock: the app only starts on a browser the owner has let in.
   The owner's phone (admin.html, holding the private key) signs a pass for this exact browser;
   the pass travels over the same public MQTT brokers as the phone GPS and is checked here with the public key. */
(async () => {
  const OWNER_PUB = 'BMBvE3-nkYKqqJh0YgrhZXrIqQqCg45U8FBbUng79z-pDsCsgE-r1vxnFFEjxg2cIon_oUoSFfthwqvCd6WmBbc'; // the owner's public key (made on the owner's phone in admin.html); empty = no lock yet
  const APP = ['link.js?v=8', 'app.js?v=156'];
  const te = new TextEncoder(), td = new TextDecoder();
  const b64e = b => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const b64d = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));
  const rnd = n => b64e(crypto.getRandomValues(new Uint8Array(n)));
  const ls = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} }, del: k => { try { localStorage.removeItem(k); } catch {} } };
  let dev = ls.get('gnDev'); if (!dev) { dev = rnd(9); ls.set('gnDev', dev); }
  const load = src => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = no; document.body.appendChild(s); });
  async function boot() { for (const s of APP) await load(s); }
  if (window.__gnTest || !OWNER_PUB) return boot();
  async function check(tok) { // → payload if the pass is genuine, for this browser, and not expired
    try {
      const [p, sig] = tok.split('.'); const pay = JSON.parse(td.decode(b64d(p)));
      const key = await crypto.subtle.importKey('raw', b64d(OWNER_PUB), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
      const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, b64d(sig), te.encode(p));
      if (!ok || pay.d !== dev) return null;
      if (pay.e && pay.e * 1000 < Date.now()) return { expired: true };
      return pay;
    } catch { return null; }
  }
  if (!(window.crypto && crypto.subtle)) { document.body.innerHTML = '<p style="color:#fff;padding:40px;font:20px sans-serif">ბრაუზერი ძალიან ძველია</p>'; return; }
  const tok = ls.get('gnPass'), pay = tok ? await check(tok) : null;
  if (pay && !pay.expired) {
    boot();
    fetch('data/revoked.json?t=' + Date.now()).then(r => r.ok ? r.json() : []).then(list => { if (Array.isArray(list) && list.includes(pay.i)) { ls.del('gnPass'); location.reload(); } }).catch(() => {});
    return;
  }
  // ---- locked: show a QR for the owner to scan, wait for the pass ----
  const req = rnd(9), url = location.origin + location.pathname.replace(/[^/]*$/, '') + 'admin.html#r=' + req + '.' + dev;
  const el = document.createElement('div'); el.id = 'gate'; el.dataset.u = url;
  el.innerHTML = `<div class="gbox"><div class="gico">🔒</div><h1>პირადი ნავიგაცია</h1>
    <p>${pay && pay.expired ? 'დაშვების ვადა გავიდა. ' : ''}გასახსნელად მფლობელმა ეს კოდი თავისი ტელეფონით უნდა დაასკანეროს.</p>
    <div id="gqr">…</div><div class="gst" id="gst">ინტერნეტს ვუკავშირდები…</div>
    <div class="gcode"><input id="gcIn" placeholder="კოდი მფლობელისგან, მაგ. K7M4QX" maxlength="9" autocomplete="off" autocapitalize="characters"><button id="gcGo">გაგზავნა</button></div><div class="gst" id="gcSt"></div>
    ${ls.get('gnOwner') ? `<a class="gph gown" href="${url}">🔓 მფლობელი ვარ: რუკის გახსნა ამ ტელეფონზე</a>` : ''}
    ${ls.get('gnPair') ? '<a class="gph" href="phone.html">📍 ტელეფონიდან მისამართის გაგზავნა →</a>' : ''}</div>`;
  document.body.appendChild(el);
  const st = document.createElement('style');
  st.textContent = '#gate{position:fixed;inset:0;z-index:99999;background:#101317;color:#f4f6f8;display:grid;place-items:center;font-family:system-ui,sans-serif;text-align:center}.gbox{max-width:520px;padding:24px}.gico{font-size:54px}#gate h1{margin:6px 0 8px;font-size:30px}#gate p{color:#9aa3ae;font-size:18px;margin:0 0 18px}#gqr{background:#fff;border-radius:14px;padding:12px;width:290px;height:290px;margin:0 auto;display:grid;place-items:center;color:#111}#gqr svg{width:266px;height:266px}.gst{margin-top:16px;font-size:17px;color:#9aa3ae}.gst.ok{color:#2fbf71;font-weight:700}.gown{background:#2fbf71!important;color:#fff!important;font-weight:700!important;font-size:17px!important}.gcode{display:flex;gap:8px;max-width:340px;margin:18px auto 0}.gcode input{flex:1;min-width:0;height:52px;border-radius:12px;border:0;background:#2a3038;color:#f4f6f8;font-size:20px;padding:0 12px;letter-spacing:.12em;text-transform:uppercase}.gcode button{height:52px;border:0;border-radius:12px;background:#2f7bff;color:#fff;font-weight:700;font-size:17px;padding:0 16px}.gph{display:block;margin:22px auto 0;max-width:340px;padding:14px;border-radius:14px;background:#2f7bff;color:#fff;font-weight:700;font-size:17px;text-decoration:none}@media(min-width:700px){.gph{background:none;color:#9aa3ae;font-weight:400;font-size:15px}}';
  document.head.appendChild(st);
  try { await load('vendor/qrcode.js'); const q = qrcode(0, 'L'); q.addData(url); q.make(); document.getElementById('gqr').innerHTML = q.createSvgTag({ cellSize: 4, margin: 0, scalable: true }); } catch { document.getElementById('gqr').textContent = url; }
  await load(APP[0]);
  // Remote: the owner sends you a short code; you type it here, the request pops up on the owner's phone, the pass comes back here.
  let gcT = 0;
  document.getElementById('gcGo').onclick = async () => {
    const code = document.getElementById('gcIn').value.toUpperCase().replace(/[^A-Z0-9]/g, ''), s = document.getElementById('gcSt');
    if (code.length < 6) { s.textContent = 'კოდი 6 ასოა'; return; }
    const h = b64e(new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode('gn-inv:' + code)))).slice(0, 16);
    const send = () => GeoLink.shout('geonav/inv/' + h, te.encode(JSON.stringify({ r: req, d: dev })), 2);
    clearInterval(gcT); send(); gcT = setInterval(send, 6000); // repeat until the owner answers
    s.className = 'gst'; s.textContent = 'მოთხოვნა გაიგზავნა. ველოდები, რომ მფლობელმა დაადასტუროს…';
  };
  GeoLink.listen('geonav/acc/' + req, async m => {
    const t = td.decode(m), p = await check(t);
    if (!p || p.expired) return;
    ls.set('gnPass', t);
    const g = document.getElementById('gst'); g.className = 'gst ok'; g.textContent = '✓ დაშვება მიღებულია' + (p.n ? ' · ' + p.n : '');
    setTimeout(() => location.reload(), 900);
  }, n => { const g = document.getElementById('gst'); if (g && !g.classList.contains('ok')) g.textContent = n ? 'მფლობელის დაშვებას ველოდები…' : 'ინტერნეტს ვუკავშირდები…'; });
})();
