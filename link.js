/* GeoNav phone ↔ car link: a tiny MQTT-over-WebSocket client (no library) talking to free public brokers.
   The phone publishes its GPS fixes encrypted with AES-GCM; the key only lives in the QR code / link,
   so the broker (and anyone else listening) sees random bytes. Several brokers at once: whichever works. */
window.GeoLink = (() => {
  const BROKERS = window.GN_BROKERS || ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt', 'wss://test.mosquitto.org:8081/mqtt'];
  const te = new TextEncoder(), td = new TextDecoder();
  const s16 = b => [b.length >> 8, b.length & 255, ...b];
  const str = s => s16(te.encode(s));
  function pkt(type, body) {
    const l = []; let n = body.length;
    do { let d = n % 128; n = Math.floor(n / 128); if (n) d |= 128; l.push(d); } while (n);
    const out = new Uint8Array(1 + l.length + body.length); out[0] = type; out.set(l, 1); out.set(body, 1 + l.length); return out;
  }
  const b64u = {
    enc: b => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
    dec: s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0))
  };
  function rnd(n) { return crypto.getRandomValues(new Uint8Array(n)); }
  const easy = n => { const A = 'abcdefghijkmnpqrstuvwxyz23456789'; return Array.from(rnd(n), b => A[b & 31]).join(''); }; // no 0/O, 1/l/I: easy to type
  function newPair() { return { id: easy(10), key: b64u.enc(rnd(16)), otk: easy(16) }; }
  async function keyOf(k) { return crypto.subtle.importKey('raw', b64u.dec(k), 'AES-GCM', false, ['encrypt', 'decrypt']); }

  const ALL = new Set(); // when the network comes back or the screen wakes up, reconnect right away instead of waiting out the back-off
  const wake = () => ALL.forEach(c => c.now());
  window.addEventListener('online', wake); document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') wake(); });
  class Conn {
    constructor(url, topic, onMsg, onState) { Object.assign(this, { url, topic, onMsg, onState, up: false, wait: 1000, closed: false, rx: 0 }); ALL.add(this); this.open(); }
    open() {
      if (this.closed) return;
      let ws; try { ws = new WebSocket(this.url, 'mqtt'); } catch { return this.retry(); }
      this.ws = ws; ws.binaryType = 'arraybuffer'; let buf = new Uint8Array(0);
      clearTimeout(this.ct); this.ct = setTimeout(() => this.kick(ws), 10000); // a socket stuck "connecting" (car just woke up, weak signal): try again
      ws.onopen = () => {
        const body = [...str('MQTT'), 4, 0x02, 0, 30, ...str('gn' + b64u.enc(rnd(6)))];
        ws.send(pkt(0x10, Uint8Array.from(body)));
      };
      ws.onmessage = e => {
        this.rx = Date.now();
        const add = new Uint8Array(e.data), nb = new Uint8Array(buf.length + add.length); nb.set(buf); nb.set(add, buf.length); buf = nb;
        for (;;) { // split the stream into MQTT packets
          if (buf.length < 2) break;
          let mul = 1, len = 0, i = 1, d;
          do { if (i >= buf.length) return; d = buf[i++]; len += (d & 127) * mul; mul *= 128; } while (d & 128);
          if (buf.length < i + len) break;
          this.handle(buf[0], buf.subarray(i, i + len)); buf = buf.slice(i + len);
        }
      };
      ws.onclose = ws.onerror = () => { if (this.ws !== ws) return; this.ws = null; clearInterval(this.ping); if (this.up) { this.up = false; this.onState(); } this.retry(); };
    }
    retry() { if (this.closed) return; clearTimeout(this.rt); this.rt = setTimeout(() => this.open(), this.wait); this.wait = Math.min(this.wait * 2, 8000); }
    kick(ws) { if (this.ws !== ws || this.closed) return; if (this.up && Date.now() - this.rx < 70000) return; this.ws = null; clearInterval(this.ping); try { ws.close(); } catch {} if (this.up) { this.up = false; this.onState(); } this.retry(); }
    now() { if (this.closed || this.up) return; clearTimeout(this.rt); this.wait = 1000; if (!this.ws) this.open(); }
    handle(h, b) {
      const t = h >> 4;
      if (t === 2) { // CONNACK
        if (b[1] !== 0) return;
        this.up = true; this.wait = 1000; this.onState();
        if (this.onMsg) this.ws.send(pkt(0x82, Uint8Array.from([0, 1, ...str(this.topic), 0])));
        clearInterval(this.ping); this.rx = Date.now(); this.ping = setInterval(() => { try { this.ws && this.ws.send(Uint8Array.from([0xC0, 0])); } catch {} if (Date.now() - this.rx > 70000) this.kick(this.ws); }, 20000);
      } else if (t === 9) { // SUBACK: 0x80 = the broker refused the subscription
        this.subOk = b[2] !== 0x80; this.onState();
      } else if (t === 3 && this.onMsg) { // PUBLISH
        const tl = (b[0] << 8) | b[1]; let off = 2 + tl; if ((h >> 1) & 3) off += 2;
        this.seen = (this.seen || 0) + 1;
        this.onMsg(b.slice(off), td.decode(b.slice(2, 2 + tl)));
      }
    }
    send(payload, retain) { if (!this.up || !this.ws) return false; try { this.ws.send(pkt(retain ? 0x31 : 0x30, Uint8Array.from([...str(this.topic), ...payload]))); return true; } catch { return false; } }
    close() { this.closed = true; ALL.delete(this); clearInterval(this.ping); clearTimeout(this.rt); clearTimeout(this.ct); try { this.ws && this.ws.close(); } catch {} }
  }

  // Phone side: send({lat,lng,...}) to every connected broker
  async function sender(pair, onState) {
    const key = await keyOf(pair.key), topic = 'geonav/' + pair.id;
    const conns = BROKERS.map(u => new Conn(u, topic, null, () => onState && onState(conns.filter(c => c.up).length)));
    let seq = 0; const sid = b64u.enc(rnd(4));
    return {
      async send(obj, retain) {
        const iv = rnd(12), data = te.encode(JSON.stringify({ ...obj, s: ++seq, r: sid }));
        const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data));
        const msg = new Uint8Array(12 + ct.length); msg.set(iv); msg.set(ct, 12);
        return conns.map(c => c.send(msg, retain)).filter(Boolean).length;
      },
      up: () => conns.filter(c => c.up).length,
      close: () => conns.forEach(c => c.close())
    };
  }
  // Car side: onFix(obj) for each new fix (duplicates from several brokers are dropped)
  async function receiver(pair, onFix, onState) {
    const key = await keyOf(pair.key), topic = 'geonav/' + pair.id;
    let last = 0, lastR = null;
    const got = async m => {
      try {
        const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: m.slice(0, 12) }, key, m.slice(12));
        const o = JSON.parse(td.decode(pt));
        if (o.r === lastR && o.s <= last) return; // already had it from another broker
        last = o.s; lastR = o.r; onFix(o);
      } catch {}
    };
    const conns = BROKERS.map(u => new Conn(u, topic, got, () => onState && onState(conns.filter(c => c.up).length)));
    return { up: () => conns.filter(c => c.up).length, close: () => conns.forEach(c => c.close()) };
  }
  // OwnTracks app (runs in the background on the phone): it publishes owntracks/<user>/<device> to broker.emqx.io,
  // encrypted with libsodium secretbox (key = the password's bytes, zero-padded to 32). Needs vendor/nacl-fast.min.js.
  const OT_HOST = 'broker.emqx.io';
  function otConfig(pair) {
    return { _type: 'configuration', mode: 0, host: OT_HOST, port: 8883, tls: true, auth: false,
      clientId: 'gn' + pair.id, deviceId: 'phone', tid: 'GN', pubTopicBase: otTopic(pair),
      encryptionKey: pair.otk || pair.key, monitoring: 2, locatorInterval: 1, moveModeLocatorInterval: 1, locatorDisplacement: 0 };
  }
  const otTopic = pair => 'owntracks/gn' + pair.id + '/phone';
  const otUrl = pair => 'owntracks:///config?inline=' + btoa(JSON.stringify(otConfig(pair)));
  function receiverOT(pair, onFix, onState, onInfo) {
    const key = new Uint8Array(32); key.set(te.encode(pair.otk || pair.key).slice(0, 32));
    const info = k => onInfo && onInfo(k);
    let lastKey = '';
    const got = m => {
      try {
        let o = JSON.parse(td.decode(m));
        if (o._type === 'encrypted' && window.nacl) {
          const raw = Uint8Array.from(atob(o.data), c => c.charCodeAt(0));
          const pt = nacl.secretbox.open(raw.slice(24), raw.slice(0, 24), key); if (!pt) return info('badkey');
          o = JSON.parse(td.decode(pt)); o.__enc = 1;
        } else if (o._type === 'encrypted') return info('nonacl');
        if (o._type !== 'location' || typeof o.lat !== 'number') return info('other:' + o._type);
        if (o.tst && Math.abs(Date.now() / 1000 - o.tst) > 120) return info('stale');
        info(o.__enc ? 'ok' : 'plain');
        const k = o.tst + ',' + o.lat + ',' + o.lon; if (k === lastKey) return; lastKey = k;
        onFix({ la: o.lat, ln: o.lon, ac: o.acc, sp: o.vel != null ? o.vel / 3.6 : null, hd: o.cog });
      } catch {}
    };
    const conns = BROKERS.filter(u => u.includes(OT_HOST) || BROKERS.length === 1).map(u => new Conn(u, otTopic(pair), got, () => onState && onState(conns.filter(c => c.up).length)));
    return { up: () => conns.filter(c => c.up).length, seen: () => conns.reduce((a, c) => a + (c.seen || 0), 0), subRefused: () => conns.some(c => c.subOk === false), close: () => conns.forEach(c => c.close()) };
  }
  // Raw helpers (access control): listen on a topic / send one message a few times
  function listen(topic, cb, onState) { const conns = BROKERS.map(u => new Conn(u, topic, cb, () => onState && onState(conns.filter(c => c.up).length))); return { up: () => conns.filter(c => c.up).length, close: () => conns.forEach(c => c.close()) }; }
  async function shout(topic, bytes, times = 4) {
    const conns = BROKERS.map(u => new Conn(u, topic, null, () => {}));
    const t0 = Date.now(); while (!conns.some(c => c.up) && Date.now() - t0 < 10000) await new Promise(r => setTimeout(r, 200));
    let ok = 0;
    for (let i = 0; i < times; i++) { ok = Math.max(ok, conns.map(c => c.send(bytes)).filter(Boolean).length); await new Promise(r => setTimeout(r, 900)); }
    conns.forEach(c => c.close()); return ok;
  }
  return { newPair, sender, receiver, receiverOT, otUrl, otConfig, otTopic, b64u, listen, shout };
})();
