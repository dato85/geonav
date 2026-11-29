/* GeoNav — free OSM navigation for the Tesla browser.
   Map data © OpenStreetMap contributors (ODbL). Tiles: openstreetmap.org (dark via CSS filter). Search: Nominatim. Routing: OSRM demo server.
   Charger data: OpenStreetMap + Open Charge Map (CC BY 4.0, optional free API key). */
(() => {
'use strict';

const GE_BBOX = [41.0, 40.0, 43.6, 46.8]; // south, west, north, east (Georgia)
const OVERPASS_MIRRORS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
async function overpassPost(q) { // try free public mirrors in turn
  let err;
  for (const u of OVERPASS_MIRRORS) {
    try {
      const r = await fetch(u, { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
      if (r.ok) return await r.json();
      err = new Error('Overpass ' + r.status);
    } catch (e) { err = e; }
  }
  throw err;
}
const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
const OSRM = 'https://router.project-osrm.org/route/v1/driving/';
const OCM = 'https://api.openchargemap.io/v3/poi/';
const CAM_WARN_M = 400, OFF_ROUTE_M = 60, CHG_NEAR_ROUTE_M = 500;

const $ = id => document.getElementById(id);
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }
};
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function toast(msg, ms = 2500) {
  const t = $('toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => t.hidden = true, ms);
}
// Open Charge Map key: open the app once with ?ocm=YOUR_KEY and it is remembered.
const urlKey = new URLSearchParams(location.search).get('ocm');
if (urlKey) { store.set('ocmKey', urlKey); history.replaceState(null, '', location.pathname); }

/* ---------- Icons ---------- */
const SVG = (d, extra = '') => `<svg viewBox="0 0 48 48" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" ${extra}>${d}</svg>`;
const MAN_ICON = {
  right: SVG('<path d="M14 44V26a8 8 0 0 1 8-8h18"/><path d="M32 9l9 9-9 9"/>'),
  left: SVG('<path d="M34 44V26a8 8 0 0 0-8-8H8"/><path d="M16 9l-9 9 9 9"/>'),
  'slight right': SVG('<path d="M16 44V30l18-18"/><path d="M22 10h13v13"/>'),
  'slight left': SVG('<path d="M32 44V30L14 12"/><path d="M26 10H13v13"/>'),
  'sharp right': SVG('<path d="M14 6v22a8 8 0 0 0 8 8h0l16 6"/><path d="M28 44l11-2-3-11"/>', 'transform="scale(1,-1)"'),
  'sharp left': SVG('<path d="M34 6v22a8 8 0 0 1-8 8h0L10 42"/><path d="M20 44L9 42l3-11"/>', 'transform="scale(1,-1)"'),
  straight: SVG('<path d="M24 44V6"/><path d="M14 16L24 6l10 10"/>'),
  uturn: SVG('<path d="M34 44V20a10 10 0 0 0-20 0v20"/><path d="M6 32l8 9 8-9"/>'),
  roundabout: SVG('<circle cx="24" cy="22" r="9"/><path d="M24 44V31"/><path d="M31 15l9-9"/><path d="M32 6h8v8"/>'),
  arrive: '<svg viewBox="0 0 48 48"><circle cx="24" cy="20" r="14" fill="#fff"/><circle cx="24" cy="20" r="7" fill="#e5484d"/><path d="M24 34v12" stroke="#fff" stroke-width="5" stroke-linecap="round"/></svg>'
};
const iconFor = s => {
  const t = s.maneuver.type, m = s.maneuver.modifier;
  if (t === 'arrive') return MAN_ICON.arrive;
  if (t === 'roundabout' || t === 'rotary' || t === 'roundabout turn') return MAN_ICON.roundabout;
  return MAN_ICON[m] || MAN_ICON.straight;
};
const BOLT = '<svg viewBox="0 0 24 24" fill="#fff"><path d="M13 2L4 14h7l-1 8 9-12h-7z"/></svg>';
const CAM = '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.4" stroke-linejoin="round"><rect x="2" y="7" width="15" height="11" rx="2"/><path d="M17 11l5-3v9l-5-3"/><circle cx="9.5" cy="12.5" r="2.5"/></svg>';
const CAR = '<svg viewBox="0 0 60 60"><circle cx="30" cy="30" r="28" fill="#2f7bff" opacity=".25"/><path d="M30 8 L47 50 L30 41 L13 50Z" fill="#fff" stroke="#2f7bff" stroke-width="4" stroke-linejoin="round"/></svg>';

/* ---------- Map ---------- */
const last = store.get('lastView', { lat: 41.7151, lng: 44.8271, z: 13 }); // Tbilisi
const map = L.map('map', { zoomControl: false, zoomSnap: 0.5, rotate: true, bearing: 0, touchRotate: false, rotateControl: false, shiftKeyRotate: false, compassBearing: false }).setView([last.lat, last.lng], last.z);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19, className: 'dark-tiles', updateWhenZooming: false, updateWhenIdle: true, keepBuffer: 3,
  attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'}).addTo(map);
let lvT = 0;
map.on('moveend', () => { clearTimeout(lvT); lvT = setTimeout(() => { const c = map.getCenter(); store.set('lastView', { lat: c.lat, lng: c.lng, z: Math.round(map.getZoom()) }); }, 2000); });
const poiCanvas = L.canvas({ padding: 0.3, tolerance: 10 });
$('zoomIn').onclick = () => map.zoomIn();
$('zoomOut').onclick = () => map.zoomOut();
$('fs').onclick = () => {
  const d = document.documentElement;
  if (!document.fullscreenElement && d.requestFullscreen) d.requestFullscreen().catch(() => toast('სრული ეკრანი აქ არ მუშაობს'));
  else if (document.exitFullscreen) document.exitFullscreen();
};

function dist(a, b) { // metres, haversine
  const R = 6371000, r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
function bearing(a, b) {
  const r = Math.PI / 180, y = Math.sin((b.lng - a.lng) * r) * Math.cos(b.lat * r);
  const x = Math.cos(a.lat * r) * Math.sin(b.lat * r) - Math.sin(a.lat * r) * Math.cos(b.lat * r) * Math.cos((b.lng - a.lng) * r);
  return (Math.atan2(y, x) / r + 360) % 360;
}
const fmtDist = m => m >= 1000 ? (m / 1000).toFixed(m >= 10000 ? 0 : 1) + ' კმ' : Math.max(10, Math.round(m / 10) * 10) + ' მ';
const fmtTime = s => { const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60); return h ? `${h} სთ ${m} წთ` : `${m} წთ`; };
const fmtClock = s => new Date(Date.now() + s * 1000).toLocaleTimeString('ka-GE', { hour: '2-digit', minute: '2-digit', hour12: false });


/* ---------- Smooth movement: glide arrow + map between GPS fixes (≈30 fps) ---------- */
const anim = { from: null, to: null, t0: 0, dur: 1000, lastFix: 0, raf: 0, lastFrame: 0, cur: null };
const lerpAng = (a, b, k) => a + ((((b - a) % 360) + 540) % 360 - 180) * k;
function navZoom(kmh) { return kmh == null ? 17 : kmh < 35 ? 18 : kmh < 70 ? 17.5 : kmh < 100 ? 17 : 16.5; }
function glideTo(lat, lng, h, kmh) {
  const now = performance.now();
  anim.dur = Math.min(1300, Math.max(200, now - anim.lastFix || 1000)); anim.lastFix = now;
  anim.from = anim.cur || { lat, lng, h }; anim.to = { lat, lng, h, kmh }; anim.t0 = now;
  if (!followedOnce && follow) { followedOnce = true; map.setView([lat, lng], navigating ? navZoom(kmh) : Math.max(map.getZoom(), 16), { animate: false }); }
  if (!anim.raf) anim.raf = requestAnimationFrame(frame);
}
function frame(now) {
  anim.raf = 0;
  if (now - anim.lastFrame < 30) { anim.raf = requestAnimationFrame(frame); return; } // cap ~30 fps for weak hardware
  anim.lastFrame = now;
  const k = Math.min(1, (now - anim.t0) / anim.dur), f = anim.from, t = anim.to;
  const c = anim.cur = { lat: f.lat + (t.lat - f.lat) * k, lng: f.lng + (t.lng - f.lng) * k, h: lerpAng(f.h, t.h, k) };
  meMarker.setLatLng([c.lat, c.lng]);
  if (follow) {
    if (headingUp && (t.kmh == null || t.kmh > 5) && Math.abs(((-c.h - map.getBearing()) + 540) % 360 - 180) > 0.7) {
      map.setBearing(-c.h); $('compass').querySelector('svg').style.transform = `rotate(${map.getBearing()}deg)`;
    }
    const z = navigating ? navZoom(t.kmh) : map.getZoom();
    if (Math.abs(z - map.getZoom()) > 0.01) map.setView([c.lat, c.lng], z, { animate: false });
    else { // small pan: shift the map without resetting the view (cheap, keeps vectors in place)
      const off = map.latLngToContainerPoint([c.lat, c.lng]).subtract(map.getSize().divideBy(2));
      if (Math.abs(off.x) + Math.abs(off.y) > 0.5) map.panBy(off, { animate: false });
    }
  }
  const el = meMarker.getElement()?.querySelector('svg'); if (el) el.style.transform = `rotate(${(c.h + map.getBearing()) % 360}deg)`;
  if (k < 1) anim.raf = requestAnimationFrame(frame);
}

/* ---------- Heading-up (map turns with direction of travel) ---------- */
let headingUp = store.get('headingUp', true);
function setBearing(b) {
  if (Math.abs(((b - map.getBearing()) + 540) % 360 - 180) < 3) return; // ignore tiny jitter
  map.setBearing(b);
  $('compass').querySelector('svg').style.transform = `rotate(${map.getBearing()}deg)`;
}
function updateCompassBtn() { $('compass').classList.toggle('on', headingUp); $('hdgTg').classList.toggle('on', headingUp); }
updateCompassBtn();
$('compass').onclick = $('hdgTg').onclick = () => {
  headingUp = !headingUp; store.set('headingUp', headingUp); updateCompassBtn();
  if (!headingUp) setBearing(0); else if (follow) setBearing(-heading);
  toast(headingUp ? 'რუკა ბრუნავს მოძრაობის მიმართულებით' : 'ჩრდილოეთი ზემოთ');
};

/* ---------- Live location ---------- */
let followedOnce = false, me = null, prev = null, heading = 0, meMarker = null, follow = false, navigating = false;
function onPos(p, sim) {
  if (demo && !sim) return; // ignore real GPS while the demo drive runs
  prev = me;
  me = { lat: p.coords.latitude, lng: p.coords.longitude, speed: p.coords.speed, acc: p.coords.accuracy || 0, off: null };
  if (p.coords.heading != null && !isNaN(p.coords.heading) && (me.speed || 0) > 1) heading = p.coords.heading;
  else if (prev && dist(prev, me) > 4) heading = bearing(prev, me);
  // snap to the blue route line while navigating
  if (navigating && routeLine) {
    const sn = snapToRoute(me);
    me.off = sn.d;
    if (sn.d < SNAP_M) { me.lat = sn.lat; me.lng = sn.lng; heading = sn.bearing; roadLimit = limitNear(me); }
    else roadLimit = null;
  }
  if (!meMarker) meMarker = L.marker([me.lat, me.lng], { icon: L.divIcon({ className: 'car', html: CAR, iconSize: [52, 52] }), zIndexOffset: 1000, interactive: false }).addTo(map);
  const kmh = me.speed != null && me.speed >= 0 ? Math.round(me.speed * 3.6) : null;
  if (kmh != null) { $('spd').hidden = false; $('speed').textContent = kmh; }
  glideTo(me.lat, me.lng, heading, kmh);
  checkCameras();
  if (navigating) updateNav();
}
function setFollow(on) { if (on && !follow) followedOnce = false; follow = on; $('locate').classList.toggle('on', on); applyPitch(); }
$('locate').onclick = () => {
  setFollow(!follow);
  if (follow && me) map.setView([me.lat, me.lng], Math.max(map.getZoom(), 16));
  else if (follow) toast('მდებარეობას ვეძებ…');
};
map.on('dragstart', () => setFollow(false));

/* ---------- Search (Nominatim, on submit only: max 1 request per second policy) ---------- */
let destMarker = null;
$('searchForm').onsubmit = async e => {
  e.preventDefault();
  const q = $('q').value.trim(); if (!q) return;
  $('q').blur();
  const c = me || map.getCenter();
  const params = new URLSearchParams({
    q, format: 'jsonv2', limit: 8, addressdetails: 1, 'accept-language': 'ka,en', countrycodes: 'ge',
    viewbox: `${c.lng - 0.5},${c.lat + 0.5},${c.lng + 0.5},${c.lat - 0.5}`
  });
  const ul = $('results'); ul.innerHTML = '<li>ვეძებ…</li>'; ul.hidden = false; $('dstBox').hidden = true;
  try {
    let res = await (await fetch(NOMINATIM + '?' + params)).json();
    if (!res.length) { params.delete('countrycodes'); await new Promise(r => setTimeout(r, 1100)); res = await (await fetch(NOMINATIM + '?' + params)).json(); }
    ul.innerHTML = res.length ? '' : '<li>ვერ მოიძებნა</li>';
    res.forEach(r => {
      const li = document.createElement('li');
      const [first, ...rest] = r.display_name.split(', ');
      const name = r.name || first, addr = rest.slice(0, 4).join(', ');
      li.innerHTML = `${esc(name)}<small>${esc(addr)}</small>`;
      li.onclick = () => { ul.hidden = true; setDestination(+r.lat, +r.lon, name, addr); };
      ul.appendChild(li);
    });
  } catch (err) { ul.innerHTML = '<li>შეცდომა: ' + esc(err.message) + '</li>'; }
};
// Tap anywhere on the map: show what is there (shop, building, address) with a "go" button
let lastRev = 0;
map.on('click', async e => {
  if (!$('results').hidden && $('results').children.length) { $('results').hidden = true; return; }
  if (navigating || !$('settings').hidden) return;
  const el = document.createElement('div'); el.className = 'tapcard';
  el.innerHTML = '<div class="tc-name">…</div>';
  const pop = L.popup({ closeButton: true, autoPan: true, maxWidth: 320 }).setLatLng(e.latlng).setContent(el).openOn(map);
  // nearest labelled place we already have (malls, brands, fuel)
  let near = null, nd = 1e9;
  if (poiAll) for (const [lat, lng, name] of poiAll) { const d = dist({ lat, lng }, e.latlng); if (d < nd) { nd = d; near = { lat, lng, name }; } }
  const pxPerM = 256 * 2 ** map.getZoom() / (40075016 * Math.cos(e.latlng.lat * Math.PI / 180));
  let name = '', addr = '', at = e.latlng;
  if (near && nd * pxPerM < 30) { name = near.name; at = L.latLng(near.lat, near.lng); }
  try {
    await new Promise(r => setTimeout(r, Math.max(0, 1100 - (Date.now() - lastRev)))); lastRev = Date.now(); // Nominatim: max 1 request/second
    const q = new URLSearchParams({ lat: at.lat, lon: at.lng, format: 'jsonv2', zoom: 18, addressdetails: 1, 'accept-language': 'ka,en' });
    const r = await (await fetch('https://nominatim.openstreetmap.org/reverse?' + q)).json();
    const a = r.address || {};
    if (!name) name = r.name || [a.road, a.house_number].filter(Boolean).join(' ') || 'არჩეული წერტილი';
    addr = [a.road && a.road !== name ? a.road + (a.house_number ? ' ' + a.house_number : '') : '', a.suburb || a.city_district, a.city || a.town || a.village].filter(Boolean).join(', ');
  } catch { if (!name) name = 'არჩეული წერტილი'; }
  if (!map.hasLayer(pop)) return;
  el.innerHTML = `<div class="tc-name"></div><div class="tc-addr"></div><button class="btn on tc-go">წასვლა</button>`;
  el.querySelector('.tc-name').textContent = name;
  el.querySelector('.tc-addr').textContent = addr;
  el.querySelector('.tc-go').onclick = () => { map.closePopup(); setDestination(at.lat, at.lng, name, addr); };
  pop.update();
});
map.on('contextmenu', e => setDestination(e.latlng.lat, e.latlng.lng, 'არჩეული წერტილი', `${e.latlng.lat.toFixed(5)}, ${e.latlng.lng.toFixed(5)}`));

/* ---------- Routing (OSRM) ---------- */
let route = null, routeCasing = null, routeLine = null, dest = null, stepIdx = 0, lastReroute = 0;
async function setDestination(lat, lng, name, addr = '') {
  dest = { lat, lng, name };
  destMarker && destMarker.remove();
  destMarker = L.marker([lat, lng], { icon: L.divIcon({ className: '', html: '<div class="dest"></div>', iconSize: [40, 40] }) }).addTo(map);
  $('dstName').textContent = name; $('dstAddr').textContent = addr;
  $('rDist').textContent = $('rTime').textContent = $('rEta').textContent = '…';
  $('dstBox').hidden = false; $('chgOnRoute').hidden = true;
  if (!me) { map.setView([lat, lng], 15); toast('ველოდები GPS-ს, მერე გამოჩნდება მარშრუტი', 4000); waitForGps(); return; }
  await calcRoute(true);
}
function waitForGps() {
  const iv = setInterval(() => { if (!dest) clearInterval(iv); else if (me) { clearInterval(iv); calcRoute(true); } }, 1000);
}
let routes = [], altLines = [];
async function calcRoute(fit, reroute) {
  if (!me || !dest) return;
  try {
    const url = `${OSRM}${me.lng},${me.lat};${dest.lng},${dest.lat}?overview=full&geometries=geojson&steps=true&alternatives=${navigating ? 'false' : '3'}`;
    const j = await (await fetch(url)).json();
    if (j.code !== 'Ok' || !j.routes.length) throw new Error(j.message || j.code);
    routes = j.routes;
    selectRoute(0, fit);
    if (reroute) { toast('მარშრუტი გადაითვალა', 3000); beep(2, 660); }
    if (navigating) loadRouteLimits();
  } catch (err) { toast('მარშრუტი ვერ მოიძებნა: ' + err.message, 4000); }
}
function selectRoute(idx, fit) {
  route = routes[idx]; stepIdx = 0; voice.played.clear();
  altLines.forEach(l => l.remove()); altLines = [];
  routeCasing && routeCasing.remove(); routeLine && routeLine.remove();
  // alternatives: grey, tap to choose
  if (!navigating) routes.forEach((r, k) => {
    if (k === idx) return;
    const line = L.polyline(r.geometry.coordinates.map(([x, y]) => [y, x]), { color: '#8a939e', weight: 9, opacity: .8, bubblingMouseEvents: false })
      .on('click', () => selectRoute(k, false)).addTo(map);
    const diff = Math.round((r.duration - route.duration) / 60);
    line.bindTooltip(`${diff > 0 ? '+' : ''}${diff} წთ · ${fmtDist(r.distance)}`, { permanent: true, direction: 'center', className: 'altTip' });
    altLines.push(line);
  });
  const coords = route.geometry.coordinates.map(([x, y]) => [y, x]);
  routeCasing = L.polyline(coords, { color: '#0a2a66', weight: 14, opacity: .95, interactive: false }).addTo(map);
  routeLine = L.polyline(coords, { color: '#2f7bff', weight: 9, opacity: 1, interactive: false }).addTo(map);
  if (fit) fitRoute();
  $('rDist').textContent = fmtDist(route.distance);
  $('rTime').textContent = fmtTime(route.duration);
  $('rEta').textContent = fmtClock(route.duration);
  $('alts').hidden = routes.length < 2 || navigating;
  $('alts').innerHTML = routes.map((r, k) => `<button class="btn small ${k === idx ? 'on' : ''}" data-k="${k}">${fmtTime(r.duration)}<small>${fmtDist(r.distance)}</small></button>`).join('');
  $('alts').querySelectorAll('button').forEach(b => b.onclick = () => selectRoute(+b.dataset.k, false));
  countChargersOnRoute();
  if (navigating) updateNav();
}
function fitRoute() {
  if (!routeLine) return;
  setBearing(0); map.setPitch(0);
  const wide = innerWidth > 640;
  map.fitBounds(routeLine.getBounds(), { paddingTopLeft: [wide ? 480 : 30, wide ? 40 : 300], paddingBottomRight: [100, wide ? 130 : 160] });
}
function clearAll() {
  stopNav();
  route = dest = null;
  [routeLine, routeCasing, destMarker].forEach(l => l && l.remove());
  routeLine = routeCasing = destMarker = null;
  altLines.forEach(l => l.remove()); altLines = []; routes = [];
  $('dstBox').hidden = true; $('q').value = '';
}
$('clearRoute').onclick = clearAll;
$('startNav').onclick = () => {
  if (!route) { toast('ჯერ მარშრუტი არ არის'); return; }
  navigating = true; document.body.classList.add('nav'); loadRouteLimits(); drawChargers(); drawCams(); lastLayerRedraw = Date.now();
  altLines.forEach(l => l.remove()); altLines = []; $('alts').hidden = true;
  $('man').hidden = $('eta').hidden = false;
  setFollow(true); unlockAudio();
  if (me) map.setView([me.lat, me.lng], 17);
  updateNav();
};
let lastLayerRedraw = 0;
function stopNav() {
  stopDemo();
  const was = navigating;
  navigating = false;
  if (was) { drawChargers(); drawCams(); } document.body.classList.remove('nav');
  $('man').hidden = $('eta').hidden = $('street').hidden = true;
}
$('endNav').onclick = () => { stopNav(); fitRoute(); };
$('overview').onclick = () => { setFollow(false); fitRoute(); };

/* ---------- Turn-by-turn ---------- */
const MOD_KA = { left: 'მარცხნივ', right: 'მარჯვნივ', 'slight left': 'ოდნავ მარცხნივ', 'slight right': 'ოდნავ მარჯვნივ', 'sharp left': 'მკვეთრად მარცხნივ', 'sharp right': 'მკვეთრად მარჯვნივ', straight: 'პირდაპირ', uturn: 'შემობრუნება' };
function stepLabel(s) {
  const t = s.maneuver.type, m = s.maneuver.modifier;
  if (t === 'arrive') return 'დანიშნულების ადგილი';
  if (t === 'roundabout' || t === 'rotary') return `წრეზე, ${s.maneuver.exit || ''} გასასვლელი` + (s.name ? ` · ${s.name}` : '');
  return s.name || MOD_KA[m] || 'გააგრძელეთ';
}
let projCache = { line: null, pts: [] };
// Speed limit of the road you're on: OSM maxspeed of the roads along the route (fetched once per route)
// Georgian defaults when the tag is a zone: town 60, outside towns 90, motorway 110, living street 20.
let roadLimit = null, camLimit = null, limWays = [], limFor = null;
function parseMax(t) {
  const v = (t.maxspeed || '').trim();
  if (/^\d+$/.test(v)) return +v;
  if (/mph$/.test(v)) return Math.round(parseInt(v) * 1.609);
  const z = { 'GE:urban': 60, 'GE:rural': 90, 'GE:motorway': 110, 'GE:living_street': 20, walk: 20 }[v];
  if (z) return z;
  if (t.highway === 'motorway') return 110;
  if (t.highway === 'living_street') return 20;
  return null; // not tagged: better to show nothing than a guess
}
async function loadRouteLimits() {
  const r = route; if (!r || limFor === r) return; limFor = r; limWays = [];
  const c = r.geometry.coordinates, step = Math.max(1, Math.ceil(c.length / 250));
  const pts = c.filter((_, i) => i % step === 0 || i === c.length - 1).map(([x, y]) => `${y.toFixed(5)},${x.toFixed(5)}`).join(',');
  try {
    const js = await overpassPost(`[out:json][timeout:60];way(around:15,${pts})["highway"]["highway"!~"footway|path|cycleway|steps|pedestrian|track"];out tags geom;`);
    if (limFor !== r) return;
    limWays = js.elements.filter(w => w.geometry).map(w => {
      const g = w.geometry.map(p => map.project([p.lat, p.lon], 17));
      return { lim: parseMax(w.tags || {}), pts: g, bb: L.bounds(g).pad ? L.bounds(g) : null };
    });
  } catch (e) { limFor = null; limRetry = Date.now(); }
}
let limRetry = 0;
function limitNear(p) {
  if (!limWays.length) return null;
  const P = map.project([p.lat, p.lng], 17), tol = 25 / pxToM(p.lat);
  let best = Infinity, lim = null;
  for (const w of limWays) {
    const b = w.bb; if (b && (P.x < b.min.x - tol || P.x > b.max.x + tol || P.y < b.min.y - tol || P.y > b.max.y + tol)) continue;
    for (let i = 1; i < w.pts.length; i++) { const d = L.LineUtil.pointToSegmentDistance(P, w.pts[i - 1], w.pts[i]); if (d < best) { best = d; lim = w.lim; } }
  }
  return best <= tol ? lim : null;
}
function showLimit() { const v = camLimit || roadLimit; $('lim').hidden = !v; $('lim').textContent = v || ''; }
const SNAP_M = 40;
const pxToM = lat => 40075016 * Math.cos(lat * Math.PI / 180) / (256 * 2 ** 17);
function snapToRoute(p) {
  if (projCache.line !== routeLine) projCache = { line: routeLine, pts: routeLine.getLatLngs().map(ll => map.project(ll, 17)) };
  const pts = projCache.pts, P = map.project([p.lat, p.lng], 17);
  let best = Infinity, bp = null, bi = 1;
  for (let i = 1; i < pts.length; i++) {
    const c = L.LineUtil.closestPointOnSegment(P, pts[i - 1], pts[i]), d = P.distanceTo(c);
    if (d < best) { best = d; bp = c; bi = i; }
  }
  const ll = map.unproject(bp, 17), a = map.unproject(pts[bi - 1], 17), b = map.unproject(pts[bi], 17);
  return { lat: ll.lat, lng: ll.lng, d: best * pxToM(p.lat), bearing: bearing(a, b), seg: bi - 1 };
}
function distToRoute(p) {
  if (projCache.line !== routeLine) projCache = { line: routeLine, pts: routeLine.getLatLngs().map(ll => map.project(ll, 17)) };
  let best = Infinity; const pts = projCache.pts;
  const P = map.project([p.lat, p.lng], 17);
  for (let i = 1; i < pts.length; i++) {
    const d = L.LineUtil.pointToSegmentDistance(P, pts[i - 1], pts[i]);
    if (d < best) best = d;
  }
  return best * 40075016 * Math.cos(p.lat * Math.PI / 180) / (256 * 2 ** 17);
}
function updateNav() {
  if (!route || !me) return;
  if (limFor !== route && Date.now() - limRetry > 60000) loadRouteLimits();
  if (Date.now() - lastLayerRedraw > 60000) { lastLayerRedraw = Date.now(); drawChargers(); drawCams(); }
  const off = me.off ?? distToRoute(me);
  if (off > OFF_ROUTE_M && me.acc < 60 && Date.now() - lastReroute > 15000) { // skip on jumpy Wi-Fi location
    lastReroute = Date.now(); calcRoute(false, true); return;
  }
  const steps = route.legs[0].steps;
  if (stepIdx === 0) stepIdx = 1; // step 0 is "depart"; show the first real manoeuvre
  while (stepIdx < steps.length - 1) {
    const [x, y] = steps[stepIdx].maneuver.location;
    if (dist(me, { lat: y, lng: x }) < 25) { stepIdx++; } else break;
  }
  const next = steps[Math.min(stepIdx, steps.length - 1)];
  const [x, y] = next.maneuver.location;
  const d = dist(me, { lat: y, lng: x });
  $('manIcon').innerHTML = iconFor(next);
  $('manDist').textContent = fmtDist(d);
  $('manRoad').textContent = stepLabel(next);
  const after = steps[stepIdx + 1];
  $('then').hidden = !after;
  if (after) $('then').innerHTML = `შემდეგ ${iconFor(after)} ${esc(fmtDist(next.distance))}`;
  const cur = steps[Math.max(0, stepIdx - 1)];
  $('street').hidden = !cur.name; $('street').textContent = cur.name || '';
  voice.maybeSay(stepIdx, d);
  let rem = d, dur = d / Math.max(next.distance, 1) * next.duration;
  for (let i = stepIdx + 1; i < steps.length; i++) { rem += steps[i].distance; dur += steps[i].duration; }
  $('eArr').textContent = fmtClock(dur);
  $('eMin').textContent = fmtTime(dur);
  $('eKm').textContent = fmtDist(rem);
  if (next.maneuver.type === 'arrive' && d < 30) { toast('მიხვედით!', 5000); clearAll(); }
}

/* ---------- Audio: beeps now; user-recorded Georgian clips go here later ---------- */
let actx = null, muted = store.get('muted', false);
$('mute').classList.toggle('off', muted);
function setMuted(v) { muted = v; store.set('muted', muted); $('mute').classList.toggle('off', muted); $('soundTg').classList.toggle('on', !muted); }
setMuted(muted);
$('mute').onclick = () => setMuted(!muted);
$('soundTg').onclick = () => setMuted(!muted);
function unlockAudio() { if (!actx) try { actx = new (window.AudioContext || window.webkitAudioContext)(); } catch {} if (actx && actx.state === 'suspended') actx.resume(); }
document.addEventListener('pointerdown', unlockAudio, { once: true });
function beep(times = 2, freq = 1200) {
  if (!actx || muted) return;
  for (let i = 0; i < times; i++) {
    const o = actx.createOscillator(), g = actx.createGain();
    o.frequency.value = freq; o.connect(g); g.connect(actx.destination);
    const t = actx.currentTime + i * 0.3;
    g.gain.setValueAtTime(0.4, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
    o.start(t); o.stop(t + 0.25);
  }
}
const voice = {
  played: new Set(),
  maybeSay(idx, d) {
    for (const th of [500, 150]) {
      const key = idx + ':' + th;
      if (d < th && !this.played.has(key)) { this.played.add(key); beep(th === 150 ? 2 : 1, 880); }
    }
  }
};

/* ---------- Overpass (cached 24h) ---------- */
async function overpass(key, q) {
  const c = store.get(key);
  if (c && Date.now() - c.t < 864e5) return c.d;
  const body = `[out:json][timeout:60];(${q});out center tags;`;
  const d = (await overpassPost(body)).elements.map(e => ({ id: e.type + e.id, lat: e.lat ?? e.center.lat, lng: e.lon ?? e.center.lon, tags: e.tags || {} }));
  store.set(key, { t: Date.now(), d });
  return d;
}
const bb = GE_BBOX.join(',');

/* ---------- Chargers: locations from OSM + Open Charge Map ---------- */
let chargers = null, chargerLayer = null, chargersOn = store.get('chargersOn', true);
async function loadChargers() {
  if (chargers) return chargers;
  const out = [];
  try {
    (await overpass('osm_chargers', `nwr["amenity"="charging_station"](${bb});`)).forEach(p => {
      const t = p.tags;
      const plugs = Object.keys(t).filter(k => /^socket:[^:]+$/.test(k)).map(k => k.slice(7).replace(/_/g, ' ')).join(', ');
      out.push({ lat: p.lat, lng: p.lng, name: t.name || t.operator || t.brand || 'დამტენი', op: t.operator || t.brand || '', plugs, src: 'osm' });
    });
  } catch (e) { toast('OSM დამტენები ვერ ჩაიტვირთა'); }
  const key = store.get('ocmKey');
  if (key) try {
    const c = store.get('ocm_chargers');
    let list = c && Date.now() - c.t < 864e5 ? c.d : null;
    if (!list) {
      const r = await fetch(`${OCM}?output=json&countrycode=GE&maxresults=5000&compact=true&verbose=false&key=${encodeURIComponent(key)}`);
      if (!r.ok) throw new Error('OCM ' + r.status);
      list = (await r.json()).map(p => ({ lat: p.AddressInfo.Latitude, lng: p.AddressInfo.Longitude, name: p.AddressInfo.Title, op: '', plugs: (p.Connections || []).map(c => c.PowerKW ? c.PowerKW + ' kW' : '').filter(Boolean).join(', '), src: 'ocm' }));
      store.set('ocm_chargers', { t: Date.now(), d: list });
    }
    list.forEach(p => { if (!out.some(o => dist(o, p) < 60)) out.push(p); }); // skip duplicates of OSM points
  } catch (e) { toast('Open Charge Map ვერ ჩაიტვირთა'); }
  return chargers = out;
}
async function drawChargers() {
  chargerLayer && chargerLayer.remove(); chargerLayer = null;
  $('toggleChargers').classList.toggle('on', chargersOn);
  if (!chargersOn) return;
  const pts = await loadChargers();
  if (!chargersOn) return;
  const near = q => !navigating || !me || dist(me, q) < 6000;
  chargerLayer = L.layerGroup(pts.filter(near).map(p => L.circleMarker([p.lat, p.lng], { renderer: poiCanvas, bubblingMouseEvents: false, radius: 9, weight: 3, color: '#fff', fillColor: p.src === 'ocm' ? '#0f7a8a' : '#1f9d55', fillOpacity: 1 })
    .bindPopup(`<b>${esc(p.name)}</b>${p.op && p.op !== p.name ? '<br>' + esc(p.op) : ''}${p.plugs ? '<br>🔌 ' + esc(p.plugs) : ''}<br><small style="color:#9aa3ae">${p.src === 'ocm' ? 'Open Charge Map (CC BY 4.0)' : 'OpenStreetMap'}</small><button class="btn on" data-go="${p.lat},${p.lng}" data-name="${esc(p.name)}">წასვლა</button>`))).addTo(map);
}
$('toggleChargers').onclick = () => { chargersOn = !chargersOn; store.set('chargersOn', chargersOn); drawChargers(); };
async function countChargersOnRoute() {
  if (!routeLine) return;
  const pts = await loadChargers(), b = routeLine.getBounds().pad(0.05);
  const n = pts.filter(p => b.contains([p.lat, p.lng]) && distToRoute(p) < CHG_NEAR_ROUTE_M).length;
  $('chgOnRoute').hidden = !n;
  $('chgOnRoute').innerHTML = `<i>⚡</i>${n} დამტენი მარშრუტთან`;
}
map.on('popupopen', e => {
  const el = e.popup.getElement();
  const go = el.querySelector('[data-go]');
  if (go) go.onclick = () => { const [a, b] = go.dataset.go.split(',').map(Number); map.closePopup(); setDestination(a, b, go.dataset.name || 'დამტენი', 'დამტენი'); };
  const del = el.querySelector('[data-delcam]');
  if (del) del.onclick = () => { userCams = userCams.filter(c => c.id !== del.dataset.delcam); store.set('userCams', userCams); map.closePopup(); drawCams(); };
});

/* ---------- Speed cameras ---------- */
let osmCams = [], userCams = store.get('userCams', []), camLayer = null, camsOn = store.get('camsOn', true);
function drawCams() {
  camLayer && camLayer.remove(); camLayer = null;
  $('myCamsInfo').textContent = 'ჩემი კამერები: ' + userCams.length;
  $('toggleCams').classList.toggle('on', camsOn);
  if (!camsOn) return;
  camLayer = L.layerGroup([
    ...osmCams.filter(c => !navigating || !me || dist(me, c) < 6000).map(c => L.circleMarker([c.lat, c.lng], { renderer: poiCanvas, bubblingMouseEvents: false, radius: 8, weight: 3, color: '#fff', fillColor: '#ff4d55', fillOpacity: 1 }).bindPopup(`სიჩქარის კამერა${c.tags.maxspeed ? '<br>ლიმიტი: ' + esc(c.tags.maxspeed) : ''}<br><small style="color:#9aa3ae">OpenStreetMap</small>`)),
    ...userCams.map(c => L.marker([c.lat, c.lng], { zIndexOffset: 2000, icon: L.divIcon({ className: '', html: `<div class="cam user">${CAM}</div>`, iconSize: [30, 30] }) }).bindPopup(`ჩემი დამატებული კამერა<button class="btn end" data-delcam="${esc(c.id)}">წაშლა</button>`))
  ]).addTo(map);
}
async function loadCams() {
  try { osmCams = await overpass('osm_cams', `node["highway"="speed_camera"](${bb});`); }
  catch (err) { toast('კამერები ვერ ჩაიტვირთა'); }
  drawCams();
}
$('toggleCams').onclick = () => { camsOn = !camsOn; store.set('camsOn', camsOn); drawCams(); };
function removeUserCam(id) {
  userCams = userCams.filter(c => c.id !== id); store.set('userCams', userCams); drawCams(); checkCameras();
  toast('კამერა წაიშალა');
}
$('addCam').onclick = () => {
  closeSettings();
  const p = me || map.getCenter();
  const near = userCams.find(c => dist(p, c) < 50);
  if (near) { removeUserCam(near.id); return; }
  const cam = { id: 'u' + Date.now(), lat: p.lat, lng: p.lng };
  userCams.push(cam); store.set('userCams', userCams); drawCams();
  toastAction(me ? 'კამერა დაემატა' : 'კამერა დაემატა რუკის ცენტრში', 'გაუქმება', () => removeUserCam(cam.id));
};
function toastAction(msg, label, fn) {
  const t = $('toast'); t.innerHTML = ''; t.append(msg + ' ');
  const b = document.createElement('button'); b.className = 'btn'; b.textContent = label; b.style.marginLeft = '12px'; b.style.minHeight = '48px';
  b.onclick = () => { t.hidden = true; fn(); }; t.appendChild(b); t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => t.hidden = true, 6000);
}
const warned = new Set();
function checkCameras() {
  if (!camsOn || !me) { $('camw').hidden = true; camLimit = null; showLimit(); return; }
  let nearest = null, nd = Infinity;
  for (const c of [...osmCams, ...userCams]) { const d = dist(me, c); if (d < nd) { nd = d; nearest = c; } }
  if (nearest && nd < CAM_WARN_M) {
    $('camw').hidden = false; $('camw').innerHTML = `${CAM}კამერა ${Math.round(nd / 10) * 10} მ`;
    if (userCams.includes(nearest)) {
      const b = document.createElement('button'); b.className = 'btn'; b.textContent = '✕ წაშლა';
      b.style.cssText = 'min-height:44px;margin-left:8px;font-size:18px;background:#0006;border-color:#fff6';
      b.onclick = () => removeUserCam(nearest.id); $('camw').appendChild(b);
    }
    const lim = parseInt(nearest.tags?.maxspeed);
    camLimit = lim || null; showLimit();
    if (!warned.has(nearest.id)) { warned.add(nearest.id); beep(3, 1400); }
  } else {
    $('camw').hidden = true; camLimit = null; showLimit();
    if (nearest && nd > CAM_WARN_M * 2) warned.delete(nearest.id);
  }
}


/* ---------- 2D / 3D ---------- */
let view = store.get('view', '2d');
function applyPitch() { map.setPitch(view === '3d' && follow ? 50 : 0); }
function setView3d(v) {
  view = v; store.set('view', v);
  $('view3d').textContent = v === '3d' ? '2D' : '3D';
  $('view3d').title = v === '3d' ? 'ბრტყელი ხედი' : '3D ხედი';
  document.querySelectorAll('#viewSeg button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
  if (v === '3d' && !follow && me) { setFollow(true); map.setView([me.lat, me.lng], Math.max(map.getZoom(), 16)); }
  applyPitch();
}
$('view3d').onclick = () => setView3d(view === '3d' ? '2d' : '3d');
document.querySelectorAll('#viewSeg button').forEach(b => b.onclick = () => setView3d(b.dataset.v));
setView3d(view);

/* ---------- Day / night ---------- */
function sunTimes(lat, lng, date = new Date()) { // sunrise equation (≈1 min accuracy)
  const r = Math.PI / 180, JD = date / 864e5 + 2440587.5;
  const n = Math.ceil(JD - 2451545 + 0.0008), Js = n - lng / 360;
  const M = (357.5291 + 0.98560028 * Js) % 360;
  const C = 1.9148 * Math.sin(M * r) + 0.02 * Math.sin(2 * M * r) + 0.0003 * Math.sin(3 * M * r);
  const lam = (M + C + 282.9372) % 360;
  const Jt = 2451545 + Js + 0.0053 * Math.sin(M * r) - 0.0069 * Math.sin(2 * lam * r);
  const dec = Math.asin(Math.sin(lam * r) * Math.sin(23.44 * r));
  const cw = (Math.sin(-0.833 * r) - Math.sin(lat * r) * Math.sin(dec)) / (Math.cos(lat * r) * Math.cos(dec));
  if (cw < -1 || cw > 1) return null;
  const w = Math.acos(cw) / r, toDate = j => new Date((j - 2440587.5) * 864e5);
  return { rise: toDate(Jt - w / 360), set: toDate(Jt + w / 360) };
}
let theme = store.get('theme', 'auto');
const hm = d => d.toLocaleTimeString('ka-GE', { hour: '2-digit', minute: '2-digit', hour12: false });
function applyTheme() {
  let mode = theme;
  const p = me || map.getCenter(), st = sunTimes(p.lat, p.lng);
  if (st) $('sunInfo').textContent = `მზის ამოსვლა ${hm(st.rise)} · ჩასვლა ${hm(st.set)}`;
  if (mode === 'auto') { const now = new Date(); mode = st && now > st.rise && now < st.set ? 'day' : 'night'; }
  document.body.classList.toggle('day', mode === 'day');
  document.body.classList.toggle('night', mode !== 'day');
  document.querySelectorAll('#themeSeg button').forEach(b => b.classList.toggle('on', b.dataset.v === theme));
  curMode = mode; applyMapB();
}
let curMode = 'night';
const MAPB_DEF = { day: 72, night: 85 };
function applyMapB() {
  const v = store.get('mapB_' + curMode, MAPB_DEF[curMode]);
  document.body.style.setProperty('--mapb', v / 100);
  $('mapB').value = v; $('mapBv').textContent = v + '%';
}
$('mapB').oninput = () => { store.set('mapB_' + curMode, +$('mapB').value); applyMapB(); };
document.querySelectorAll('#themeSeg button').forEach(b => b.onclick = () => { theme = b.dataset.v; store.set('theme', theme); applyTheme(); });
applyTheme(); setInterval(applyTheme, 5 * 60 * 1000);

/* ---------- Settings panel ---------- */
function openSettings() { $('settings').hidden = $('setBg').hidden = false; $('ocmKey').value = store.get('ocmKey', '') || ''; }
function closeSettings() { $('settings').hidden = $('setBg').hidden = true; }
$('gear').onclick = openSettings;
$('closeSet').onclick = $('setBg').onclick = closeSettings;
$('ocmKey').onchange = () => {
  const k = $('ocmKey').value.trim(); store.set('ocmKey', k || null);
  localStorage.removeItem('ocm_chargers'); chargers = null; drawChargers();
  toast(k ? 'გასაღები შენახულია' : 'გასაღები წაიშალა');
};
let clearArmed = 0;
$('clearCams').onclick = () => {
  if (!userCams.length) return;
  if (Date.now() - clearArmed > 4000) { clearArmed = Date.now(); toast('დააჭირე ისევ, რომ ყველა წაიშალოს'); return; }
  userCams = []; store.set('userCams', userCams); drawCams(); checkCameras(); toast('ყველა ჩემი კამერა წაიშალა');
};

/* ---------- Demo drive: the arrow drives along the route (for testing on a computer) ---------- */
let demo = null;
function startDemo() {
  if (!route) { toast('ჯერ აირჩიე დანიშნულება'); return; }
  const pts = routeLine.getLatLngs().map(ll => ({ lat: ll.lat, lng: ll.lng }));
  let seg = 1, along = 0, SPEED = 14; const TICK = 1000; // speed follows the road's limit; 1 fix per second like real GPS, glide fills in
  closeSettings();
  if (!navigating) $('startNav').click();
  demo = setInterval(() => {
    SPEED = (roadLimit || 50) / 3.6;
    let step = SPEED * TICK / 1000;
    while (seg < pts.length) {
      const L1 = dist(pts[seg - 1], pts[seg]);
      if (along + step <= L1) { along += step; break; }
      step -= L1 - along; along = 0; seg++;
    }
    if (seg >= pts.length) { stopDemo(); return; }
    const a = pts[seg - 1], b = pts[seg], L1 = dist(a, b) || 1, t = along / L1;
    onPos({ coords: { latitude: a.lat + (b.lat - a.lat) * t, longitude: a.lng + (b.lng - a.lng) * t, speed: SPEED, heading: bearing(a, b), accuracy: 5 } }, true);
  }, TICK);
  $('demoBtn').textContent = 'დემოს გაჩერება';
  toast('დემო მგზავრობა: ისარი მარშრუტს მიჰყვება');
}
function stopDemo() {
  if (!demo) return;
  clearInterval(demo); demo = null;
  $('demoBtn').textContent = 'დემო მგზავრობა მარშრუტზე';
}
$('demoBtn').onclick = () => demo ? stopDemo() : startDemo();

/* ---------- Places & brands (malls, McDonald's, fuel...) from OSM, visible area only ---------- */
const POI_MINZ = 15;
let poisOn = store.get('poisOn', true), poiLayer = L.layerGroup().addTo(map), poiTimer = null;
const POI_GLYPH = {
  mall: '<path d="M6 8h12l-1 12H7z"/><path d="M9 8a3 3 0 0 1 6 0"/>',
  food: '<path d="M7 3v8M5 3v5a2 2 0 0 0 4 0V3M7 11v10M16 3c-2 1-3 4-3 7h3v11"/>',
  fuel: '<path d="M5 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16M4 21h12M7 9h6M15 8l3 3v7a1.5 1.5 0 0 0 3 0V9l-3-3"/>',
  market: '<path d="M3 4h3l2 11h10l2-8H7"/><circle cx="9" cy="19" r="1.5"/><circle cx="17" cy="19" r="1.5"/>',
  bank: '<path d="M3 10l9-6 9 6M5 10v8M10 10v8M14 10v8M19 10v8M3 20h18"/>',
  brand: '<circle cx="12" cy="12" r="4"/>'
};
function poiCat(t) {
  if (t.shop === 'mall' || t.shop === 'department_store') return ['mall', '#9b5de5'];
  if (t.amenity === 'fuel') return ['fuel', '#f59e0b'];
  if (/^(fast_food|restaurant|cafe)$/.test(t.amenity || '')) return ['food', '#ef4444'];
  if (/^(supermarket|convenience)$/.test(t.shop || '')) return ['market', '#16a34a'];
  if (t.amenity === 'bank') return ['bank', '#0ea5e9'];
  return ['brand', '#3b82f6'];
}
let poiAll = null, poiLoading = false;
async function loadAllPois() { // whole Georgia once, cached 7 days (compact)
  if (poiAll || poiLoading) return;
  const c = store.get('poi_all');
  if (c && Date.now() - c.t < 7 * 864e5) { poiAll = c.d; return; }
  poiLoading = true;
  try {
    const q = `[out:json][timeout:120];(nwr["shop"~"^(mall|department_store|supermarket)$"]["name"](${bb});nwr["brand"]["name"](${bb});nwr["amenity"="fuel"](${bb}););out center tags;`;
    const js = await overpassPost(q);
    poiAll = [];
    for (const e of js.elements) {
      const lat = e.lat ?? e.center?.lat, lng = e.lon ?? e.center?.lon, t = e.tags || {};
      const name = t['name:ka'] || t.name || t.brand; if (!name || lat == null) continue;
      const [cat] = poiCat(t);
      poiAll.push([+lat.toFixed(5), +lng.toFixed(5), name, cat]);
    }
    store.set('poi_all', { t: Date.now(), d: poiAll });
  } catch (e) { setTimeout(() => { poiLoading = false; refreshPois(); }, 60000); return; }
  poiLoading = false;
}
const CAT_COL = { mall: '#9b5de5', fuel: '#f59e0b', food: '#ef4444', market: '#16a34a', bank: '#0ea5e9', brand: '#3b82f6' };
async function refreshPois() {
  poiLayer.clearLayers();
  if (!poisOn || map.getZoom() < POI_MINZ) return;
  if (!poiAll) { await loadAllPois(); if (!poiAll) return; poiLayer.clearLayers(); if (!poisOn || map.getZoom() < POI_MINZ) return; }
  const b2 = map.getBounds().pad(0.1), shown = [];
  for (const [lat, lng, name, cat] of poiAll) {
    if (!b2.contains([lat, lng])) continue;
    const p = { lat, lng, name, cat, big: cat === 'mall' };
    if (shown.some(q => q.name === name && dist(q, p) < 150)) continue;
    shown.push(p); if (shown.length >= (navigating ? 40 : 120)) break;
  }
  for (const p of shown) {
    L.marker([p.lat, p.lng], { interactive: false, keyboard: false, zIndexOffset: p.big ? 500 : 0,
      icon: L.divIcon({ className: '', iconSize: null, iconAnchor: [14, 14],
        html: `<div class="poi${p.big ? ' big' : ''}"><i style="background:${CAT_COL[p.cat]}"><svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${POI_GLYPH[p.cat]}</svg></i><span>${esc(p.name)}</span></div>` }) }).addTo(poiLayer);
  }
}
let poiLast = 0;
map.on('moveend zoomend', () => {
  if (navigating) { if (Date.now() - poiLast > 5000) { poiLast = Date.now(); refreshPois(); } return; } // throttle while driving
  clearTimeout(poiTimer); poiTimer = setTimeout(refreshPois, 700);
});
$('poiTg').classList.toggle('on', poisOn);
setTimeout(loadAllPois, 4000); // fetch in background after chargers/cameras
$('poiTg').onclick = () => { poisOn = !poisOn; store.set('poisOn', poisOn); $('poiTg').classList.toggle('on', poisOn); refreshPois(); };
refreshPois();

/* ---------- Saved places: Home / Work ---------- */
const PL = { home: { btn: 'plHome', info: 'homeInfo', name: 'სახლი' }, work: { btn: 'plWork', info: 'workInfo', name: 'სამსახური' } };
function drawPlaces() {
  for (const k in PL) {
    const p = store.get('place_' + k);
    $(PL[k].btn).classList.toggle('unset', !p);
    $(PL[k].info).textContent = p ? (p.addr || p.name) : 'არ არის შენახული';
  }
}
function goPlace(k) {
  const p = store.get('place_' + k);
  if (!p) { toast(`${PL[k].name} ჯერ არ არის შენახული. მოძებნე მისამართი და დააჭირე „შენახვა როგორც ${PL[k].name}“`, 5000); return; }
  $('results').hidden = true;
  setDestination(p.lat, p.lng, PL[k].name, p.addr || p.name);
}
function savePlace(k) {
  if (!dest) return;
  store.set('place_' + k, { lat: dest.lat, lng: dest.lng, name: dest.name, addr: $('dstAddr').textContent ? `${dest.name}, ${$('dstAddr').textContent}` : dest.name });
  drawPlaces(); toast(`შენახულია: ${PL[k].name}`);
}
$('plHome').onclick = () => goPlace('home');
$('plWork').onclick = () => goPlace('work');
$('saveHome').onclick = () => savePlace('home');
$('saveWork').onclick = () => savePlace('work');
$('clearHome').onclick = () => { localStorage.removeItem('place_home'); drawPlaces(); toast('სახლი წაიშალა'); };
$('clearWork').onclick = () => { localStorage.removeItem('place_work'); drawPlaces(); toast('სამსახური წაიშალა'); };
drawPlaces();

loadCams();
drawChargers();
const fromParam = new URLSearchParams(location.search).get('from'); // testing: ?from=lat,lng sets a fixed start point
if (fromParam) { const [la, ln] = fromParam.split(',').map(Number); onPos({ coords: { latitude: la, longitude: ln, speed: 0, accuracy: 5 } }); setFollow(true); }
else if ('geolocation' in navigator) {
  navigator.geolocation.watchPosition(onPos, e => toast('GPS: ' + e.message), { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 });
} else toast('GPS მიუწვდომელია');
})();
