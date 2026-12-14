/* GeoNav — free OSM navigation for the Tesla browser.
   Map data © OpenStreetMap contributors (ODbL). Vector map: OpenFreeMap / OpenMapTiles via MapLibre GL. Search: Nominatim. Routing: OSRM demo server.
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
      if (r.ok) { const j = await r.json(); if (!/runtime error|timed out|out of memory/i.test(j.remark || '')) return j; err = new Error('Overpass partial'); continue; }
      err = new Error('Overpass ' + r.status);
    } catch (e) { err = e; }
  }
  throw err;
}
const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
const OSRM = 'https://router.project-osrm.org/route/v1/driving/';
const OSRM2 = 'https://routing.openstreetmap.de/routed-car/route/v1/driving/'; // second free OSRM server: ask both, take whichever answers first
const OCM = 'https://api.openchargemap.io/v3/poi/';
const CAM_WARN_M = 200, OFF_ROUTE_M = 35, CHG_NEAR_ROUTE_M = 500;

const $ = id => document.getElementById(id);
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) {
    const j = JSON.stringify(v);
    try { localStorage.setItem(k, j); return; } catch {}
    // storage full: free space step by step (camera cache comes back from the server; learned traffic last), never your settings or chargers
    for (const x of ['osm_cams', 'osm_cams2', 'spd']) {
      if (x === k || localStorage.getItem(x) == null) continue;
      if (k === 'spd') return; // learned traffic is the big one: just keep it in memory instead of throwing other things away
      localStorage.removeItem(x);
      try { localStorage.setItem(k, j); return; } catch {}
    }
  }
};
const TT_KEY = ''; // TomTom has no live traffic in Georgia: off (a key typed in settings still works)
function ttKey() { return (store.get('ttKey', '') || TT_KEY).trim(); }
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
// Your position marker: pick shape + colour in settings
const CAR_COL = { blue: '#2f7bff', red: '#e5484d', white: '#f2f4f7', green: '#22c55e', orange: '#f59e0b' };
const CAR_SHAPES = {
  arrow: c => `<circle cx="30" cy="30" r="28" fill="${c}" opacity=".25"/><path d="M30 8 L47 50 L30 41 L13 50Z" fill="#fff" stroke="${c}" stroke-width="4" stroke-linejoin="round"/>`,
  nav: c => `<circle cx="30" cy="30" r="27" fill="#000" opacity=".18"/><path d="M30 6 L51 52 L30 41 L9 52Z" fill="${c}" stroke="#fff" stroke-width="3.5" stroke-linejoin="round"/>`,
  car: c => `<ellipse cx="30" cy="31" rx="16" ry="27" fill="#000" opacity=".25"/>
    <rect x="17" y="5" width="26" height="50" rx="11" fill="${c}" stroke="#fff" stroke-width="2"/>
    <path d="M20 21 Q30 15 40 21 L38 28 Q30 25 22 28Z" fill="#1d2430"/>
    <path d="M22 44 Q30 47 38 44 L39 49 Q30 52 21 49Z" fill="#1d2430"/>
    <rect x="21" y="29" width="18" height="13" rx="3" fill="#fff" opacity=".22"/>
    <rect x="13" y="19" width="5" height="3" rx="1.5" fill="${c}" stroke="#fff" stroke-width="1"/><rect x="42" y="19" width="5" height="3" rx="1.5" fill="${c}" stroke="#fff" stroke-width="1"/>
    <rect x="20" y="6.5" width="6" height="2.5" rx="1.2" fill="#fff8d0"/><rect x="34" y="6.5" width="6" height="2.5" rx="1.2" fill="#fff8d0"/>`,
  dot: c => `<circle cx="30" cy="30" r="27" fill="${c}" opacity=".2"/><path d="M30 4 L38 16 H22Z" fill="${c}"/><circle cx="30" cy="30" r="13" fill="${c}" stroke="#fff" stroke-width="4"/>`
};
const carPref = () => ({ shape: 'arrow', col: 'blue', ...store.get('carIcon', {}) });
function carSvg(p = carPref()) { return `<svg viewBox="${p.shape === 'car' ? '9 1 42 58' : '0 0 60 60'}">${(CAR_SHAPES[p.shape] || CAR_SHAPES.arrow)(CAR_COL[p.col] || CAR_COL.blue)}</svg>`; }

/* ---------- Map (MapLibre GL + OpenFreeMap vector tiles: free, no key) ---------- */
const last = store.get('lastView2', { lat: 41.7151, lng: 44.8271, z: 12 }); // Tbilisi
// Light mode for slower car computers (Tesla MCU2 = Intel Atom): no 3D tilt/buildings, fewer effects, lighter tiles.
// Turns itself on: by the graphics chip (Intel in a Tesla), or later if the map runs slowly. Your own switch in settings always wins.
function slowCar() {
  if (window.__gnTest) return false;
  try {
    const gl = document.createElement('canvas').getContext('webgl'); if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info'), r = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    const lc = gl.getExtension('WEBGL_lose_context'); if (lc) lc.loseContext();
    if (/Intel/i.test(r) && (/Tesla/i.test(navigator.userAgent) || /HD Graphics 5\d\d|APL|Apollo|Atom/i.test(r))) return true; // Tesla MCU2 (Atom, Intel HD 505)
    if (/llvmpipe|softpipe|software/i.test(r)) return true; // no graphics chip at all
  } catch {}
  return (navigator.hardwareConcurrency || 8) <= 2;
}
const liteSet = store.get('lite', null), liteAuto = liteSet == null && (store.get('liteAuto', false) || slowCar());
const lite = liteSet ?? liteAuto;
const map = new maplibregl.Map({
  container: 'map', center: [last.lng, last.lat], zoom: last.z, maxPitch: 60,
  ...(lite ? { pixelRatio: 1, maxTileCacheSize: 30, antialias: false, fadeDuration: 0, refreshExpiredTiles: false } : {}),
  style: { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#1b1f24' } }] },
  attributionControl: { compact: true }, dragRotate: false, pitchWithRotate: false, fadeDuration: 150
});
window.gnMap = map; // for debugging
try { document.getElementById('appVer').textContent = 'ვერსია ' + (([...document.scripts].map(x => x.src).find(x => /app\.js\?v=/.test(x)) || '').match(/v=(\d+)/) || [])[1]; } catch {}
window.gnPos = (lat, lng, speed, hdg, acc = 5) => onPos({ coords: { latitude: lat, longitude: lng, speed, heading: hdg, accuracy: acc } }, true); // testing hook
window.gnDest = (...a) => setDestination(...a); window.gnNav = () => ({ offLine, me, route, routing, dest, navigating, setChargers: v => { chargers = v; }, recalc: () => calcRoute(false), vias: () => drawVias(), mk: meMarker && meMarker.getLngLat(), cur: () => anim.cur && { ...anim.cur }, done: shownFrac }); // testing hooks
map.keyboard.disableRotation(); // touch: drag, pinch-zoom, two-finger rotate and tilt all work
let lvT = 0;
map.on('moveend', () => { clearTimeout(lvT); lvT = setTimeout(() => { const c = map.getCenter(); store.set('lastView2', { lat: c.lat, lng: c.lng, z: Math.round(map.getZoom()) }); }, 2000); });
let zoomBias = 0; // +/- while navigating
$('zoomIn').onclick = () => { if (navigating && follow) zoomBias = Math.min(2, zoomBias + 0.5); else map.zoomIn(); };
$('zoomOut').onclick = () => { if (navigating && follow) zoomBias = Math.max(-3, zoomBias - 0.5); else map.zoomOut(); };
window.gnSpeed = () => (me && me.t && Date.now() - me.t < 10000 ? me.speed || 0 : 0);
$('funBtn').onclick = () => {
  closeSettings();
  if (window.GeoFun) { window.GeoFun.open(); return; }
  const sc = document.createElement('script'); sc.src = 'fun.js?v=1'; sc.onerror = () => toast('ვერ ჩაიტვირთა'); document.head.appendChild(sc);
};
$('fs').onclick = () => {
  const d = document.documentElement;
  if (!document.fullscreenElement && d.requestFullscreen) d.requestFullscreen().catch(() => toast('სრული ეკრანი აქ არ მუშაობს'));
  else if (document.exitFullscreen) document.exitFullscreen();
};
const FC = (features = []) => ({ type: 'FeatureCollection', features });
const SD = { jam: FC(), route: FC(), conn: FC(), alts: FC(), altlbl: FC(), chg: FC(), cams: FC() }; // our data, re-added after each style change
function setSrc(id, fc) { SD[id] = fc; const s = map.getSource(id); if (s) s.setData(fc); }

// Map styles: night = OpenFreeMap "dark", day = "liberty"; patched for Georgian names, crisp buildings, 3D buildings.
const STYLE_URL = { day: 'https://tiles.openfreemap.org/styles/liberty', night: 'https://tiles.openfreemap.org/styles/dark' };
const styleCache = {};
const NAME = ['coalesce', ['get', 'name:ka'], ['get', 'name'], ['get', 'name:latin']];
const BLD = {
  day: { fill: '#dcd5c9', line: '#a0958444', ext: ['#f1ece3', '#ddd4c5', '#b7c3d6'] },
  night: { fill: '#2b313b', line: '#56617a', ext: ['#454e60', '#58647f', '#7385ae'] }
};
async function getStyle(mode) {
  if (!styleCache.liberty) styleCache.liberty = await (await fetch(STYLE_URL.day)).json();
  if (mode === 'night' && !styleCache.dark) styleCache.dark = await (await fetch(STYLE_URL.night)).json();
  const src = JSON.parse(JSON.stringify(mode === 'day' ? styleCache.liberty : styleCache.dark));
  const lib = styleCache.liberty;
  let layers = src.layers.filter(l => l.id !== 'building-3d');
  for (const l of layers) {
    const tf = l.layout && l.layout['text-field'];
    if (tf && JSON.stringify(tf).includes('name')) l.layout['text-field'] = NAME;
  }
  if (mode === 'night') { // dark style has no shop/brand labels: borrow them from liberty, recoloured
    const pois = lib.layers.filter(l => /^poi_r/.test(l.id)).map(l => {
      const c = JSON.parse(JSON.stringify(l));
      if (c.layout && c.layout['text-field']) { c.layout['text-field'] = NAME; c.paint = { ...c.paint, 'text-color': '#d5dbe3', 'text-halo-color': '#111418', 'text-halo-width': 1.5 }; }
      return c;
    });
    const at = layers.findIndex(l => l.type === 'symbol' && /^place_/.test(l.id));
    layers.splice(at < 0 ? layers.length : at, 0, ...pois);
  }
  // Roads: wider and (at night) brighter so they stand out clearly
  const ROADX = /rail|path|pedestrian|pier|ferry|hatching|aeroway|transit|oneway|area/;
  for (const l of layers) {
    if (l.type !== 'line' || l['source-layer'] !== 'transportation' || ROADX.test(l.id)) continue;
    l.paint = l.paint || {};
    if (l.paint['line-width'] != null) l.paint['line-width'] = scaleW(l.paint['line-width'], 1.35);
    if (mode === 'night' && !/casing/.test(l.id)) {
      l.paint['line-color'] = /motorway|trunk|primary|major/.test(l.id) ? '#7a8394' : '#525a69';
      l.paint['line-opacity'] = 1;
    }
    if (mode === 'night' && /casing/.test(l.id)) l.paint['line-color'] = '#0e1116';
    // smooth, even roads: round ends and joins everywhere (square ends made streets look ragged at every segment)
    l.layout = { ...(l.layout || {}), 'line-join': 'round' }; if (!/^tunnel|^bridge/.test(l.id)) l.layout['line-cap'] = 'round';
    if (mode === 'day') { // asphalt grey instead of white/yellow, a slightly darker edge
      const big = /motorway|trunk|primary/.test(l.id), mid = /secondary|tertiary|link/.test(l.id);
      l.paint['line-color'] = /casing/.test(l.id) ? (big ? '#5f646b' : '#7c8087') : big ? '#868b92' : mid ? '#979ba1' : '#a9acb1';
      l.paint['line-opacity'] = 1;
    }
  }
  const b = BLD[mode], bi = layers.findIndex(l => l.id === 'building');
  const bld = {
    id: 'building', type: 'fill', source: 'openmaptiles', 'source-layer': 'building', minzoom: 13,
    paint: { 'fill-color': b.fill, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 13, 0.4, 15, 1] }
  };
  const line = {
    id: 'bld-line', type: 'line', source: 'openmaptiles', 'source-layer': 'building', minzoom: 14.5,
    paint: { 'line-color': b.line, 'line-width': ['interpolate', ['linear'], ['zoom'], 15, 0.6, 18, 1.6] }
  };
  const ext = {
    id: 'bld-3d', type: 'fill-extrusion', source: 'openmaptiles', 'source-layer': 'building', minzoom: 14.5,
    filter: ['!=', ['get', 'hide_3d'], true],
    layout: { visibility: view === '3d' ? 'visible' : 'none' },
    paint: {
      'fill-extrusion-color': bldColor(mode),
      'fill-extrusion-opacity': 1, 'fill-extrusion-vertical-gradient': true,
      'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 14.5, 0, 15.5, ['coalesce', ['get', 'render_height'], 8]],
      'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0]
    }
  };
  const bl = lite ? [bld] : [bld, line]; // light mode: no building outlines
  if (bi >= 0) layers.splice(bi, 1, ...bl);
  else { const at = layers.findIndex(l => l.type === 'symbol'); layers.splice(at, 0, ...bl); }
  // 3D buildings (and then our route) go above ALL roads, bridges and buildings, under the labels
  let lastNonSym = -1; layers.forEach((l, i) => { if (l.type !== 'symbol') lastNonSym = i; });
  layers.splice(lastNonSym + 1, 0, ext);
  // House numbers (switch in settings): our own small grey labels, close in only
  layers = layers.filter(l => l['source-layer'] !== 'housenumber');
  const sym = layers.find(l => l.type === 'symbol' && l.layout && l.layout['text-font']);
  layers.splice(lastNonSym + 2, 0, { id: 'gn-housenum', type: 'symbol', source: 'openmaptiles', 'source-layer': 'housenumber', minzoom: 16.5,
    layout: { 'text-field': ['get', 'housenumber'], 'text-font': sym ? sym.layout['text-font'] : ['Noto Sans Regular'], 'text-size': ['interpolate', ['linear'], ['zoom'], 16.5, 10, 19, 14], 'text-padding': 2, visibility: store.get('houseNums', true) ? 'visible' : 'none' },
    paint: { 'text-color': mode === 'day' ? '#5b5f66' : '#aab1bc', 'text-halo-color': mode === 'day' ? 'rgba(255,255,255,.85)' : 'rgba(17,20,24,.85)', 'text-halo-width': 1.2 } });
  // Live traffic (TomTom, free key in settings): coloured lines over the roads, under buildings and our route
  if (ttKey() && store.get('traffic2', false)) {
    src.sources.gnTraffic = { type: 'raster', tileSize: 256, minzoom: 9, maxzoom: 18, attribution: '© TomTom',
      tiles: [`https://api.tomtom.com/traffic/map/4/tile/flow/${mode === 'day' ? 'relative0' : 'relative0-dark'}/{z}/{x}/{y}.png?tileSize=256&key=${encodeURIComponent(ttKey())}`] };
    layers.splice(lastNonSym + 1, 0, { id: 'gn-traffic', type: 'raster', source: 'gnTraffic', paint: { 'raster-opacity': 0.85 } });
  }
  src.layers = layers;
  src.sky = mode === 'day'
    ? { 'sky-color': '#8fb8e0', 'horizon-color': '#dde6ee', 'fog-color': '#e4e1da', 'sky-horizon-blend': 0.6, 'horizon-fog-blend': 0.7, 'fog-ground-blend': 0.85, 'atmosphere-blend': 0.6 }
    : { 'sky-color': '#0a1020', 'horizon-color': '#1d2738', 'fog-color': '#161b23', 'sky-horizon-blend': 0.6, 'horizon-fog-blend': 0.7, 'fog-ground-blend': 0.85, 'atmosphere-blend': 0.4 };
  src.light = { anchor: 'map', color: mode === 'day' ? '#fff6e8' : '#cfd8ff', intensity: mode === 'day' ? 0.45 : 0.4, position: [1.4, 210, 35] }; // sun from south-west: facades get real light & shade
  return src;
}
// Building colours like the real city: the OSM colour when it is mapped (building:colour), otherwise muted plaster/stone tones
// (beige, off-white, grey, sand, light brown) that vary from building to building; tall towers are concrete/glass grey
function bldColor(mode) {
  const P = mode === 'day' ? ['#d8ccb6', '#e4dfd4', '#c9c4bb', '#cfb898', '#bdb5a8', '#d9cba9', '#b9a68c'] : ['#4a4640', '#514e48', '#45443f', '#4d463c', '#423f3a', '#4e4940', '#453d33'];
  const tall = mode === 'day' ? '#aeb2b6' : '#474b52';
  const h = ['coalesce', ['get', 'render_height'], 8];
  const k = ['%', ['+', ['coalesce', ['to-number', ['id']], 0], ['floor', ['*', h, 3.7]]], P.length];
  const pick = ['match', ['to-number', k], ...P.slice(0, -1).flatMap((c, i) => [i, c]), P[P.length - 1]];
  const base = ['case', ['>', h, 45], tall, pick];
  return mode === 'day' ? ['case', ['has', 'colour'], ['to-color', ['get', 'colour'], base], base] : base;
}
function scaleW(w, k) { // multiply a line-width value / zoom function by k
  if (typeof w === 'number') return w * k;
  if (w && !Array.isArray(w) && w.stops) return { ...w, stops: w.stops.map(([z, v]) => [z, typeof v === 'number' ? v * k : v]) };
  if (Array.isArray(w) && /^interpolate/.test(w[0]) && Array.isArray(w[2]) && w[2][0] === 'zoom') {
    const o = w.slice(0, 3); for (let i = 3; i < w.length; i += 2) o.push(w[i], typeof w[i + 1] === 'number' ? w[i + 1] * k : ['*', w[i + 1], k]); return o;
  }
  if (Array.isArray(w) && w[0] === 'step' && Array.isArray(w[1]) && w[1][0] === 'zoom') {
    const o = ['step', w[1], typeof w[2] === 'number' ? w[2] * k : w[2]]; for (let i = 3; i < w.length; i += 2) o.push(w[i], typeof w[i + 1] === 'number' ? w[i + 1] * k : w[i + 1]); return o;
  }
  return w;
}
let styleMode = null;
async function loadStyle(mode) {
  if (styleMode === mode) return;
  styleMode = mode;
  try { map.setStyle(await getStyle(mode), { diff: false }); }
  catch (e) { styleMode = null; toast('რუკა ვერ ჩაიტვირთა: ' + e.message, 5000); setTimeout(applyTheme, 15000); }
}
const reStyle = () => { const m = styleMode; styleMode = null; if (m) loadStyle(m); };
map.on('style.load', addOurLayers);

function addOurLayers() {
  if (!map.getLayer('bld-3d')) return; // placeholder style
  for (const id in SD) if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: SD[id], lineMetrics: id === 'route' });
  if (!map.getSource('dim')) map.addSource('dim', { type: 'geojson', data: { type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]]] } } });
  // route goes above all roads but UNDER 3D buildings, so a building in front (e.g. on a corner) hides it properly;
  // a faint "ghost" copy above the buildings still shows where the route goes behind them
  const lays = map.getStyle().layers, bi = lays.findIndex(l => l.id === 'bld-3d');
  const top = (lays.slice(bi + 1).find(l => l.type === 'symbol') || {}).id, before = 'bld-3d';
  addChargerIcons();
  map.addLayer({ id: 'dim', type: 'fill', source: 'dim', paint: { 'fill-color': '#000', 'fill-opacity': 0 } }, 'bld-3d');
  // alternatives: light blue with a dark edge, clearly different from grey roads (tap one to take it)
  map.addLayer({ id: 'alt-casing', type: 'line', source: 'alts', layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#0b2a5c', 'line-opacity': 0.9, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 7, 16, 12, 19, 20] } }, before);
  map.addLayer({ id: 'alt-line', type: 'line', source: 'alts', layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#8ec2ff', 'line-opacity': 0.95, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 4.5, 16, 8, 19, 14], 'line-dasharray': [2, 1.2] } }, before);
  map.addLayer({ id: 'route-casing', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-gradient': casingGrad(shownFrac), 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 7, 16, 13, 19, 24] } }, before);
  map.addLayer({ id: 'conn', type: 'line', source: 'conn', layout: { 'line-cap': 'round' },
    paint: { 'line-color': '#2f7bff', 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 3, 18, 6], 'line-dasharray': [0.6, 1.6] } }, before);
  map.addLayer({ id: 'route-line', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-gradient': routeGrad(shownFrac), 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 4.5, 16, 8.5, 19, 16] } }, before);
  map.addLayer({ id: 'jam-line', type: 'line', source: 'jam', layout: { 'line-cap': 'round', 'line-join': 'round' }, filter: ['>=', ['get', 'f'], jamFrom],
    paint: { 'line-color': ['match', ['get', 'lv'], 2, '#ff2a2a', '#ff9800'], 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 4.5, 16, 8.5, 19, 16] } }, before);
  map.addLayer({ id: 'route-ghost', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round', visibility: view === '3d' ? 'visible' : 'none' },
    paint: { 'line-gradient': routeGrad(shownFrac), 'line-opacity': 0.28, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 4.5, 16, 8.5, 19, 16] } }, top);
  map.addLayer({ id: 'jam-ghost', type: 'line', source: 'jam', layout: { 'line-cap': 'round', 'line-join': 'round', visibility: view === '3d' ? 'visible' : 'none' }, filter: ['>=', ['get', 'f'], jamFrom],
    paint: { 'line-color': ['match', ['get', 'lv'], 2, '#ff2a2a', '#ff9800'], 'line-opacity': 0.4, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 4.5, 16, 8.5, 19, 16] } }, top);
  map.addLayer({ id: 'alt-lbl', type: 'symbol', source: 'altlbl',
    layout: { 'text-field': ['get', 'label'], 'text-font': ['Noto Sans Bold'], 'text-size': 15, 'text-allow-overlap': true },
    paint: { 'text-color': '#fff', 'text-halo-color': '#1f5fd6', 'text-halo-width': 4 } });
  map.addLayer({ id: 'chg', type: 'symbol', source: 'chg',
    layout: { 'icon-image': ['case', ['==', ['get', 'col'], '#0f7a8a'], 'chg-ocm', 'chg-osm'], 'icon-size': ['interpolate', ['linear'], ['zoom'], 8, 0.45, 13, 0.7, 17, 0.95],
      'icon-allow-overlap': true, 'icon-ignore-placement': true } });
  map.addLayer({ id: 'cams', type: 'symbol', source: 'cams',
    layout: { 'icon-image': ['case', ['get', 'user'], 'cam-user', 'cam-osm'], 'icon-size': ['interpolate', ['linear'], ['zoom'], 8, 0.45, 13, 0.7, 17, 0.95],
      'icon-allow-overlap': true, 'icon-ignore-placement': true } });
  applyMapB(); applyPoiVis(true); applyBldVis();
}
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


/* ---------- Smooth movement: glide arrow + map between GPS fixes ---------- */
const anim = { from: null, to: null, t0: 0, dur: 1000, lastFix: 0, raf: 0, lastFrame: 0, cur: null, fFrom: 0, fTo: 0, lastGrad: 0 };
const lerpAng = (a, b, k) => a + ((((b - a) % 360) + 540) % 360 - 180) * k;
function navZoom(kmh) { return (kmh == null ? 16.5 : kmh < 35 ? 17.3 : kmh < 70 ? 16.8 : kmh < 100 ? 16.3 : 15.8) + zoomBias + (view === '3d' ? 0.4 : 0); }
let pitchTarget = 0, doneFrac = 0, shownFrac = 0;
// Already-driven part of the route turns grey (line-gradient over the route's length)
const routeGrad = f => ['step', ['line-progress'], '#7d8796', Math.max(1e-6, f), '#2f7bff'];
const casingGrad = f => ['step', ['line-progress'], '#3f4650', Math.max(1e-6, f), '#0a2a66'];
function setDone(f) {
  shownFrac = f = Math.max(0, Math.min(1, f || 0));
  if (!map.getLayer('route-line')) return;
  map.setPaintProperty('route-line', 'line-gradient', routeGrad(f));
  map.setPaintProperty('route-casing', 'line-gradient', casingGrad(f));
  if (map.getLayer('route-ghost')) map.setPaintProperty('route-ghost', 'line-gradient', routeGrad(f));
}
// Charger icon: small rounded tile with a white lightning bolt (drawn once, re-added after style changes)
function chargerIcon(bg) {
  const S = 64, c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d');
  g.fillStyle = 'rgba(0,0,0,.35)'; g.beginPath(); g.roundRect ? g.roundRect(4, 6, 56, 56, 14) : g.rect(4, 6, 56, 56); g.fill();
  g.fillStyle = bg; g.strokeStyle = '#fff'; g.lineWidth = 5; g.beginPath(); g.roundRect ? g.roundRect(5, 3, 54, 54, 13) : g.rect(5, 3, 54, 54); g.fill(); g.stroke();
  g.fillStyle = '#fff'; g.beginPath(); g.moveTo(35, 9); g.lineTo(17, 34); g.lineTo(29, 34); g.lineTo(26, 51); g.lineTo(46, 24); g.lineTo(33, 24); g.closePath(); g.fill();
  return g.getImageData(0, 0, S, S);
}
function cameraIcon(bg) { // rounded tile with a white camera
  const S = 64, c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d');
  const rr = (x, y, w, h, r) => { g.beginPath(); if (g.roundRect) g.roundRect(x, y, w, h, r); else g.rect(x, y, w, h); };
  g.fillStyle = 'rgba(0,0,0,.35)'; rr(4, 6, 56, 56, 14); g.fill();
  g.fillStyle = bg; g.strokeStyle = '#fff'; g.lineWidth = 5; rr(5, 3, 54, 54, 13); g.fill(); g.stroke();
  g.fillStyle = '#fff'; rr(12, 19, 28, 22, 5); g.fill();                         // body
  g.beginPath(); g.moveTo(40, 26); g.lineTo(52, 19); g.lineTo(52, 41); g.lineTo(40, 34); g.closePath(); g.fill(); // lens cone
  g.fillStyle = bg; g.beginPath(); g.arc(26, 30, 6, 0, Math.PI * 2); g.fill();     // lens
  return g.getImageData(0, 0, S, S);
}
function addChargerIcons() {
  if (!map.hasImage('cam-osm')) map.addImage('cam-osm', cameraIcon('#e5484d'), { pixelRatio: 2 });
  if (!map.hasImage('cam-user')) map.addImage('cam-user', cameraIcon('#f08c00'), { pixelRatio: 2 });
  if (!map.hasImage('chg-osm')) map.addImage('chg-osm', chargerIcon('#16a34a'), { pixelRatio: 2 });
  if (!map.hasImage('chg-ocm')) map.addImage('chg-ocm', chargerIcon('#0f7a8a'), { pixelRatio: 2 });
}
function glideTo(lat, lng, h, kmh) {
  const now = performance.now();
  anim.dur = Math.min(1300, Math.max(200, now - anim.lastFix || 1000)); anim.lastFix = now;
  anim.from = anim.cur || { lat, lng, h }; anim.to = { lat, lng, h, kmh }; anim.t0 = now;
  anim.fFrom = shownFrac; anim.fTo = navigating ? doneFrac : 0;
  // On the blue line: between GPS fixes keep moving along the route at your speed (dead reckoning), so the arrow and the grey part don't lag
  if (navigating && route && !offLine && me && me.agree !== false && (me.speed || 0) > 2) {
    routePts(); const tot = projCache.cum[projCache.cum.length - 1] || 1, along = doneFrac * tot;
    const nx = stepAlongs().find(x => x > along - 1 / pxToM(lat)); // the next turn ahead on the line: never glide around it before the GPS says you took it
    anim.pred = { along, t: now, v: me.speed / pxToM(lat), tot, cap: nx != null ? nx : tot };
  }
  else { anim.pred = null; anim.lastAlong = null; }
  if (!followedOnce && follow) {
    followedOnce = true;
    map.jumpTo({ center: [lng, lat], zoom: navigating ? navZoom(kmh) : Math.max(map.getZoom(), 18), pitch: pitchTarget, bearing: headingUp && navigating ? h : map.getBearing() });
  }
  if (!anim.raf) anim.raf = requestAnimationFrame(frame);
}
function frame(now) {
  anim.raf = 0;
  if (now - anim.lastFrame < (lite ? 50 : 30)) { anim.raf = requestAnimationFrame(frame); return; } // ~30 fps is plenty (20 in light mode), saves the car's CPU
  anim.lastFrame = now;
  const k = Math.min(1, (now - anim.t0) / anim.dur), f = anim.from, t = anim.to;
  let c, more = k < 1;
  const pr = anim.pred, pts = pr && projCache.r === route ? projCache.pts : null;
  if (pts && pts.length > 1) { // predicted point on the route, the marker eases towards it (smooth correction at each new fix)
    const dt = Math.min(1.6, (now - pr.t) / 1000), cum = projCache.cum;
    let along = Math.min(pr.tot, pr.cap, pr.along + pr.v * 0.92 * dt);
    if (anim.lastAlong != null && anim.lastAlong > along && (anim.lastAlong - along) * pxToM(t.lat) < 30) along = anim.lastAlong; // never slide backwards on small corrections
    anim.lastAlong = along;
    let lo = 1, hi = cum.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] < along) lo = m + 1; else hi = m; }
    const A = pts[lo - 1], B = pts[lo], segL = cum[lo] - cum[lo - 1] || 1, q = Math.max(0, Math.min(1, (along - cum[lo - 1]) / segL));
    const ll = unproj({ x: A.x + (B.x - A.x) * q, y: A.y + (B.y - A.y) * q }), hb = bearing(unproj(A), unproj(B));
    const prv = anim.cur || { lat: ll.lat, lng: ll.lng, h: hb }, a = 0.35;
    c = anim.cur = { lat: prv.lat + (ll.lat - prv.lat) * a, lng: prv.lng + (ll.lng - prv.lng) * a, h: lerpAng(prv.h, hb, 0.25) };
    if (now - anim.lastGrad > 90) { anim.lastGrad = now; setDone(along / pr.tot); }
    more = dt < 1.6;
  } else {
    c = anim.cur = { lat: f.lat + (t.lat - f.lat) * k, lng: f.lng + (t.lng - f.lng) * k, h: lerpAng(f.h, t.h, k) };
    if (anim.fTo !== shownFrac && (now - anim.lastGrad > 150 || k === 1)) { anim.lastGrad = now; setDone(anim.fFrom + (anim.fTo - anim.fFrom) * k); }
  }
  meMarker.setLngLat([c.lng, c.lat]).setRotation(c.h);
  if (follow && !userTouch) {
    const o = { center: [c.lng, c.lat] };
    if (headingUp && (t.kmh == null || t.kmh > 5)) { // ease the map's turn; ignore tiny wobbles
      const mb = map.getBearing(), dd = ((c.h - mb) % 360 + 540) % 360 - 180;
      if (Math.abs(dd) > 2.5) o.bearing = mb + dd * (Math.abs(dd) > 30 ? 0.25 : 0.12);
      if (o.bearing != null || Math.abs(dd) > 2.5) more = true;
    }
    if (navigating) { const z = map.getZoom(), zt = navZoom(t.kmh); if (Math.abs(zt - z) > 0.01) { o.zoom = z + (zt - z) * 0.15; more = true; } }
    const p = map.getPitch(); if (Math.abs(pitchTarget - p) > 0.3) { o.pitch = p + (pitchTarget - p) * 0.2; more = true; }
    map.jumpTo(o);
    updateCompassIcon();
  }
  if (more) anim.raf = requestAnimationFrame(frame);
}

/* ---------- Heading-up (map turns with direction of travel) ---------- */
let headingUp = store.get('headingUp', true);
function updateCompassIcon() { $('compass').querySelector('svg').style.transform = `rotate(${-map.getBearing()}deg)`; }
map.on('rotate', updateCompassIcon);
function updateCompassBtn() { $('compass').classList.toggle('on', headingUp); $('hdgTg').classList.toggle('on', headingUp); }
updateCompassBtn();
$('compass').onclick = $('hdgTg').onclick = () => {
  headingUp = !headingUp; store.set('headingUp', headingUp); updateCompassBtn();
  if (!headingUp) map.easeTo({ bearing: 0, duration: 400 }); else if (follow) map.easeTo({ bearing: heading, duration: 400 });
  toast(headingUp ? 'რუკა ბრუნავს მოძრაობის მიმართულებით' : 'ჩრდილოეთი ზემოთ');
};

/* ---------- Live location ---------- */
let disN = 0, unmappedAt = 0, offSince = 0, lastSpeedWarn = 0, offLine = false, lastSeg = 0, followedOnce = false, me = null, prev = null, heading = 0, meMarker = null, follow = false, navigating = false;
function onPos(p, sim) {
  if (demo && !sim) return; // ignore real GPS while the demo drive runs
  prev = me;
  me = { lat: p.coords.latitude, lng: p.coords.longitude, speed: p.coords.speed, acc: p.coords.accuracy || 0, off: null, t: Date.now(), src: p.src || 'car' };
  if (prev && prev.src !== me.src) prev = { ...me, t: me.t - 1000 }; // switched phone ↔ car GPS: the two disagree by metres, that is not movement
  if (me.speed == null || isNaN(me.speed)) { // some browsers give no speed: work it out from the last two fixes
    const dt = prev ? (me.t - prev.t) / 1000 : 0, d = prev ? dist(prev, me) : 0;
    me.speed = dt > 0.4 && dt < 10 && d > Math.max(me.acc, prev.acc || 0, 5) * 0.5 ? d / dt : 0;
  }
  batTrack(prev, me);
  // course over ground: GPS heading when moving, else from the last fixes; standing still keeps the old heading
  let course = null;
  if (p.coords.heading != null && !isNaN(p.coords.heading) && (me.speed || 0) > 2.5) course = p.coords.heading;
  else if (prev && dist(prev, me) > 8 && (me.speed || 0) > 2.5) course = bearing(prev, me);
  if (course != null) heading = (lerpAng(heading, course, (me.speed || 0) > 8 ? 0.5 : 0.3) % 360 + 360) % 360; // smooth out GPS wobble
  // snap to the blue route line while navigating, with hysteresis: once you leave the line, stay unsnapped until clearly back on it
  if (navigating && route) {
    const sn = snapToRoute(me);
    me.off = sn.d;
    // The blue line only "holds" the arrow while you are really driving along it: close to it AND in its direction.
    // Going straight where the route turns (or turning where it goes straight) = the GPS course and the line disagree:
    // from that moment the arrow follows YOUR course on the real road, never the route's turn (that was the jumping and spinning).
    const v = me.speed || 0, dAng = course == null ? 0 : Math.min(...sn.ways.map(w => Math.abs(((w - course) % 360 + 540) % 360 - 180)));
    const agree = me.agree = course == null || v < 3 || dAng < 40;
    disN = agree ? 0 : disN + 1;
    const fresh = Date.now() - rerouteAt < 8000; // just switched to a new route: a little more patience before calling you "off" again
    if (!offLine) {
      if (sn.d > (fresh ? 45 : SNAP_M) || (disN >= 2 && sn.d > 6) || (disN >= 1 && sn.d > 15)) { offLine = true; offSince = Date.now(); }
    } else if (sn.d < 22 && agree && (course != null || v < 2)) { offLine = false; offSince = 0; } // back on the line, going its way
    if (!offLine && agree) {
      me.lat = sn.lat; me.lng = sn.lng; doneFrac = sn.frac; lastSeg = sn.seg;
      if (course == null || Math.abs(((sn.bearing - course) % 360 + 540) % 360 - 180) < 40) heading = (lerpAng(heading, sn.bearing, 0.6) % 360 + 360) % 360;
    } else { // off the line, or leaving it right now: your real road and your real direction
      const rs = snapToRoads(me, course);
      const ok = rs && dist(rs, me) < 20 && (course == null || Math.abs(((rs.bearing - course) % 360 + 540) % 360 - 180) < 30);
      if (ok) { me.lat = rs.lat; me.lng = rs.lng; if (v > 2) heading = (lerpAng(heading, rs.bearing, 0.5) % 360 + 360) % 360; }
      else if (prev && dist(prev, me) < 40) { me.lat = prev.lat + (me.lat - prev.lat) * 0.7; me.lng = prev.lng + (me.lng - prev.lng) * 0.7; } // damp sideways GPS jumps
    }
  } else if (!demo && (me.speed || 0) > 3 && course != null) { // driving without a route: keep the arrow on the street too (GPS can sit a lane or a pavement off)
    const rs = snapToRoads(me, course);
    if (rs && dist(rs, me) < 32) { me.lat = rs.lat; me.lng = rs.lng; if (Math.abs(((rs.bearing - course) % 360 + 540) % 360 - 180) < 30) heading = rs.bearing; }
  }
  if (!meMarker) {
    const el = document.createElement('div'); el.className = 'car'; el.innerHTML = carSvg();
    meMarker = new maplibregl.Marker({ element: el, rotationAlignment: 'map', pitchAlignment: 'viewport' }).setLngLat([me.lng, me.lat]).addTo(map);
    // first fix after opening: go straight to the car, close in, and (in 3D) tilted like while driving
    if (!dest && !follow) { map.jumpTo({ center: [me.lng, me.lat], zoom: Math.max(map.getZoom(), 18) }); setFollow(true); }
  }
  const kmh = me.speed != null && me.speed >= 0 ? Math.round(me.speed * 3.6) : null;
  if (!navigating) showChargerAhead(); // free drive: the charger strip works too
  loadLimitsAround(me, kmh);
  { // a new number must hold for 3 fixes in a row before it replaces the shown one (no jumping at junctions / side streets)
    const cand = limitNear(me, heading, (kmh || 0) > 8);
    if (cand === limCand) limN++; else { limCand = cand; limN = 1; }
    if (roadLimit == null || cand === roadLimit || limN >= 3) roadLimit = cand;
  }
  if (kmh != null) $('speed').textContent = kmh;
  $('spd').hidden = kmh == null && !roadLimit;
  const lim = camLimit || roadLimit, over = !!(kmh && lim && kmh > lim + 3);
  $('spd').classList.toggle('over', over);
  if (navigating && kmh && lim && kmh > lim + 10 && Date.now() - lastSpeedWarn > 60000) { lastSpeedWarn = Date.now(); if (clips?.has(V.speeding) || kaVoice()) say(['speeding']); }
  showLimit();
  learnSpeed(me);
  { const l = trackPts[trackPts.length - 1]; if (!l || dist(l, me) > 30) { trackPts.push({ lat: me.lat, lng: me.lng }); if (trackPts.length > 120) trackPts.shift(); } }
  if (navigating && Math.abs(doneFrac - jamFrom) > 0.01 && map.getLayer('jam-line')) { jamFrom = doneFrac; map.setFilter('jam-line', ['>=', ['get', 'f'], jamFrom]); if (map.getLayer('jam-ghost')) map.setFilter('jam-ghost', ['>=', ['get', 'f'], jamFrom]); } // passed slow parts disappear
  if (navigating) updateNav();
  glideTo(me.lat, me.lng, heading, kmh);
  checkCameras();
}
function setFollow(on) {
  if (on && !follow) followedOnce = false;
  follow = on; $('locate').classList.toggle('on', on);
  map.setPadding(on && navigating ? { top: Math.round(innerHeight * (view === '3d' ? 0.48 : 0.38)), bottom: 0, left: 0, right: 0 } : { top: 0, bottom: 0, left: 0, right: 0 });
  applyPitch();
}
$('locate').onclick = () => {
  setFollow(!follow);
  if (follow && me) { zoomBias = 0; map.easeTo({ center: [me.lng, me.lat], zoom: Math.max(map.getZoom(), 15.5), duration: 500 }); }
  else if (follow) toast('მდებარეობას ვეძებ…');
};
// Hand gestures: while a finger is on the map the car view never fights you; a real pan/zoom/turn pauses
// follow mode (◎ brings it back; while navigating it comes back by itself after 15 s).
let userTouch = false, wheelT = 0, resumeT = 0;
const cont = map.getCanvasContainer();
cont.addEventListener('touchstart', () => { userTouch = true; }, { passive: true });
cont.addEventListener('touchend', e => { if (!e.touches.length) userTouch = false; }, { passive: true });
cont.addEventListener('touchcancel', () => { userTouch = false; }, { passive: true });
cont.addEventListener('mousedown', () => { userTouch = true; });
addEventListener('mouseup', () => { userTouch = false; });
cont.addEventListener('wheel', () => { userTouch = true; clearTimeout(wheelT); wheelT = setTimeout(() => userTouch = false, 400); }, { passive: true });
function userMoved(e) {
  if (!e.originalEvent || !follow) return;
  follow = false; $('locate').classList.toggle('on', false); // no camera changes here: they would cancel the gesture
  clearTimeout(resumeT);
  if (navigating) resumeT = setTimeout(() => { if (navigating && !follow && !userTouch) setFollow(true); }, 15000);
  else resumeT = setTimeout(function back() { // just looking around (no route): after 20 s the map goes back to the car by itself
    if (follow || navigating || dest) return; if (userTouch || (popup && popup.isOpen()) || !$('settings').hidden) { resumeT = setTimeout(back, 5000); return; }
    setFollow(true); if (me) map.easeTo({ center: [me.lng, me.lat], zoom: Math.max(map.getZoom(), 17), duration: 800 });
  }, 20000);
}
['dragstart', 'zoomstart', 'rotatestart', 'pitchstart'].forEach(ev => map.on(ev, userMoved));
/* ---------- Search (Nominatim, on submit only: max 1 request per second policy) ---------- */
let destMarker = null;
$('searchForm').onsubmit = async e => {
  e.preventDefault();
  const q = $('q').value.trim(); if (!q) return;
  $('q').blur(); clearTimeout(sugT); sugN++;
  const c = me || map.getCenter();
  const params = new URLSearchParams({
    q, format: 'jsonv2', limit: 8, addressdetails: 1, 'accept-language': 'ka,en', countrycodes: 'ge',
    viewbox: `${c.lng - 0.5},${c.lat + 0.5},${c.lng + 0.5},${c.lat - 0.5}`
  });
  const ul = $('results'); ul.innerHTML = '<li>ვეძებ…</li>'; ul.hidden = false; $('dstBox').hidden = true; document.body.classList.remove('route');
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
// Georgian on-screen keyboard: the car's own keyboard has no Georgian. Tap the flag → type → pick a result and it closes.
const KB_ROWS = ['1234567890', 'ქწერტყუიოპ', 'ასდფგჰჯკლ', 'ზხცვბნმ'];
const KB_SH = { 'წ': 'ჭ', 'რ': 'ღ', 'ტ': 'თ', 'ს': 'შ', 'ჯ': 'ჟ', 'ზ': 'ძ', 'ც': 'ჩ' }; // like the standard Georgian keyboard: Shift gives the letter shown small on the key
let kbShift = false;
function kbSetShift(v) {
  kbShift = v; $('kbd').classList.toggle('sh', v);
  $('kbd').querySelectorAll('button[data-k]').forEach(b => { const k = b.dataset.k; if (KB_SH[k]) b.firstChild.textContent = v ? KB_SH[k] : k; });
}
function openKb() {
  const k = $('kbd');
  if (!k.children.length) {
    k.innerHTML = KB_ROWS.map((r, i) => `<div class="kr${i ? '' : ' num'}">${i === 3 ? '<button type="button" class="w shk" data-k="SH">⇧ შიფტი</button>' : ''}${[...r].map(ch => `<button type="button" data-k="${ch}">${ch}${KB_SH[ch] ? `<i>${KB_SH[ch]}</i>` : ''}</button>`).join('')}${i === 3 ? '<button type="button" class="w bs" data-k="BS">← წაშლა</button>' : ''}</div>`).join('')
      + '<div class="kr"><button type="button" class="x" data-k="X">✕ დახურვა</button><button type="button" class="w" data-k=",">,</button><button type="button" class="sp" data-k=" ">ჰარი</button><button type="button" class="w" data-k="-">-</button><button type="button" class="go" data-k="GO">🔍 ძებნა</button></div>';
    let rep = 0; const stopRep = () => { clearTimeout(rep); clearInterval(rep); };
    k.addEventListener('pointerdown', e => { // keep the search box from opening the car's own keyboard
      e.preventDefault();
      if (e.target.closest('[data-k="BS"]')) { stopRep(); rep = setTimeout(() => { rep = setInterval(() => { const q = $('q'); q.value = q.value.slice(0, -1); q.dispatchEvent(new Event('input')); }, 90); }, 450); } // hold to delete fast
    });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => k.addEventListener(ev, stopRep));
    k.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      const key = b.dataset.k, q = $('q');
      if (key === 'X') { closeKb(); return; }
      if (key === 'SH') { kbSetShift(!kbShift); return; }
      if (key === 'GO') { closeKb(); $('searchForm').requestSubmit(); return; }
      q.value = key === 'BS' ? q.value.slice(0, -1) : q.value + (kbShift && KB_SH[key] ? KB_SH[key] : key);
      if (kbShift && key !== 'BS') kbSetShift(false); // one letter, then back to normal
      q.dispatchEvent(new Event('input'));
    });
  }
  const q = $('q'); q.setAttribute('inputmode', 'none'); q.readOnly = true;
  k.hidden = false; $('kbBtn').classList.add('on');
}
function closeKb() {
  const q = $('q'); $('kbd').hidden = true; $('kbBtn').classList.remove('on'); q.readOnly = false; q.removeAttribute('inputmode');
}
$('kbBtn').onclick = () => $('kbd').hidden ? openKb() : closeKb();
// Live suggestions while typing: Photon (free OSM geocoder made for search-as-you-type; Nominatim forbids that)
let sugT = 0, sugN = 0;
$('q').addEventListener('input', () => {
  clearTimeout(sugT);
  const q = $('q').value.trim();
  if (q.length < 3) { if (!q) { $('results').hidden = true; showRecent(); } return; }
  sugT = setTimeout(async () => {
    const my = ++sugN, c = me || map.getCenter();
    try {
      const u = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=8&lat=${c.lat.toFixed(4)}&lon=${c.lng.toFixed(4)}&bbox=40.0,41.0,46.8,43.6`;
      const js = await (await fetch(u)).json();
      if (my !== sugN || $('q').value.trim() !== q) return;
      const ul = $('results'); ul.innerHTML = ''; ul.hidden = false; $('dstBox').hidden = true; document.body.classList.remove('route');
      if (!js.features.length) { ul.innerHTML = '<li>ვერ მოიძებნა · დააჭირე ძებნას</li>'; return; }
      for (const f of js.features) {
        const p = f.properties, [lng, lat] = f.geometry.coordinates;
        const street = [p.street, p.housenumber].filter(Boolean).join(' ');
        const name = p.name || street || p.city || q;
        const addr = [p.name && street, p.district || p.locality, p.city || p.county].filter(Boolean).join(', ');
        const li = document.createElement('li');
        li.innerHTML = `${esc(name)}<small>${esc(addr)}</small>`;
        li.onclick = () => { ul.hidden = true; $('q').blur(); setDestination(lat, lng, name, addr); };
        ul.appendChild(li);
      }
    } catch {}
  }, 350);
});
// Tap anywhere on the map: route choice, charger, camera, shop/brand label, or any building/address, with a "go" button
let lastRev = 0, popup = null, lpFired = 0;
function openPop(lngLat, el) {
  popup && popup.remove();
  popup = new maplibregl.Popup({ closeButton: true, maxWidth: '330px', offset: 16, focusAfterOpen: false }).setLngLat(lngLat).setDOMContent(el).addTo(map);
  return popup;
}
function closePop() { popup && popup.remove(); popup = null; }
const hitLayers = () => ['alt-line', 'chg', 'cams', 'poi_r20', 'poi_r7', 'poi_r1', 'poi_transit'].filter(id => map.getLayer(id));
map.on('click', async e => {
  if (Date.now() - lpFired < 800) return;
  if (!$('results').hidden && $('results').children.length) { $('results').hidden = true; return; }
  if (!$('settings').hidden) return;
  const pt = e.point, box = [[pt.x - 14, pt.y - 14], [pt.x + 14, pt.y + 14]];
  const hits = map.queryRenderedFeatures(box, { layers: hitLayers() });
  const pick = id => hits.find(f => f.layer.id === id);
  let f;
  if ((f = pick('alt-line'))) { selectRoute(f.properties.k, false); return; }
  if ((f = pick('chg'))) { chargerPopup(chargers[f.properties.i]); return; }
  if ((f = pick('cams'))) { camPopup(f.properties); return; }
  if (dest && route && dist(e.lngLat, dest) < 1000) { moveDestHere(e.lngLat); return; } // one tap near the destination: the pin goes there and is remembered
  if (dest && route) { // a route is on screen and you tapped a street: offer "go this way"
    const road = map.queryRenderedFeatures(box).find(h => h.sourceLayer === 'transportation' && h.geometry.type !== 'Point' && !/path|rail|ferry|aeroway|transit|pier/.test(h.properties.class || ''));
    if (road) {
      const el2 = document.createElement('div'); el2.className = 'tapcard';
      const rn = road.properties['name:ka'] || road.properties.name || 'ეს გზა';
      el2.innerHTML = `<div class="tc-name"></div><button class="btn on tc-go tc-via">🛣 ამ გზით წასვლა</button>${(dest.via || []).length ? '<button class="btn tc-go tc-clr">გზების გასუფთავება</button>' : ''}${navigating ? '' : '<button class="btn tc-go tc-here">📍 აქ წასვლა</button>'}`;
      el2.querySelector('.tc-name').textContent = rn;
      const at2 = e.lngLat; openPop(at2, el2);
      el2.querySelector('.tc-via').onclick = () => {
        closePop(); const v = { lat: +at2.lat.toFixed(6), lng: +at2.lng.toFixed(6) }; dest.via = [...(dest.via || []), v].slice(-3); drawVias();
        const o = dest.orig || dest, near = dist(v, dest) < 600; // a street right by the destination = how you like to arrive there: remember it
        if (near) { const ap = store.get('destApproach', []).filter(a => dist(a.from, o) > 80); ap.unshift({ from: { lat: +o.lat.toFixed(6), lng: +o.lng.toFixed(6) }, via: v }); store.set('destApproach', ap.slice(0, 50)); }
        toast(near ? 'დავიმახსოვრე: ამ ადგილზე ყოველთვის ამ გზით მიგიყვან' : 'მარშრუტი ამ გზით გადაეწყობა', 3000); calcRoute(false, navigating);
      };
      const c = el2.querySelector('.tc-clr'); if (c) c.onclick = () => { closePop(); dest.via = []; const o = dest.orig || dest; store.set('destApproach', store.get('destApproach', []).filter(a => dist(a.from, o) > 80)); drawVias(); calcRoute(false, navigating); };
      const h = el2.querySelector('.tc-here'); if (h) h.onclick = () => { closePop(); setDestination(at2.lat, at2.lng, rn, '', true); };
      return;
    }
  }
  if (navigating) return;
  f = hits.find(h => /^poi_/.test(h.layer.id));
  const el = document.createElement('div'); el.className = 'tapcard';
  el.innerHTML = '<div class="tc-name">…</div>';
  let name = '', addr = '', at = e.lngLat;
  if (f) { name = f.properties['name:ka'] || f.properties.name || ''; at = { lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] }; }
  const pop = openPop(at, el);
  try {
    await new Promise(r => setTimeout(r, Math.max(0, 1100 - (Date.now() - lastRev)))); lastRev = Date.now(); // Nominatim: max 1 request/second
    const q = new URLSearchParams({ lat: at.lat, lon: at.lng, format: 'jsonv2', zoom: 18, addressdetails: 1, 'accept-language': 'ka,en' });
    const r = await (await fetch('https://nominatim.openstreetmap.org/reverse?' + q)).json();
    const a = r.address || {};
    if (!name) name = r.name || [a.road, a.house_number].filter(Boolean).join(' ') || 'არჩეული წერტილი';
    addr = [a.road && a.road !== name ? a.road + (a.house_number ? ' ' + a.house_number : '') : '', a.suburb || a.city_district, a.city || a.town || a.village].filter(Boolean).join(', ');
  } catch { if (!name) name = 'არჩეული წერტილი'; }
  if (popup !== pop || !pop.isOpen()) return;
  el.innerHTML = `<div class="tc-name"></div><div class="tc-addr"></div><button class="btn on tc-go">წასვლა</button><button class="btn tc-go tc-chg">⚡ აქ დამტენია</button>`;
  el.querySelector('.tc-name').textContent = name;
  el.querySelector('.tc-addr').textContent = addr;
  el.querySelector('.tc-go').onclick = () => { closePop(); setDestination(at.lat, at.lng, name, addr); };
  el.querySelector('.tc-chg').onclick = () => { closePop(); addUserChg(at, f ? name : ''); };
});
// Your own "go this way" points (tap a street while a route is shown): small white dots on the map
let viaMarkers = [];
function drawVias() {
  viaMarkers.forEach(m => m.remove()); viaMarkers = [];
  for (const v of (dest && dest.via) || []) { const el = document.createElement('div'); el.className = 'via'; viaMarkers.push(new maplibregl.Marker({ element: el }).setLngLat([v.lng, v.lat]).addTo(map)); }
}
const longPress = ll => { if (Date.now() - lpFired < 1500) return; lpFired = Date.now();
  { // long-press on a charger YOU added: pick it up and move it
    const pt = map.project([ll.lng, ll.lat]), f = map.getLayer('chg') && map.queryRenderedFeatures([[pt.x - 22, pt.y - 22], [pt.x + 22, pt.y + 22]], { layers: ['chg'] }).map(h => chargers && chargers[h.properties.i]).find(p => p && p.src === 'user');
    if (f) { moveUserChg(f.id); return; }
    const cm = map.getLayer('cams') && map.queryRenderedFeatures([[pt.x - 22, pt.y - 22], [pt.x + 22, pt.y + 22]], { layers: ['cams'] }).find(h => h.properties.user);
    if (cm) { moveUserCam(cm.properties.id); return; }
  }
  setDestination(ll.lat, ll.lng, 'არჩეული წერტილი', `${ll.lat.toFixed(5)}, ${ll.lng.toFixed(5)}`, true); };
map.on('contextmenu', e => longPress(e.lngLat));
{ // touch long-press (≈0.6 s without moving) sets the destination
  let t = 0, sx = 0, sy = 0;
  const cancel = () => clearTimeout(t);
  map.on('touchstart', e => {
    cancel(); if (e.originalEvent.touches.length !== 1) return;
    sx = e.point.x; sy = e.point.y; const ll = e.lngLat;
    t = setTimeout(() => longPress(ll), 600);
  });
  map.on('touchmove', e => { if (Math.abs(e.point.x - sx) + Math.abs(e.point.y - sy) > 10) cancel(); });
  map.on('touchend', cancel); map.on('touchcancel', cancel); map.on('dragstart', cancel); map.on('zoomstart', cancel); map.on('rotatestart', cancel);
}
/* ---------- Routing (OSRM) ---------- */
let rerouteAt = 0, rerouteTimes = [];
let resumeNav = false, route = null, dest = null, stepIdx = 0, lastReroute = 0, offCount = 0, routing = false, routingAC = null, routingRe = false;
// A building's main entrance (OSM entrance=main/yes) near the found point, so the route ends at the door, not the back street
async function findEntrance(lat, lng) {
  const q = `[out:json][timeout:6];node(around:90,${lat.toFixed(6)},${lng.toFixed(6)})["entrance"~"^(main|yes|home)$"];out;`;
  const js = await Promise.race([overpassPost(q), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 4000))]);
  const rank = e => (e.tags.entrance === 'main' ? 0 : 1) * 1000 + dist({ lat, lng }, { lat: e.lat, lng: e.lon });
  const best = js.elements.filter(e => e.lat != null && e.tags && e.tags.entrance).sort((a, b) => rank(a) - rank(b))[0];
  return best ? { lat: best.lat, lng: best.lon, main: best.tags.entrance === 'main' } : null;
}
let dragHint = store.get('tapHint', 0), destTok = 0;
// Last 5 destinations: shown when you tap the empty search box
function addRecent(lat, lng, name, addr) {
  const r = store.get('recent', []).filter(x => dist(x, { lat, lng }) > 60 && x.name !== name);
  r.unshift({ lat: +lat.toFixed(6), lng: +lng.toFixed(6), name: String(name || '').slice(0, 80), addr: String(addr || '').slice(0, 120) });
  store.set('recent', r.slice(0, 5));
}
function showRecent() {
  const r = store.get('recent', []), ul = $('results');
  if ($('q').value.trim() || !r.length) return;
  ul.innerHTML = '<li class="rhead">🕘 ბოლო მისამართები</li>'; ul.hidden = false;
  for (const x of r) {
    const li = document.createElement('li'); li.innerHTML = `${esc(x.name)}<small>${esc(x.addr)}</small>`;
    li.onclick = () => { ul.hidden = true; $('q').blur(); setDestination(x.lat, x.lng, x.name, x.addr, true); };
    ul.appendChild(li);
  }
}
$('q').addEventListener('focus', showRecent);
$('q').addEventListener('click', showRecent);
async function setDestination(lat, lng, name, addr = '', exact = false) {
  closeKb(); // address found and picked: the Georgian keyboard goes away
  if (!resumeNav) addRecent(lat, lng, name, addr);
  const orig = { lat, lng };
  const fix = store.get('destFix', []).find(f => dist(f.from, orig) < 80); // you moved the pin here before: use your entrance
  if (fix) { lat = fix.to.lat; lng = fix.to.lng; exact = true; setTimeout(() => toast('შენი შენახული მისასვლელი', 3000), 800); }
  const appr = store.get('destApproach', []).find(a => dist(a.from, orig) < 80); // your usual way in
  dest = { lat, lng, name, addr, orig, fixed: !!fix, via: appr ? [appr.via] : [] }; drawVias();
  $('pinReset').hidden = !fix;
  closePop();
  if (!destMarker) {
    const el = document.createElement('div'); el.className = 'dest'; // a slim pin: blue like the route, white dot, tip on the exact spot
    el.innerHTML = '<svg viewBox="0 0 26 34"><path d="M13 33C13 33 2 20.5 2 12.5a11 11 0 0 1 22 0C24 20.5 13 33 13 33z" fill="#1f5fd6" stroke="#fff" stroke-width="2"/><circle cx="13" cy="12.5" r="4.2" fill="#fff"/></svg>';
    destMarker = new maplibregl.Marker({ element: el, draggable: true, anchor: 'bottom' }).setLngLat([lng, lat]).addTo(map);
    destMarker.on('dragend', () => moveDestHere(destMarker.getLngLat())); // fine-tune the destination by dragging the pin
  } else destMarker.setLngLat([lng, lat]);
  return setDestRest(lat, lng, name, addr, exact, orig);
}
function moveDestHere(ll) { // the pin goes here and is remembered for this destination
      if (!dest) return; destMarker.setLngLat([ll.lng, ll.lat]);
      const o = dest.orig || { lat: dest.lat, lng: dest.lng };
      dest = { lat: ll.lat, lng: ll.lng, name: dest.name, addr: dest.addr, orig: o, fixed: true };
      const fx = store.get('destFix', []).filter(f => dist(f.from, o) > 80); fx.unshift({ from: { lat: +o.lat.toFixed(6), lng: +o.lng.toFixed(6) }, to: { lat: +ll.lat.toFixed(6), lng: +ll.lng.toFixed(6) } });
      store.set('destFix', fx.slice(0, 50)); toast('📌 პინი აქ გადავიტანე და დავიმახსოვრე. შეცდომით? ↺ პინი თავიდან', 4000); $('pinReset').hidden = false;
      calcRoute(false);
}
async function setDestRest(lat, lng, name, addr, exact, orig) {
  const tok = ++destTok;
  if (!exact) findEntrance(lat, lng).then(async e => { // in the background: if the building has a mapped entrance, re-route to the door
    if (!e || tok !== destTok || !me || dist(e, { lat, lng }) < 20) return;
    if (await destTargets(dest)) return; // the address street is right there: arrive at the front, not at a yard-side door
    dest = { lat: e.lat, lng: e.lng, name, addr, orig }; destMarker.setLngLat([e.lng, e.lat]);
    toast(e.main ? 'მარშრუტი მთავარ შესასვლელამდე' : 'მარშრუტი შესასვლელამდე'); calcRoute(false);
  }).catch(() => {});
  if (dragHint < 3 && !resumeNav) { dragHint++; store.set('tapHint', dragHint); setTimeout(() => toast('პინი არასწორ ადგილზეა? უბრალოდ დააჭირე რუკაზე სწორ ადგილს, დავიმახსოვრებ', 4000), 2600); }
  $('dstName').textContent = name; $('dstAddr').textContent = addr;
  $('rDist').textContent = $('rTime').textContent = $('rEta').textContent = '…';
  $('dstBox').hidden = false; $('chgOnRoute').hidden = true; document.body.classList.add('route');
  if (!me) { map.easeTo({ center: [lng, lat], zoom: 15 }); toast('ველოდები GPS-ს, მერე გამოჩნდება მარშრუტი', 4000); waitForGps(); return; }
  await calcRoute(true);
}
function waitForGps() {
  const iv = setInterval(() => { if (!dest) clearInterval(iv); else if (me) { clearInterval(iv); calcRoute(true); } }, 1000);
}
let routes = [];
// Where the car should stop for this pin: on the street of the address (the front), not on whatever lane is nearest (often the back yard)
const STREET_HW = 'motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link';
const stem = t => (t || '').toLowerCase().replace(/ქუჩა|გამზირი|ჩიხი|შესახვევი|ხეივანი|სანაპირო|street|st\.|avenue|ave\.|lane|улица|ул\.|проспект/g, ' ').replace(/[^\p{L}\p{N} ]/gu, ' ').split(/\s+/).filter(w => w.length > 2 && !/^\d/.test(w));
// Candidate stopping points next to the pin: the closest spot on each nearby street (address street first). Routing tries them all
// and keeps the quickest, so a divided road or one-way never sends you round the block to reach the "other" side.
async function destTargets(d) {
  if (d.tgtFor === d.lat + ',' + d.lng) return d.tgts;
  d.tgtFor = d.lat + ',' + d.lng; d.tgts = null;
  try {
    const js = await Promise.race([overpassPost(`[out:json][timeout:8];(way(around:180,${d.lat.toFixed(6)},${d.lng.toFixed(6)})["highway"~"^(${STREET_HW})$"];way(around:40,${d.lat.toFixed(6)},${d.lng.toFixed(6)})["building"]["addr:street"];)->.r;is_in(${d.lat.toFixed(6)},${d.lng.toFixed(6)})->.a;way(pivot.a)["addr:street"]->.p;(.r;.p;);out tags geom;`), new Promise((_, rj) => setTimeout(() => rj(0), 3500))]);
    const bld = js.elements.find(w => w.tags && !w.tags.highway && w.tags['addr:street']); // the building or the whole site (TV centre, mall, hospital) the pin is in
    const want = [...new Set([...stem(d.addr), ...stem(d.name), ...stem(bld && bld.tags['addr:street'])])];
    const P = proj(d.lat, d.lng), m = pxToM(d.lat), c = [];
    for (const w of js.elements) {
      if (!w.tags || !w.tags.highway || !w.geometry) continue;
      const g = w.geometry.map(q => proj(q.lat, q.lon)), nm = stem([w.tags.name, w.tags['name:ka'], w.tags['name:en'], w.tags['name:ru']].join(' '));
      const match = nm.some(x => want.some(y => x.startsWith(y.slice(0, 5)) || y.startsWith(x.slice(0, 5))));
      let best = Infinity, bp = null;
      for (let i = 1; i < g.length; i++) { const q = closestOnSeg(P, g[i - 1], g[i]), dd = pdist(P, q) * m; if (dd < best) { best = dd; bp = q; } }
      if (bp && best < (match ? 180 : 70)) c.push({ ...unproj(bp), gap: best, match });
    }
    c.sort((a, b) => (a.match ? a.gap - 1000 : a.gap) - (b.match ? b.gap - 1000 : b.gap));
    const out = []; for (const x of c) if (!out.some(o => dist(o, x) < 15)) out.push(x); // one point per street side
    d.tgts = out.length ? out.slice(0, 3) : null;
  } catch {}
  return d.tgts;
}
// TomTom (free key): how long each route takes in today's traffic. OSRM keeps giving the turns; TomTom re-times the same line.
async function trafficTimes(rs, signal) {
  const k = ttKey(); if (!k || !rs.length) return;
  await Promise.all(rs.map(async r => {
    if (r.ttDone) return;
    try {
      const c = r.geometry.coordinates, n = Math.max(1, Math.ceil(c.length / 120)), pts = c.filter((_, i) => i % n === 0 || i === c.length - 1);
      const a = c[0], b = c[c.length - 1];
      const u = `https://api.tomtom.com/routing/1/calculateRoute/${a[1]},${a[0]}:${b[1]},${b[0]}/json?traffic=true&travelMode=car&routeRepresentation=summaryOnly&key=${encodeURIComponent(k)}`;
      const j = await (await fetch(u, { method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ supportingPoints: pts.map(([x, y]) => ({ latitude: y, longitude: x })) }) })).json();
      const sm = j.routes && j.routes[0] && j.routes[0].summary; if (!sm || !sm.travelTimeInSeconds) return;
      const f = sm.travelTimeInSeconds / (r.duration || 1); if (!(f > 0.3 && f < 6)) return;
      r.legs.forEach(l => l.steps.forEach(st => { st.duration *= f; })); // every step in traffic time: the ETA while driving stays right
      r.durFree = r.duration; r.duration = sm.travelTimeInSeconds; r.jam = sm.trafficDelayInSeconds || 0; r.ttDone = true;
    } catch {}
  }));
}
// The road you have just driven (last ~3.5 km). A new route that runs back along it = "turn around and go back" = wrong.
const trackPts = [];
function backtracks(r) {
  if (trackPts.length < 4) return false;
  const c = r.geometry.coordinates, recent = trackPts.slice(0, -2); // not the last ~60 m: that is where you are now
  let along = 0, back = 0;
  for (let i = 1; i < c.length && along < 2500; i++) {
    const a = { lat: c[i - 1][1], lng: c[i - 1][0] }, b = { lat: c[i][1], lng: c[i][0] }, L = dist(a, b); along += L;
    if (along < 60) continue;
    if (recent.some(t => dist(t, b) < 35)) back += L;
  }
  return back > 150;
}
async function calcRoute(fit, reroute) {
  if (!me || !dest) return;
  if (routing && reroute && !routingRe && routingAC) routingAC.abort(); // you left the line: drop the slow background check, reroute now
  routing = true; routingRe = !!reroute;
  const ac = new AbortController(), to = setTimeout(() => ac.abort(), reroute ? 7000 : 9000); routingAC = ac;
  try {
    // when driving, start the new route in the direction you are already going (no U-turn suggestions)
    const brg = navigating && (me.speed || 0) > 2 ? `&bearings=${Math.round(heading) % 360},60;` : '';
    const tgs = (!dest.fixed && await destTargets(dest)) || [{ lat: dest.lat, lng: dest.lng, gap: 0, match: true }];
    const vias = (dest.via || []).map(v => `${v.lng.toFixed(6)},${v.lat.toFixed(6)};`).join('');
    let o = me;
    if (reroute && navigating && (me.speed || 0) > 3) { // the answer takes ~1–2 s: start the new route where you will be by then, on your road
      const ahead = Math.min(60, me.speed * 2.5), k = Math.cos(me.lat * Math.PI / 180), h = heading * Math.PI / 180;
      const q = { lat: me.lat + Math.cos(h) * ahead / 111320, lng: me.lng + Math.sin(h) * ahead / (111320 * k) };
      const rs = snapToRoads(q, heading); o = rs || q;
    }
    const path = (tg, alts) => `${o.lng},${o.lat};${vias}${tg.lng.toFixed(6)},${tg.lat.toFixed(6)}?overview=full&geometries=geojson&steps=true&alternatives=${vias ? 'false&continue_straight=true' : alts}${brg ? brg + ';'.repeat((dest.via || []).length) : ''}`;
    if (reroute) { setSrc('alts', FC()); setSrc('altlbl', FC()); }
    const ask = (base, q) => fetch(base + q, { signal: ac.signal }).then(r => r.json()).then(j => { if (j.code !== 'Ok' || !j.routes.length) throw new Error(j.message || j.code); return j; });
    const both = q => Promise.any([ask(OSRM, q), ask(OSRM2, q)]);
    const extra = tgs.slice(1).map(tg => both(path(tg, 'false')).then(j => ({ r: j.routes[0], tg })).catch(() => null));
    const j = await both(path(tgs[0], reroute ? 'false' : '3')).catch(e => { throw (e.errors && e.errors.find(x => x.name !== 'AbortError')) || (e.errors && e.errors[0]) || e; });
    if (routingAC !== ac) return; // a newer request replaced this one
    if (reroute && navigating) { // the road you are on is not in the map yet (new / just rebuilt): the router starts from the nearest road it knows
      const c0 = j.routes[0].geometry.coordinates[0], gap = dist(me, { lat: c0[1], lng: c0[0] });
      if (gap > 45) { // don't show a route that starts somewhere else and jumps around: follow you until you reach a road the map knows
        if (!unmappedAt) toast('ეს გზა რუკაზე ჯერ არ არის. გამოგყვები, სანამ ცნობილ გზაზე გახვალ', 5000);
        unmappedAt = Date.now(); lastReroute = Date.now() + 5000; return; // ask again in ~10 s
      }
      unmappedAt = 0;
    }
    routes = j.routes.map(r => fixTurns(mergeLegs(r)));
    if (reroute && navigating) for (const r of routes) { // the request started a little ahead of you: join the line from where you are now
      const c0 = r.geometry.coordinates[0], gap = dist(me, { lat: c0[1], lng: c0[0] }), st0 = r.legs[0].steps[0];
      if (gap > 6 && gap < 150) { const p = [me.lng, me.lat]; r.geometry.coordinates.unshift(p); if (st0.geometry) st0.geometry.coordinates.unshift(p); st0.distance += gap; st0.duration += gap / Math.max(me.speed || 0, 6); r.distance += gap; r.duration += gap / Math.max(me.speed || 0, 6); st0.maneuver.location = p; }
    }
    // the other street sides: keep one if it is clearly quicker (cost = driving time + a little for the walk from where you stop)
    const anyM = tgs.some(t => t.match), cost = (r, tg) => r.duration + tg.gap * 0.6 + (tg.match || !anyM ? 0 : 90);
    let bestC = cost(routes[0], tgs[0]);
    for (const x of await Promise.all(extra)) if (x && cost(x.r, x.tg) < bestC - 15) { bestC = cost(x.r, x.tg); routes = [fixTurns(mergeLegs(x.r)), ...routes.filter(r => r !== routes[0])]; }
    if (reroute && navigating && backtracks(routes[0])) { // the quickest way OSRM knows is back along your road: find one that goes on from where you are
      const cand = [];
      const ahead = (m) => { const k = Math.cos(me.lat * Math.PI / 180), h = heading * Math.PI / 180; const q = { lat: o.lat + Math.cos(h) * m / 111320, lng: o.lng + Math.sin(h) * m / (111320 * k) }; return snapToRoads(q, heading); };
      const tg = tgs[0], tail = `${tg.lng.toFixed(6)},${tg.lat.toFixed(6)}?overview=full&geometries=geojson&steps=true&alternatives=false&continue_straight=true`;
      const reqs = [both(path(tg, '3')).then(j2 => j2.routes).catch(() => [])];
      for (const m of [500, 1200]) { const v = ahead(m); if (v) reqs.push(both(`${o.lng},${o.lat};${v.lng.toFixed(6)},${v.lat.toFixed(6)};${tail}${brg ? brg + ';' : ''}`).then(j2 => j2.routes.slice(0, 1)).catch(() => [])); }
      (await Promise.all(reqs)).forEach(a => cand.push(...a));
      if (routingAC !== ac) return;
      const ok = cand.map(r => fixTurns(mergeLegs(r))).filter(r => !backtracks(r)).sort((a, b) => a.duration - b.duration);
      if (ok.length) routes = [ok[0]];
    }
    let traf = false;
    if (ttKey() && !reroute) { // live traffic: re-time every candidate (max ~3 s), then the quickest in traffic goes first
      const tac = new AbortController(), tto = setTimeout(() => tac.abort(), 3500); ac.signal.addEventListener('abort', () => tac.abort());
      await trafficTimes(routes, tac.signal); clearTimeout(tto);
      if (routingAC !== ac) return;
      traf = routes.some(r => r.ttDone);
      if (traf) routes = routes.slice().sort((x, y) => x.duration - y.duration);
      if (traf && !navigating && routes[0].jam > 180) toast(`საცობი გზაზე: +${Math.round(routes[0].jam / 60)} წთ (დრო უკვე ითვალისწინებს)`, 4000);
    }
    // OSRM has no traffic and over-rates fast roads (e.g. the embankment): in town, take the clearly shorter way when it is almost as quick
    if (!navigating && !traf) { // only when planning: never swap the road under you while driving
      const b0 = routes[0], sh = routes.reduce((a, r) => r.duration <= b0.duration * 1.15 && r.distance < a.distance ? r : a, b0);
      if (sh !== b0 && sh.distance < b0.distance * 0.92) routes = [sh, ...routes.filter(r => r !== sh)];
    }
    if (navigating && !reroute && route) { // 3-minute check while driving: switch only if clearly faster (≥10% and ≥2 min), else keep the current line
      const steps = route.legs[0].steps; let left = 0; for (let i = Math.max(0, stepIdx - 1); i < steps.length; i++) left += steps[i].duration;
      if (!(routes[0].duration < left * 0.9 && left - routes[0].duration > 120)) { routes = [route, ...routes.filter(r => Math.abs(r.distance - route.distance) > 80)]; drawAlts(); return; }
    }
    selectRoute(0, fit && !resumeNav);
    if (resumeNav) $('startNav').click(); // reopened during a trip: carry on straight away
    if (reroute) { dimRoute(false); rerouteAt = Date.now(); toast('ახალი მარშრუტი', 2000); say(['reroute'], 0); }
    if (!reroute && routes.length < 3 && !(dest.via || []).length) setTimeout(() => addViaAlts(routes[0], brg), 300); // OSRM often gives no alternatives: look for more in the background
  } catch (err) { if (routingAC !== ac) return; toast('მარშრუტი ვერ მოიძებნა: ' + (err.name === 'AbortError' ? 'ინტერნეტი ნელია' : err.message), 4000); if (reroute) lastReroute = Date.now() - 3000; }
  finally { clearTimeout(to); if (routingAC === ac) { routing = false; routingAC = null; routingRe = false; } }
}
// OSRM's turn words can be wrong where the road only bends or changes name (e.g. "turn right" on a straight avenue):
// judge every turn again by the real angle of the road ~40 m before and after the junction
function brgAlong(coords, fromEnd) {
  const c = fromEnd ? coords.slice().reverse() : coords; if (!c || c.length < 2) return null;
  const a = { lat: c[0][1], lng: c[0][0] }; let b = null;
  for (let i = 1; i < c.length; i++) { b = { lat: c[i][1], lng: c[i][0] }; if (dist(a, b) > 40) break; }
  const k = Math.cos(a.lat * Math.PI / 180), br = (Math.atan2((b.lng - a.lng) * k, b.lat - a.lat) * 180 / Math.PI + 360) % 360;
  return fromEnd ? (br + 180) % 360 : br;
}
/* ---------- Own traffic: the car learns how fast you really get through each street (by hour, workday/weekend) ---------- */
// ~65 m cells × 8 directions × hour of day. Each pass through a cell stores the real average speed there (stops at lights and jams count).
const SPD = store.get('spd', {}); let spdSave = 0, cellIn = null, jamFrom = 0;
const cellOf = (lat, lng) => Math.round(lat / 0.0006) + ':' + Math.round(lng / 0.0008);
const dirOf = h => Math.round((((h % 360) + 360) % 360) / 45) % 8;
const dayT = d => (d.getDay() === 0 || d.getDay() === 6 ? 'w' : 'd');
function learnSpeed(p) {
  if (demo || !p || (p.acc || 0) > 30) return;
  const key = cellOf(p.lat, p.lng), now = Date.now();
  if (!cellIn) { cellIn = { key, t: now, lat: p.lat, lng: p.lng }; return; }
  if (key === cellIn.key) return;
  const dt = (now - cellIn.t) / 1000, d = dist(cellIn, p);
  if (dt > 1 && dt < 900 && d > 25 && d < 400) {
    const v = d / dt * 3.6; if (v < 140) {
      const k = cellIn.key + '|' + dirOf(brg(cellIn, p)) + '|' + dayT(new Date()) + new Date().getHours(), e = SPD[k];
      if (e) { const n = Math.min(e[1], 12); e[0] = Math.round((e[0] * n + v) / (n + 1) * 10) / 10; e[1] = Math.min(e[1] + 1, 99); }
      else if (Object.keys(SPD).length < 20000) SPD[k] = [Math.round(v * 10) / 10, 1];
      if (now - spdSave > 30000) { spdSave = now; store.set('spd', SPD); }
    }
  }
  cellIn = { key, t: now, lat: p.lat, lng: p.lng };
}
function brg(a, b) { const k = Math.cos(a.lat * Math.PI / 180); return (Math.atan2((b.lng - a.lng) * k, b.lat - a.lat) * 180 / Math.PI + 360) % 360; }
function learnedV(lat, lng, dir, d) { // km/h usually driven here at this time (this hour, ±1 h a little less), or null
  const c = cellOf(lat, lng), t = dayT(d), h = d.getHours(); let sw = 0, sv = 0;
  for (const [dh, w] of [[0, 1], [-1, 0.5], [1, 0.5]]) {
    for (const dd of [dir, (dir + 1) % 8, (dir + 7) % 8]) { const e = SPD[c + '|' + dd + '|' + t + ((h + dh + 24) % 24)]; if (e) { const ww = w * Math.min(e[1], 6) * (dd === dir ? 1 : 0.4); sw += ww; sv += ww / Math.max(e[0], 2); } }
  }
  return sw >= 1 ? sw / sv : null; // harmonic mean: right for averaging times
}
const rushHour = d => { const m = d.getHours() * 60 + d.getMinutes(), wd = d.getDay() > 0 && d.getDay() < 6; return wd && ((m >= 480 && m <= 630) || (m >= 1050 && m <= 1230)); };
function ownTraffic(r) { // re-time each step with what you have learned (or a rush-hour margin in town), and mark slow parts
  if (r.own) return r; r.own = true;
  const d0 = new Date(), rush = rushHour(d0), jams = [], all = r.geometry.coordinates;
  let tot = 0; for (let i = 1; i < all.length; i++) tot += dist({ lat: all[i - 1][1], lng: all[i - 1][0] }, { lat: all[i][1], lng: all[i][0] });
  let along = 0, run = null, durAll = 0;
  for (const st of r.legs[0].steps) {
    const c = st.geometry && st.geometry.coordinates; if (!c || c.length < 2 || !(st.distance > 0) || !(st.duration > 0)) { durAll += st.duration || 0; continue; }
    const vf = st.distance / st.duration * 3.6; let tNew = 0;
    for (let i = 1; i < c.length; i++) {
      const a = { lat: c[i - 1][1], lng: c[i - 1][0] }, b = { lat: c[i][1], lng: c[i][0] }, L = dist(a, b); if (L < 0.5) continue;
      const n = Math.max(1, Math.round(L / 40)), dr = dirOf(brg(a, b));
      for (let k = 0; k < n; k++) {
        const f = (k + 0.5) / n, p = { lat: a.lat + (b.lat - a.lat) * f, lng: a.lng + (b.lng - a.lng) * f }, seg = L / n;
        const v = learnedV(p.lat, p.lng, dr, d0);
        let vu = v ? Math.max(Math.min(v, vf * 1.25), 3) : vf; // learned speed, never wildly faster than the map's
        if (!v && rush && inTown(p)) vu = vf / 1.3;               // nothing learned yet: rush hour in town is ~30% slower
        tNew += seg / (vu / 3.6); along += seg;
        const lv = v && (v < 12 || v < vf * 0.35) ? 2 : v && v < vf * 0.6 ? 1 : 0;
        if (lv) { if (run && run.lv === lv) run.c.push([p.lng, p.lat]); else { if (run) jams.push(run); run = { lv, c: [[p.lng, p.lat]] }; } run.f = tot ? along / tot : 0; }
        else if (run) { jams.push(run); run = null; }
      }
    }
    st.duration = tNew; durAll += tNew;
  }
  if (run) jams.push(run);
  r.durBase = r.duration; r.duration = durAll;
  r.jams = jams.filter(j => j.c.length >= 2).map(j => ({ type: 'Feature', properties: { lv: j.lv, f: j.f }, geometry: { type: 'LineString', coordinates: j.c } }));
  return r;
}
function fixTurns(r) {
  r.legs.forEach(l => l.steps.forEach((st, i) => {
    const m = st.maneuver; if (!/^(turn|new name|continue|end of road|merge|notification)$/.test(m.type) || i === 0) return;
    const bIn = brgAlong(l.steps[i - 1].geometry?.coordinates, true), bOut = brgAlong(st.geometry?.coordinates, false);
    if (bIn == null || bOut == null) return;
    const d = ((bOut - bIn + 540) % 360) - 180, a = Math.abs(d), side = d > 0 ? 'right' : 'left';
    m.modifier = a < (m.type === 'turn' ? 12 : 22) ? 'straight' : a < 50 ? 'slight ' + side : a < 135 ? side : a < 165 ? 'sharp ' + side : 'uturn';
    if (m.modifier === 'uturn' && m.type !== 'continue' && m.type !== 'turn') m.modifier = 'sharp ' + side;
  }));
  return ownTraffic(r);
}
// Extra alternatives: route through a point to the left / right of the main route, keep the ones that are really different
function mergeLegs(r) {
  if (r.legs.length < 2) return r;
  const steps = [];
  r.legs.forEach((l, i) => l.steps.forEach(st => {
    if (i < r.legs.length - 1 && st.maneuver.type === 'arrive') return;
    if (i > 0 && st.maneuver.type === 'depart') return;
    steps.push(st);
  }));
  return { ...r, legs: [{ steps }] };
}
async function addViaAlts(main, brg) {
  const mine = main, c = main.geometry.coordinates;
  if (main.distance < 1200) return;
  const [ax, ay] = c[0], [bx, by] = c[c.length - 1], [mx, my] = c[Math.floor(c.length / 2)];
  const kx = Math.cos(my * Math.PI / 180), dx = (bx - ax) * kx, dy = by - ay, L = Math.hypot(dx, dy) || 1e-9;
  const off = Math.min(0.22 * L, 0.045); // degrees (~5 km max)
  const vias = [1, -1].map(sgn => [mx + sgn * (-dy / L) * off / kx, my + sgn * (dx / L) * off]);
  const mainP = c.filter((_, i) => i % 4 === 0).map(([x, y]) => proj(y, x));
  for (const [vx, vy] of vias) {
    try {
      const url = `${OSRM}${ax},${ay};${vx.toFixed(6)},${vy.toFixed(6)};${bx},${by}?overview=full&geometries=geojson&steps=true&continue_straight=true${brg ? brg + ';' : ''}`;
      const j = await (await fetch(url)).json();
      if (routes[0] !== mine || j.code !== 'Ok' || !j.routes.length) continue;
      const r = fixTurns(mergeLegs(j.routes[0]));
      if (r.duration > main.duration * 1.45 || r.legs[0].steps.some(st => st.maneuver.modifier === 'uturn')) continue;
      const pts = r.geometry.coordinates.filter((_, i) => i % 4 === 0), tol = 30 / pxToM(my);
      const shared = pts.filter(([x, y]) => { const P = proj(y, x); return mainP.some(Q => Math.abs(P.x - Q.x) < tol && Math.abs(P.y - Q.y) < tol); }).length / pts.length;
      const dupe = routes.some(o => Math.abs(o.distance - r.distance) < 80 && Math.abs(o.duration - r.duration) < 30);
      if (shared > 0.75 || dupe) continue;
      if (ttKey() && main.ttDone) { await trafficTimes([r]); if (routes[0] !== mine) continue; }
      routes.push(r); drawAlts();
    } catch {}
  }
}
function drawAlts() {
  const idx = routes.indexOf(route), alts = [], lbls = [];
  routes.forEach((r, k) => { // alternatives: grey, tap to choose
    if (k === idx) return;
    alts.push({ type: 'Feature', properties: { k }, geometry: r.geometry });
    const c = r.geometry.coordinates, diff = Math.round((r.duration - route.duration) / 60);
    lbls.push({ type: 'Feature', properties: { label: `${diff > 0 ? '+' : ''}${diff} წთ · ${fmtDist(r.distance)}` }, geometry: { type: 'Point', coordinates: c[Math.floor(c.length / 2)] } });
  });
  setSrc('alts', FC(alts)); setSrc('altlbl', FC(lbls));
  if (!navigating && alts.length && dest && dest.altHint !== alts.length) { dest.altHint = alts.length; toast(`${alts.length === 1 ? 'ნაპოვნია სხვა გზაც' : 'ნაპოვნია ' + alts.length + ' სხვა გზა'}: ღია ლურჯი წყვეტილი ხაზი, დააჭირე და აირჩევ`, 4000); }
  $('alts').hidden = routes.length < 2 || navigating;
  $('alts').innerHTML = routes.map((r, k) => `<button class="btn small ${k === idx ? 'on' : ''}" data-k="${k}">${fmtTime(r.duration)}<small>${fmtDist(r.distance)}</small></button>`).join('');
  $('alts').querySelectorAll('button').forEach(b => b.onclick = () => selectRoute(+b.dataset.k, false));
}
function selectRoute(idx, fit) {
  route = routes[idx]; anim.lastAlong = null; anim.pred = null; stepIdx = 0; lastSeg = 0; offLine = false; voice.played.clear(); doneFrac = 0; setDone(0); anim.fFrom = anim.fTo = 0;
  drawAlts();
  setSrc('route', FC([{ type: 'Feature', properties: {}, geometry: route.geometry }]));
  jamFrom = 0; for (const id of ['jam-line', 'jam-ghost']) if (map.getLayer(id)) map.setFilter(id, ['>=', ['get', 'f'], 0]); setSrc('jam', FC(route.jams || []));
  // The car route ends on the nearest drivable road; a dotted line shows the last bit to your pin (yard, private lane…)
  const end = route.geometry.coordinates[route.geometry.coordinates.length - 1];
  const gap = dest ? dist({ lat: end[1], lng: end[0] }, dest) : 0;
  setSrc('conn', gap > 12 ? FC([{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [end, [dest.lng, dest.lat]] } }]) : FC());
  if (gap > 60 && !navigating) toast(`მანქანის გზა ნიშნულამდე ${Math.round(gap)} მ-ით ადრე მთავრდება (წერტილოვანი ხაზი). თუ არასწორია, ნიშნული გადაათრიე`, 6000);
  if (fit) fitRoute();
  $('rDist').textContent = fmtDist(route.distance);
  $('rTime').textContent = fmtTime(route.duration);
  $('rEta').textContent = fmtClock(route.duration);
  batWarned = false; batPreview(); wxRouteSoon();
  countChargersOnRoute();
  if (navigating) updateNav();
}
function routeBounds(r = route) {
  let w = 180, s = 90, e = -180, n = -90;
  const pts = dest && r === route ? [...r.geometry.coordinates, [dest.lng, dest.lat]] : r.geometry.coordinates;
  for (const [x, y] of pts) { if (x < w) w = x; if (x > e) e = x; if (y < s) s = y; if (y > n) n = y; }
  return { w, s, e, n };
}
function fitRoute() {
  if (!route) return;
  const b = routeBounds(), wide = innerWidth > 640;
  map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
  map.fitBounds([[b.w, b.s], [b.e, b.n]], { padding: { left: wide ? 480 : 30, top: wide ? 40 : 300, right: 100, bottom: wide ? 130 : 160 }, bearing: 0, pitch: 0, maxZoom: 17, duration: 600 });
}
function clearAll() {
  stopNav();
  route = dest = null; routes = [];
  setSrc('route', FC()); setSrc('jam', FC()); setSrc('conn', FC()); setSrc('alts', FC()); setSrc('altlbl', FC());
  destMarker && destMarker.remove(); destMarker = null; viaMarkers.forEach(m => m.remove()); viaMarkers = [];
  $('dstBox').hidden = true; $('q').value = ''; document.body.classList.remove('route');
  wxRoute = null; wxRouteKey = ''; wxBadge();
}
$('clearRoute').onclick = clearAll;
$('startNav').onclick = () => {
  if (!route) { toast('ჯერ მარშრუტი არ არის'); return; }
  navigating = true; zoomBias = 0; paceReset(); trackPts.length = 0; document.body.classList.add('nav'); drawChargers(); drawCams(); lastLayerRedraw = Date.now();
  drawAlts(); closePop();
  $('man').hidden = $('eta').hidden = false;
  follow = false; setFollow(true); unlockAudio(); if (!resumeNav) say(['start'], 0); resumeNav = false;
  store.set('activeNav', { dest, name: $('dstName').textContent, addr: $('dstAddr').textContent, t: Date.now() });
  if (me) glideTo(me.lat, me.lng, heading, null);
  updateNav();
  if (batNow() == null) toastAction('რამდენი % გაქვს ბატარეა?', 'მითითება', openBat);
};
let lastLayerRedraw = 0;
// While driving: look again for the fastest way + alternatives every 3 minutes (grey lines, tap one to switch)
setInterval(() => { if (navigating && !routing && !demo && me && dest) calcRoute(false, false); }, 180000);
setInterval(() => { if (navigating && !demo) { const a = store.get('activeNav'); if (a) { a.t = Date.now(); store.set('activeNav', a); } } }, 30000);
function stopNav() {
  stopDemo(); localStorage.removeItem('activeNav');
  const was = navigating;
  navigating = false;
  if (was) { drawChargers(); drawCams(); setFollow(follow); doneFrac = 0; setDone(0); anim.fFrom = anim.fTo = 0; } document.body.classList.remove('nav');
  $('man').hidden = $('eta').hidden = $('street').hidden = true;
}
$('endNav').onclick = () => { stopNav(); setFollow(false); fitRoute(); };
$('overview').onclick = () => { setFollow(false); fitRoute(); };
/* ---------- Turn-by-turn ---------- */
const MOD_KA = { left: 'მარცხნივ', right: 'მარჯვნივ', 'slight left': 'ოდნავ მარცხნივ', 'slight right': 'ოდნავ მარჯვნივ', 'sharp left': 'მკვეთრად მარცხნივ', 'sharp right': 'მკვეთრად მარჯვნივ', straight: 'პირდაპირ', uturn: 'შემობრუნება' };
function stepLabel(s) {
  const t = s.maneuver.type, m = s.maneuver.modifier;
  if (t === 'arrive') return 'დანიშნულების ადგილი';
  if (t === 'roundabout' || t === 'rotary') return `წრეზე, ${s.maneuver.exit || ''} გასასვლელი` + (s.name ? ` · ${s.name}` : '');
  return s.name || MOD_KA[m] || 'გააგრძელეთ';
}
let projCache = { r: null, pts: [] };
// Speed limit of the road you're on: OSM maxspeed of the roads along the route (fetched once per route)
// Georgian defaults when the tag is a zone: town 60, outside towns 90, motorway 110, living street 20.
let roadLimit = null, camLimit = null, limCand = null, limN = 0;
// Georgian law: settlements 60, outside settlements 90, motorway 110, living street 20. OSM tag wins when present.
function parseMax(t) {
  const fb = [t['maxspeed:forward'], t['maxspeed:backward']].map(x => parseInt(x)).filter(x => x > 0);
  const v = (t.maxspeed || (fb.length ? String(Math.max(...fb)) : '')).trim();
  if (/^\d+$/.test(v)) return +v;
  if (/mph$/.test(v)) return Math.round(parseInt(v) * 1.609);
  return { 'GE:urban': 60, 'GE:rural': 90, 'GE:motorway': 110, 'GE:living_street': 20, walk: 20 }[v] || null;
}
// Big towns: always "in a settlement" (60), whatever the street pattern around you looks like
const TOWNS = [[41.63, 41.86, 44.66, 45.03], [41.50, 41.58, 44.94, 45.08], [41.57, 41.69, 41.55, 41.70], [42.22, 42.30, 42.63, 42.76], [41.96, 42.01, 44.07, 44.15], [42.48, 42.54, 41.83, 41.91]]; // Tbilisi, Rustavi, Batumi, Kutaisi, Gori, Zugdidi
const inTown = p => TOWNS.some(([a, b, c, d]) => p.lat > a && p.lat < b && p.lng > c && p.lng < d);
function townCap(v, hw, p) { return v && p && inTown(p) && hw !== 'motorway' && v > 80 ? 80 : v; }
// Roads where the sign is not the town default and OSM has no maxspeed yet (tell us more and they go here)
function knownLimit(t) {
  const n = [t.name, t['name:ka'], t['name:en'], t['name:ru']].filter(Boolean).join(' ');
  if (/^(trunk|primary|secondary)/.test(t.highway || '') && /სანაპირო|embankment|набережная/i.test(n)) return 70; // Tbilisi embankments (Mtkvari, both banks)
  // Tbilisi main roads signed above the town 60 (city speed-control list): Kakheti highway 80, Aghmashenebeli alley 80, Gldani bridges road 70
  if (/^(motorway|trunk|primary|secondary)/.test(t.highway || '')) {
    if (/აღმაშენებლის ხეივ|aghmashenebeli al|агмашенебели аллея/i.test(n)) return 80;
    if (/კახეთის (გზატკეცილ|ტრასა)|kakheti (highway|road)|кахетинское шоссе/i.test(n)) return 80;
    if (/ბალანჩინ|შეშელიძ|balanchin|sheshelidze/i.test(n)) return 70;
  }
  return null;
}
function defaultLimit(hw, urban) {
  if (hw === 'motorway') return 110;
  if (hw === 'living_street') return 20;
  if (/^(residential|service)$/.test(hw)) return 60;
  return urban ? 60 : 90;
}
// Web Mercator in "pixels at zoom 17", for fast distance maths
const WS = 256 * 2 ** 17;
function proj(lat, lng) { const s = Math.sin(lat * Math.PI / 180); return { x: (lng + 180) / 360 * WS, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * WS }; }
function unproj(p) { const n = Math.PI - 2 * Math.PI * p.y / WS; return { lat: 180 / Math.PI * Math.atan(Math.sinh(n)), lng: p.x / WS * 360 - 180 }; }
function closestOnSeg(P, A, B) {
  const dx = B.x - A.x, dy = B.y - A.y, L2 = dx * dx + dy * dy;
  const t = L2 ? Math.max(0, Math.min(1, ((P.x - A.x) * dx + (P.y - A.y) * dy) / L2)) : 0;
  return { x: A.x + t * dx, y: A.y + t * dy };
}
const pdist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
// Roads around you (OSM via Overpass), fetched by area as you drive: works with or without a route.
const limWays = new Map(); let limCenter = null, limBusy = false, limRetry = 0;
const HW = 'motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link';
async function loadLimitsAround(p, kmh) {
  if (limBusy || Date.now() - limRetry < 30000) return;
  const fast = (kmh || 0) > 70, R = fast ? 2000 : 800;
  if (limCenter && dist(limCenter, p) < R * 0.55) return;
  limBusy = true;
  try {
    const js = await overpassPost(`[out:json][timeout:40];way(around:${R},${p.lat.toFixed(5)},${p.lng.toFixed(5)})["highway"~"^(${HW})$"];out tags geom;`);
    limCenter = { lat: p.lat, lng: p.lng };
    for (const w of js.elements) {
      if (!w.geometry || limWays.has(w.id)) continue;
      const g = w.geometry.map(q => proj(q.lat, q.lon)), t = w.tags || {};
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const q of g) { if (q.x < x0) x0 = q.x; if (q.x > x1) x1 = q.x; if (q.y < y0) y0 = q.y; if (q.y > y1) y1 = q.y; }
      limWays.set(w.id, { id: w.id, name: t['name:ka'] || t.name || '', hw: t.highway, tag: parseMax(t) || knownLimit(t), known: !parseMax(t) && !!knownLimit(t), pts: g, bb: { x0, x1, y0, y1 } });
    }
    if (limWays.size > 6000) { const P = proj(p.lat, p.lng); for (const [id, w] of limWays) if (Math.abs(w.bb.x0 - P.x) > 30000 || Math.abs(w.bb.y0 - P.y) > 30000) limWays.delete(id); }
  } catch (e) { limRetry = Date.now(); }
  limBusy = false;
}
let urbanAt = null, urbanVal = false;
function isUrban(p, P) { // built-up area = many residential streets within ~400 m
  if (urbanAt && dist(urbanAt, p) < 150) return urbanVal;
  const tol = 400 / pxToM(p.lat); let n = 0;
  for (const w of limWays.values()) {
    if (!/^(residential|living_street)$/.test(w.hw)) continue;
    const b = w.bb; if (P.x < b.x0 - tol || P.x > b.x1 + tol || P.y < b.y0 - tol || P.y > b.y1 + tol) continue;
    if (++n >= 6) break;
  }
  urbanAt = p; urbanVal = n >= 8 ? true : n <= 3 ? false : urbanVal; return urbanVal; // in-between: keep what it was (no 60/90 flicker at a village edge)
}
// Fallback with no network: road type from the map tiles under the car + Georgian legal defaults
const TILE_HW = { motorway: 'motorway', trunk: 'trunk', primary: 'primary', secondary: 'secondary', tertiary: 'tertiary', minor: 'residential', service: 'service' };
let tileLimAt = 0, tileLimVal = null;
function tileLimit(p) {
  if (Date.now() - tileLimAt < 2000) return tileLimVal; tileLimAt = Date.now();
  try {
    const c = map.project([p.lng, p.lat]), box = r => [[c.x - r, c.y - r], [c.x + r, c.y + r]];
    const roads = map.queryRenderedFeatures(box(14)).filter(f => f.sourceLayer === 'transportation' && TILE_HW[f.properties.class]);
    if (!roads.length) return tileLimVal = null;
    const rank = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service'];
    roads.sort((a, b) => rank.indexOf(a.properties.class) - rank.indexOf(b.properties.class));
    const hw = TILE_HW[roads[0].properties.class];
    const urban = inTown(p) || map.queryRenderedFeatures(box(160)).filter(f => f.sourceLayer === 'building').length >= 8;
    return tileLimVal = defaultLimit(hw, urban);
  } catch { return tileLimVal = null; }
}
function limitNear(p, hdg, moving) {
  if (!limWays.size) return null;
  const P = proj(p.lat, p.lng), m = pxToM(p.lat), tol = 22 / m;
  let best = Infinity, bw = null;
  for (const w of limWays.values()) {
    const b = w.bb; if (P.x < b.x0 - tol || P.x > b.x1 + tol || P.y < b.y0 - tol || P.y > b.y1 + tol) continue;
    for (let i = 1; i < w.pts.length; i++) {
      const A = w.pts[i - 1], B = w.pts[i];
      let d = pdist(P, closestOnSeg(P, A, B));
      if (d > tol) continue;
      if (moving) { // prefer the road you are driving along, not a cross street
        const segB = (Math.atan2(B.x - A.x, A.y - B.y) * 180 / Math.PI + 360) % 360;
        const diff = Math.abs(((segB - hdg) % 180 + 270) % 180 - 90);
        if (diff > 40) d += 15 / m;
      }
      if (/_link$/.test(w.hw) || w.hw === 'service') d += 4 / m;
      if (d < best) { best = d; bw = w; }
    }
  }
  if (!bw) return null;
  limWay = bw;
  const fx = limFixOf(bw); if (fx) return fx; // you told us the real limit on this street
  return bw.known ? null : bw.tag; // only a limit written in the map data (or one you set yourself): no guessing — better nothing than a wrong number
}
// Wrong limit on a street? Tap the sign, pick the real one: remembered for the whole street (same name), or this piece of road
let limWay = null; const LIMFIX = store.get('limFix', {});
const limKey = w => w.name ? 'n:' + w.name + ':' + (w.hw || '').replace(/_link$/, '') : 'w:' + w.id;
const limFixOf = w => LIMFIX[limKey(w)] || LIMFIX['w:' + w.id] || null;
function pickLimit() {
  if (!limWay) { toast('ქუჩა ჯერ ვერ ვიცანი, ცოტა გაიარე და ისევ სცადე', 3000); return; }
  const old = document.getElementById('limPick'); if (old) { old.remove(); return; }
  const el = document.createElement('div'); el.id = 'limPick'; el.className = 'card';
  el.innerHTML = `<div class="lp-t">რამდენია დაშვებული აქ${limWay.name ? ': ' + esc(limWay.name) : ''}?</div><div class="lp-b">${[20, 30, 40, 50, 60, 70, 80, 90, 110].map(v => `<button class="btn" data-v="${v}">${v}</button>`).join('')}</div>${limFixOf(limWay) ? '<button class="btn lp-r" data-v="0">↺ ავტომატური</button>' : ''}`;
  el.onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    const v = +b.dataset.v, k = limKey(limWay);
    delete LIMFIX['w:' + limWay.id]; if (v) LIMFIX[k] = v; else delete LIMFIX[k];
    store.set('limFix', LIMFIX); el.remove();
    roadLimit = v || null; if (me) roadLimit = limitNear(me, heading, false) || roadLimit; showLimit();
    toast(v ? `დავიმახსოვრე: ${limWay.name || 'ამ გზაზე'} ${v} კმ/სთ` : 'ავტომატურ ლიმიტზე დავაბრუნე', 3000);
  };
  document.body.appendChild(el); setTimeout(() => el.isConnected && el.remove(), 15000);
}
$('lim').onclick = pickLimit;
function showLimit() { const v = camLimit || roadLimit; $('lim').hidden = !v; $('lim').textContent = v || ''; }
const SNAP_M = 30;
const pxToM = lat => 40075016 * Math.cos(lat * Math.PI / 180) / WS;
function routePts() {
  if (projCache.r !== route) {
    const pts = route.geometry.coordinates.map(([x, y]) => proj(y, x)), cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + pdist(pts[i - 1], pts[i]));
    projCache = { r: route, pts, cum };
  }
  return projCache.pts;
}
// where each manoeuvre sits along the route line (px from the start), worked out once per route
function stepAlongs() {
  if (route.stepAl) return route.stepAl;
  const pts = routePts(), cum = projCache.cum, out = []; let from = 1;
  for (const st of route.legs[0].steps) {
    const P = proj(st.maneuver.location[1], st.maneuver.location[0]); let best = Infinity, at = cum[from - 1] || 0, bi = from;
    for (let i = from; i < pts.length; i++) { const c = closestOnSeg(P, pts[i - 1], pts[i]), d = pdist(P, c); if (d < best) { best = d; at = cum[i - 1] + pdist(pts[i - 1], c); bi = i; } if (best < 1 && i > bi + 5) break; }
    out.push(at); from = bi;
  }
  return route.stepAl = out;
}
function snapToRoute(p) {
  const pts = routePts(), P = proj(p.lat, p.lng);
  let best = Infinity, bp = pts[0], bi = 1;
  const lo = Math.max(1, lastSeg - 3), hi = Math.min(pts.length, lastSeg + 80); // look near where we were, not across the whole route
  const scan = (a, b) => { for (let i = a; i < b; i++) { const c = closestOnSeg(P, pts[i - 1], pts[i]), d = pdist(P, c); if (d < best) { best = d; bp = c; bi = i; } } };
  scan(lo, hi);
  if (best * pxToM(p.lat) > 60) scan(1, pts.length); // far from where we were: search the whole route
  const ll = unproj(bp), a = unproj(pts[bi - 1]), b = unproj(pts[Math.min(bi, pts.length - 1)]);
  const cum = projCache.cum, tot = cum[cum.length - 1] || 1, m = pxToM(p.lat);
  // which way(s) the line goes here: this piece, and the next piece if its start (a corner) is within 25 m.
  // Already PAST the corner (the nearest point is the corner itself): only the next piece counts — going straight on past a turn is not "on the route".
  const nxt = bi < pts.length - 1 ? bearing(b, unproj(pts[bi + 1])) : null, toEnd = pdist(bp, pts[Math.min(bi, pts.length - 1)]) * m;
  const past = nxt != null && toEnd < 0.5 && best * m > 3;
  const ways = past ? [nxt] : nxt != null && toEnd < 25 ? [bearing(a, b), nxt] : [bearing(a, b)];
  return { lat: ll.lat, lng: ll.lng, d: best * m, bearing: past ? nxt : bearing(a, b), ways, seg: bi - 1, frac: (cum[bi - 1] + pdist(pts[bi - 1], bp)) / tot };
}
// Off the blue line: keep the arrow on the real street you are driving (OSM roads around you), not on the old route
// The map's own road lines (already on screen, no download): used when the road list from OSM is not loaded yet
let tileRoads = null, tileRoadsAt = 0;
function tileWays() {
  if (tileRoads && Date.now() - tileRoadsAt < 4000) return tileRoads;
  tileRoadsAt = Date.now(); tileRoads = [];
  try {
    for (const f of map.querySourceFeatures('openmaptiles', { sourceLayer: 'transportation' })) {
      const c = f.properties.class || ''; if (/path|rail|ferry|aeroway|transit|pier|track|bridge_rail/.test(c)) continue;
      const lines = f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.type === 'MultiLineString' ? f.geometry.coordinates : [];
      for (const ln of lines) {
        if (ln.length < 2) continue; const pts = ln.map(([x, y]) => proj(y, x));
        let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity; for (const q of pts) { x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y); }
        tileRoads.push({ hw: c === 'service' ? 'service' : c, pts, bb: { x0, x1, y0, y1 } });
      }
    }
  } catch {}
  return tileRoads;
}
function snapToRoads(p, course) { // the exact OSM roads first; the map's drawn roads only as a tighter fallback
  return snapToWays(limWays.values(), p, course, 32) || snapToWays(tileWays(), p, course, 30);
}
function snapToWays(ways, p, course, tolM = 25) {
  const P = proj(p.lat, p.lng), m = pxToM(p.lat), tol = tolM / m;
  let best = Infinity, bp = null, bb = 0;
  for (const w of ways) {
    const b = w.bb; if (P.x < b.x0 - tol || P.x > b.x1 + tol || P.y < b.y0 - tol || P.y > b.y1 + tol) continue;
    for (let i = 1; i < w.pts.length; i++) {
      const A = w.pts[i - 1], B = w.pts[i], c = closestOnSeg(P, A, B); let d = pdist(P, c);
      if (d > tol) continue;
      let sb = (Math.atan2(B.x - A.x, A.y - B.y) * 180 / Math.PI + 360) % 360;
      if (course != null) { const diff = Math.abs(((sb - course) % 360 + 540) % 360 - 180); if (diff > 90) sb = (sb + 180) % 360; if (Math.min(diff, 180 - diff) > 35) d += 25 / m; }
      if (w.hw === 'service') d += 5 / m;
      if (d < best) { best = d; bp = c; bb = sb; }
    }
  }
  if (!bp) return null;
  const ll = unproj(bp); return { lat: ll.lat, lng: ll.lng, bearing: bb };
}
function distToRoute(p) {
  const pts = routePts(), P = proj(p.lat, p.lng);
  let best = Infinity;
  for (let i = 1; i < pts.length; i++) { const d = pdist(P, closestOnSeg(P, pts[i - 1], pts[i])); if (d < best) best = d; }
  return best * pxToM(p.lat);
}
let routeDim = false;
function dimRoute(on) { // old blue line fades while you drive off it
  if (on === routeDim) return; routeDim = on;
  try { Object.entries({ 'route-line': 1, 'route-casing': 1, 'route-ghost': 0.28 }).forEach(([id, o]) => map.getLayer(id) && map.setPaintProperty(id, 'line-opacity', on ? o * 0.3 : o)); } catch {}
}
// Chargers right on your route (≤ 70 m from the line: many stand in a car park beside the road), shown from 800 m before you reach them
function chargersOnRoute() {
  if (!chargers || !route) return [];
  if (route.chgOn && route.chgOn.src === chargers) return route.chgOn.list;
  const pts = routePts(), cum = projCache.cum, list = [];
  for (const c of chargers) {
    const P = proj(c.lat, c.lng), m = pxToM(c.lat); let best = Infinity, at = 0, cr = 0;
    for (let i = 1; i < pts.length; i++) { const q = closestOnSeg(P, pts[i - 1], pts[i]), d = pdist(P, q); if (d < best) { best = d; at = cum[i - 1] + pdist(pts[i - 1], q); cr = (pts[i].x - pts[i - 1].x) * (P.y - q.y) - (pts[i].y - pts[i - 1].y) * (P.x - q.x); } }
    if (best * m <= 70) list.push({ c, along: at * m, off: best * m, side: best * m < 4 ? 0 : cr > 0 ? 1 : -1 }); // up to 70 m to the side of your road // screen y points down: cross > 0 = right of the driving direction
  }
  list.sort((a, b) => a.along - b.along);
  route.chgOn = { src: chargers, list }; return list;
}
const CHG_AHEAD_M = 600;
function chgStrip(el, c, d, side, off) {
  if (!c) { el.hidden = true; return; }
  d = Math.round(d / 10) * 10;
  const inside = off > 40 ? ` ${Math.round(off / 10) * 10} მ შიგნით` : ''; // in a side street: how far in from your road
  const sd = side < 0 ? `<span class="cs">◀ მარცხნივ${inside}</span>` : side > 0 ? `<span class="cs">მარჯვნივ${inside} ▶</span>` : '';
  el.innerHTML = `${side < 0 ? sd : ''}<span class="ci">⚡</span><span class="ct"><b>${d} მ</b> · ${esc(c.name || 'დამტენი')}${c.plugs ? ' · ' + esc(c.plugs) : ''}</span>${side > 0 ? sd : ''}`;
  if (el.hidden || el.dataset.c !== c.name + c.lat) { el.dataset.c = c.name + c.lat; el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); } // lights up once when a new charger comes into range
  el.hidden = false;
}
// Driving without a route (or off it): chargers straight ahead by your heading, ≤ 70 m to the side of your line
function chargerAheadFree() {
  if (!me || (me.speed || 0) < 3) return null;
  let best = null;
  for (const c of chargers) {
    const d = dist(me, c); if (d > CHG_AHEAD_M + 50) continue;
    const a = ((brg(me, c) - heading) % 360 + 540) % 360 - 180, r = a * Math.PI / 180, along = d * Math.cos(r), lat = d * Math.sin(r);
    if (along < 15 || along > CHG_AHEAD_M || Math.abs(lat) > 70 || Math.abs(a) > 50) continue;
    if (!best || along < best.along) best = { c, along, off: Math.abs(lat), side: Math.abs(lat) < 4 ? 0 : lat > 0 ? 1 : -1 };
  }
  return best;
}
function showChargerAhead() {
  const el = $('chgAhead'), fr = $('chgFree');
  if (!me) { el.hidden = fr.hidden = true; return; }
  if (!chargers) { loadChargers().catch(() => {}); el.hidden = fr.hidden = true; return; }
  if (navigating && route && !offLine) {
    fr.hidden = true;
    const tot = (routePts(), projCache.cum[projCache.cum.length - 1] || 1), mine = doneFrac * tot * pxToM(me.lat);
    const nx = chargersOnRoute().find(x => x.along - mine > 15 && x.along - mine <= CHG_AHEAD_M);
    chgStrip(el, nx && nx.c, nx && nx.along - mine, nx && nx.side, nx && nx.off); return;
  }
  const nx = chargerAheadFree();
  if (navigating) { fr.hidden = true; chgStrip(el, nx && nx.c, nx && nx.along, nx && nx.side, nx && nx.off); } // off the route: same strip, by heading
  else { el.hidden = true; chgStrip(fr, nx && nx.c, nx && nx.along, nx && nx.side, nx && nx.off); }
}
// Your own pace: over the last 5 min, how long you really took vs. what the route planned for the same metres.
// Crawling in a jam → ratio 2–3 → the arrival time stretches; normal driving → ≈1. Smoothed, so a red light doesn't make it jump.
let paceS = [], paceLast = null, paceK = 1;
function paceReset() { paceS = []; paceLast = null; paceK = 1; standT = 0; }
let standT = 0; // seconds standing still in a row
function pace(rate) {
  const now = Date.now();
  if (paceLast && now - paceLast.t > 400) {
    const d = dist(paceLast, me), dt = (now - paceLast.t) / 1000;
    if (dt <= 120 && d < 1500) {
      const still = d < 4 && (me.speed || 0) < 1;
      if (still) standT += dt; else standT = 0;
      paceS.push({ t: now, dt, plan: d * rate, still });
      // stopped over a minute (shop, petrol, waiting for someone): that is not traffic, it never adds to the time left.
      // Short stops (lights, a jam that moves) still count.
      if (standT > 60) { while (paceS.length && paceS[paceS.length - 1].still) paceS.pop(); }
    }
    paceLast = { lat: me.lat, lng: me.lng, t: now };
  } else if (!paceLast) paceLast = { lat: me.lat, lng: me.lng, t: now };
  if (standT > 0) return paceK; // standing: keep the time as it is (a short stop is counted once you move on; a long one never)
  let T = 0; for (let i = paceS.length - 1; i >= 0; i--) { T += paceS[i].dt; if (T > 180) { paceS.splice(0, i); break; } } // last 3 minutes of driving
  let P = 0; T = 0; for (const x of paceS) { T += x.dt; P += x.plan; }
  const want = T < 60 || P < 3 ? 1 : Math.min(3, Math.max(0.6, T / P)); // first minute: trust the plan
  paceK += (want - paceK) * 0.25; return paceK;
}
function updateNav() {
  if (!route || !me) return;
  showChargerAhead();
  if (Date.now() - lastLayerRedraw > 60000) { lastLayerRedraw = Date.now(); drawChargers(); drawCams(); }
  const off = me.off ?? distToRoute(me);
  // off the line counts every time the arrow has let go of the route: before, "let go" (> 12 m) and "reroute" (> 20 m) disagreed,
  // so at 13–20 m from the line (a wide avenue) the app waited forever on "calculating…" and never asked for a new route
  offCount = (off > OFF_ROUTE_M || offLine || (off > 16 && me.agree === false && (me.speed || 0) > 3)) && me.acc < 60 ? offCount + 1 : 0;
  if (offLine && offSince && Date.now() - offSince > 6000 && !routing) offCount = Math.max(offCount, 2); // never stay "off" without a new route // driving across/away from the line counts too // 2 fixes in a row off the line (~2 s) = you turned off
  const quick = offLine && off > 22 && (me.speed || 0) > 3 && me.agree === false; // clearly driving another road: don't wait for a 2nd fix
  rerouteTimes = rerouteTimes.filter(t => Date.now() - t < 15000);
  const gap = rerouteTimes.length >= 2 ? 8000 : 4000;
  if ((offCount >= 2 || (quick && offCount >= 1)) && !(routing && routingRe) && Date.now() - lastReroute > gap && Date.now() - rerouteAt > 3000) {
    lastReroute = Date.now(); rerouteTimes.push(lastReroute); offCount = 0; calcRoute(false, true); return;
  }
  dimRoute(offLine);
  if (dest && dest.via && dest.via.length && dist(me, dest.via[0]) < 60) { dest.via.shift(); drawVias(); } // passed your point
  if (offLine) { // off the old route: no stale instructions, just follow the road until the new route is ready
    $('manIcon').innerHTML = MAN_ICON.straight; $('manDist').textContent = ''; $('manRoad').textContent = Date.now() - unmappedAt < 20000 ? 'ეს გზა რუკაზე ჯერ არ არის · გამოგყვები' : 'ახალ გზას ვითვლი…'; $('then').hidden = true;
    return;
  }
  const steps = route.legs[0].steps;
  if (stepIdx === 0) stepIdx = 1; // step 0 is "depart"; show the first real manoeuvre
  // move on to the next instruction once you are past the turn ALONG THE ROUTE (on wide avenues and squares you may never come within 25 m of the turn's point)
  const sa = stepAlongs(), m0 = pxToM(me.lat), mine = doneFrac * (projCache.cum[projCache.cum.length - 1] || 1) * m0;
  while (stepIdx < steps.length - 1) {
    const [x, y] = steps[stepIdx].maneuver.location;
    if (dist(me, { lat: y, lng: x }) < 25 || sa[stepIdx] * m0 < mine - 5) { stepIdx++; } else break;
  }
  const next = steps[Math.min(stepIdx, steps.length - 1)];
  const [x, y] = next.maneuver.location;
  const d = Math.max(0, Math.min(dist(me, { lat: y, lng: x }) * 1.6, sa[Math.min(stepIdx, steps.length - 1)] * m0 - mine)) || dist(me, { lat: y, lng: x }); // metres along the road to the turn
  $('manIcon').innerHTML = iconFor(next);
  $('manDist').textContent = fmtDist(d);
  $('manRoad').textContent = stepLabel(next);
  const after = steps[stepIdx + 1];
  $('then').hidden = !after;
  if (after) $('then').innerHTML = `შემდეგ ${iconFor(after)} ${esc(fmtDist(next.distance))}`;
  const cur = steps[Math.max(0, stepIdx - 1)];
  $('street').hidden = !cur.name; $('street').textContent = cur.name || '';
  voice.maybeSay(Math.min(stepIdx, steps.length - 1), d, steps);
  drawLanes(next, d);
  // time left = the road you are on now (its own speed) + every step from the next manoeuvre on.
  // (Before, the metres to the next turn were timed at the speed of the road AFTER it: 50 km of highway at the pace of a 200 m village street = hours.)
  const rate = cur.distance > 1 ? cur.duration / cur.distance : next.distance > 1 ? next.duration / next.distance : 0.06;
  let rem = d, dur = d * rate;
  for (let i = Math.min(stepIdx, steps.length - 1); i < steps.length; i++) { rem += steps[i].distance; dur += steps[i].duration; }
  { // your real pace: slower than planned only counts for the next 3 km (a jam ends), faster than planned (open highway) counts for the whole way
    dur *= pace(rate); // the whole distance left at the pace you are really driving (110 → shorter, slower → longer)
  }
  $('eArr').textContent = fmtClock(dur);
  $('eMin').textContent = fmtTime(dur);
  $('eKm').textContent = fmtDist(rem);
  batLive(energyKWh(steps, Math.max(0, Math.min(stepIdx, steps.length - 1) - 1), Math.min(1, d / Math.max(cur.distance, 1)))); // the road you're on (part left) + all after the next turn
  if ((next.maneuver.type === 'arrive' && d < 30) || (dest && dist(me, dest) < 45 && (me.speed || 0) < 6)) { say(['arrive'], 2); toast('მიხვედით!', 5000); clearAll(); } // next to the pin = arrived, whatever side the route ends
}

/* ---------- Audio: beeps now; user-recorded Georgian clips go here later ---------- */
let actx = null, muted = store.get('muted', false);
$('mute').classList.toggle('off', muted);
function setMuted(v) { muted = v; store.set('muted', muted); $('mute').classList.toggle('off', muted); $('soundTg').classList.toggle('on', !muted); }
setMuted(muted);
$('mute').onclick = () => setMuted(!muted);
$('soundTg').onclick = () => setMuted(!muted);
let master = null, vol = store.get('vol', 150); // % ; above 100 = boost
function unlockAudio() {
  if (!actx) try { actx = new (window.AudioContext || window.webkitAudioContext)(); master = actx.createGain(); master.gain.value = vol / 100; master.connect(actx.destination); } catch {}
  if (actx && actx.state === 'suspended') actx.resume();
}
function setVol(v) { vol = v; store.set('vol', v); if (master) master.gain.value = v / 100; $('volV').textContent = v + '%'; $('volR').value = v; }
$('volR').oninput = () => { setVol(+$('volR').value); unlockAudio(); beep(1, 880); };
setVol(vol);
document.addEventListener('pointerdown', unlockAudio, { once: true });
function beep(times = 2, freq = 1200) {
  if (!actx || muted) return;
  for (let i = 0; i < times; i++) {
    const o = actx.createOscillator(), g = actx.createGain();
    o.frequency.value = freq; o.connect(g); g.connect(master || actx.destination);
    const t = actx.currentTime + i * 0.3;
    g.gain.setValueAtTime(0.4, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
    o.start(t); o.stop(t + 0.25);
  }
}
/* ---------- Georgian voice: recorded clips (voice/ka/<id>.mp3) → Georgian TTS if the browser has it → beeps ---------- */
const PHRASES = { // clip number: text (the list the user records, one file per number: voice/ka/01.mp3 …)
  '01': 'ორას მეტრში', '02': 'ხუთას მეტრში', '03': 'ერთ კილომეტრში', '04': 'ახლავე',
  '05': 'მოუხვიე მარჯვნივ', '06': 'მოუხვიე მარცხნივ', '07': 'ოდნავ მარჯვნივ', '08': 'ოდნავ მარცხნივ',
  '09': 'მკვეთრად მარჯვნივ', '10': 'მკვეთრად მარცხნივ', '11': 'გააგრძელე პირდაპირ', '12': 'მობრუნდი',
  '13': 'დადექი მარჯვენა ზოლში', '14': 'დადექი მარცხენა ზოლში', '15': 'დადექი შუა ზოლში',
  '16': 'წრეზე გამოდი პირველ გასასვლელზე', '17': 'წრეზე გამოდი მეორე გასასვლელზე', '18': 'წრეზე გამოდი მესამე გასასვლელზე',
  '19': 'გადადი ავტობანზე', '20': 'გადი ავტობანიდან', '21': 'მარშრუტი თავიდან იგება', '22': 'ყურადღება, კამერა',
  '23': 'შეამცირე სიჩქარე', '24': 'დანიშნულების ადგილას მიხვედი', '25': 'მარშრუტი დაიწყო'
};
const V = { d200: '01', d500: '02', d1000: '03', now: '04', turn_right: '05', turn_left: '06', slight_right: '07', slight_left: '08',
  sharp_right: '09', sharp_left: '10', straight: '11', uturn: '12', lane_right: '13', lane_left: '14', lane_middle: '15',
  exit_1: '16', exit_2: '17', exit_3: '18', on_ramp: '19', off_ramp: '20', reroute: '21', camera: '22', speeding: '23', arrive: '24', start: '25' };
let voiceG = 'm', VOICE_DIR = 'voice/ka/' + voiceG + '/';
let clips = null; // ids that have a recording (voice/ka/<m|f>/index.json)
let audioCache = {};
function loadVoice() {
  VOICE_DIR = 'voice/ka/' + voiceG + '/'; audioCache = {}; clips = null;
  fetch(VOICE_DIR + 'index.json').then(r => r.ok ? r.json() : null).then(j => { if (j) clips = new Set(j); }).catch(() => {});
}
loadVoice();
$('voiceTest').onclick = () => { unlockAudio(); say(['d500', 'turn_right']); };
function kaVoice() { try { return speechSynthesis.getVoices().find(v => /^ka/i.test(v.lang)); } catch { return null; } }
let sayQ = [], sayBusy = false;
function playSeq(ids) {
  sayQ = ids.slice(); if (sayBusy) return;
  const next = () => {
    const id = sayQ.shift(); if (!id) { sayBusy = false; return; }
    sayBusy = true;
    let a = audioCache[id];
    if (!a) { // route the clip through the volume control (can go louder than 100%)
      a = audioCache[id] = new Audio(VOICE_DIR + id + '.mp3');
      if (actx && master) try { actx.createMediaElementSource(a).connect(master); } catch {}
    }
    a.currentTime = 0; a.onended = next; a.onerror = next;
    a.play().catch(next);
  };
  next();
}
function say(names, beeps = 1) {
  const ids = names.map(n => V[n] || n).filter(Boolean);
  if (muted || !ids.length) return;
  if (clips && ids.every(i => clips.has(i))) return playSeq(ids);
  const v = kaVoice();
  if (v) { try { const u = new SpeechSynthesisUtterance(ids.map(i => PHRASES[i]).join(', ')); u.voice = v; u.lang = v.lang; u.volume = Math.min(1, vol / 100); speechSynthesis.cancel(); speechSynthesis.speak(u); return; } catch {} }
  beep(beeps, 880);
}
function actionIds(st) {
  const t = st.maneuver.type, m = (st.maneuver.modifier || 'straight').replace(' ', '_');
  if (t === 'arrive') return ['arrive'];
  if (/roundabout|rotary/.test(t)) return ['exit_' + Math.min(3, Math.max(1, st.maneuver.exit || 1))];
  if (t === 'on ramp') return ['on_ramp'];
  if (t === 'off ramp') return ['off_ramp'];
  if (t === 'fork') return [/left/.test(m) ? 'slight_left' : 'slight_right'];
  if (m === 'uturn') return ['uturn'];
  if (m === 'straight') return ['straight'];
  return [/^(slight|sharp)/.test(m) ? m : 'turn_' + m];
}
function laneId(st) { // which lane to take, from OSM turn:lanes (via OSRM)
  const ln = st.intersections?.[0]?.lanes; if (!ln || ln.length < 2) return null;
  const ok = ln.map(l => l.valid); if (ok.every(Boolean) || !ok.some(Boolean)) return null;
  const first = ok.indexOf(true), last = ok.lastIndexOf(true);
  if (last === ln.length - 1 && first > 0) return 'lane_right';
  if (first === 0 && last < ln.length - 1) return 'lane_left';
  if (first > 0 && last < ln.length - 1) return 'lane_middle';
  return null;
}
const distId = d => d >= 750 ? 'd1000' : d >= 350 ? 'd500' : 'd200';
const voice = {
  played: new Set(),
  maybeSay(idx, d, steps) {
    const st = steps[idx], kmh = (me && me.speed || 0) * 3.6;
    const far = kmh > 80 ? 1000 : kmh > 50 ? 500 : 230, near = Math.max(60, Math.min(160, kmh * 2.2));
    const lane = laneId(st), after = steps[idx + 1];
    if (st.maneuver.type === 'arrive') {
      if (d < 80 && !this.played.has(idx + ':n')) { this.played.add(idx + ':n'); say(actionIds(st), 2); }
      return;
    }
    if (d < far && d > near * 1.8 && !this.played.has(idx + ':f')) {
      this.played.add(idx + ':f'); say([distId(d), ...actionIds(st), ...(lane ? [lane] : [])], 1);
    }
    if (d < near && !this.played.has(idx + ':n')) {
      this.played.add(idx + ':n'); this.played.add(idx + ':f');
      say(['now', ...actionIds(st)], 2);
    }
  }
};
// Lane arrows under the manoeuvre banner
const LANE_SVG = m => { const r = { left: -90, 'sharp left': -135, 'slight left': -45, straight: 0, none: 0, 'slight right': 45, right: 90, 'sharp right': 135, uturn: 180 }[m] ?? 0;
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><g transform="rotate(${r} 12 14)"><path d="M12 21V6"/><path d="M7 11l5-5 5 5"/></g></svg>`; };
function laneArrow(l, st) { // the arrow to draw: for the lane(s) you should use, the direction you'll actually take
  const ind = l.indications || ['straight'], mod = st.maneuver.modifier || 'straight';
  if (l.valid) return l.valid_indication || (ind.includes(mod) ? mod : ind.find(x => x !== 'none') || 'straight');
  return ind[0];
}
function drawLanes(st, d) {
  const ln = st && st.intersections?.[0]?.lanes;
  const show = ln && ln.length >= 2 && d < 800 && ln.some(l => l.valid) && !ln.every(l => l.valid);
  $('lanes').hidden = !show; if (!show) return;
  $('lanes').innerHTML = ln.map(l => `<i class="${l.valid ? 'ok' : ''}">${LANE_SVG(laneArrow(l, st))}</i>`).join('');
}

/* ---------- Overpass (cached 24h) ---------- */
async function overpass(key, q) {
  const c = store.get(key);
  if (c && Date.now() - c.t < 864e5) return c.d;
  const body = `[out:json][timeout:60];(${q});out center tags;`;
  let raw; try { raw = await overpassPost(body); } catch (e) { if (c && c.d) return c.d; throw e; } // servers busy: yesterday's list is still good
  if (c && c.d && raw.elements.length < c.d.length * 0.5) return c.d; // far fewer than yesterday: a half-broken answer, keep the good list
  if (key === 'osm_chargers2' && raw.elements.length < 5) { if (c && c.d) return c.d; throw new Error('Overpass too few'); }
  const d0 = raw.elements.filter(e => e.lat != null || e.center).map(e => ({ id: e.type + e.id, lat: e.lat ?? e.center.lat, lng: e.lon ?? e.center.lon, tags: e.tags || {} }));
  const KEEP = /^(name|operator|brand|socket:[^:]+|maxspeed|highway|speed_camera|enforcement)$/; // keep the cache small: only the tags we use
  const d = d0.map(e => ({ ...e, tags: Object.fromEntries(Object.entries(e.tags).filter(([t]) => KEEP.test(t))) }));
  store.set(key, { t: Date.now(), d });
  return d;
}
const bb = GE_BBOX.join(',');
['osm_chargers', 'ocm_chargers'].forEach(k => localStorage.removeItem(k)); // old caches may hold a half-broken list: start clean

/* ---------- Chargers: locations from OSM + Open Charge Map ---------- */
let chargers = null, chargersOn = store.get('chargersOn', true);
// Chargers you add yourself (one you saw that the map doesn't have): kept on this device, shown in green with a ★, used by the 500 m alert too
let userChgs = store.get('userChgs', []);
const userChgPts = () => userChgs.map(c => ({ lat: c.lat, lng: c.lng, name: c.name || 'ჩემი დამტენი', op: '', plugs: c.kw ? c.kw + ' kW' : '', src: 'user', id: c.id }));
function chgChanged() { // new array = route's charger list is rebuilt; redraw the map
  if (chargers) chargers = [...chargers.filter(p => p.src !== 'user'), ...userChgPts()];
  store.set('userChgs', userChgs); drawChargers();
}
function addUserChg(p, name) {
  if (!p) return;
  const near = userChgs.find(c => dist(p, c) < 30);
  if (near) { toast('აქ უკვე დამატებული გაქვს დამტენი'); return; }
  const c = { id: 'c' + Date.now(), lat: +p.lat.toFixed(6), lng: +p.lng.toFixed(6), name: (name || '').trim() || 'ჩემი დამტენი' };
  userChgs.push(c);
  if (!chargersOn) { chargersOn = true; store.set('chargersOn', true); }
  chgChanged();
  toastAction('⚡ დამტენი დაემატა და დავიმახსოვრე', 'გაუქმება', () => removeUserChg(c.id));
}
// Move your own charger: a big draggable pin appears on it; drag it to the right spot (e.g. the other side of the road), it is saved when you let go
let chgMover = null;
function moveUserCam(id) { // same for your own cameras
  const c = userCams.find(x => x.id === id); if (!c) return;
  closePop(); if (chgMover) chgMover.remove();
  const el = document.createElement('div'); el.className = 'chgmove cammove'; el.innerHTML = '📷';
  chgMover = new maplibregl.Marker({ element: el, draggable: true }).setLngLat([c.lng, c.lat]).addTo(map);
  setFollow(false);
  toast('გადაათრიე კამერა სწორ ადგილას და თითი აუშვი', 5000);
  chgMover.on('dragend', () => {
    const ll = chgMover.getLngLat(); c.lat = +ll.lat.toFixed(6); c.lng = +ll.lng.toFixed(6);
    chgMover.remove(); chgMover = null; store.set('userCams', userCams); drawCams(); checkCameras(); toast('📷 კამერა გადავიტანე და დავიმახსოვრე', 3000);
  });
}
function moveUserChg(id) {
  const c = userChgs.find(x => x.id === id); if (!c) return;
  closePop(); if (chgMover) chgMover.remove();
  const el = document.createElement('div'); el.className = 'chgmove'; el.innerHTML = '⚡';
  chgMover = new maplibregl.Marker({ element: el, draggable: true }).setLngLat([c.lng, c.lat]).addTo(map);
  setFollow(false);
  toast('გადაათრიე დამტენი სწორ ადგილას და თითი აუშვი', 5000);
  chgMover.on('dragend', () => {
    const ll = chgMover.getLngLat(); c.lat = +ll.lat.toFixed(6); c.lng = +ll.lng.toFixed(6);
    chgMover.remove(); chgMover = null; chgChanged(); toast('⚡ დამტენი გადავიტანე და დავიმახსოვრე', 3000);
  });
}
function removeUserChg(id) { userChgs = userChgs.filter(c => c.id !== id); chgChanged(); toast('დამტენი წაიშალა'); }
let chgRetry = 0, chgLoading = null;
// One download at a time: the map, the list and the 500 m strip all ask for chargers; before, each GPS fix started its own
// download, the busy servers said "too many requests", and the first (failed, almost empty) answer won.
function loadChargers() {
  if (chargers) return Promise.resolve(chargers);
  return chgLoading || (chgLoading = loadChargers1().finally(() => { chgLoading = null; }));
}
async function loadChargers1() {
  const out = []; let failed = 0;
  try {
    (await overpass('osm_chargers2', `nwr["amenity"="charging_station"](${bb});`)).forEach(p => {
      const t = p.tags;
      const plugs = Object.keys(t).filter(k => /^socket:[^:]+$/.test(k)).map(k => k.slice(7).replace(/_/g, ' ')).join(', ');
      out.push({ lat: p.lat, lng: p.lng, name: t.name || t.operator || t.brand || 'დამტენი', op: t.operator || t.brand || '', plugs, src: 'osm' });
    });
  } catch (e) { failed++; }
  const key = store.get('ocmKey') || 'abe5754e-75ef-449d-bff3-bd36e001ce21'; // owner's free Open Charge Map key
  if (key) try {
    const c = store.get('ocm_chargers2');
    let list = c && Date.now() - c.t < 864e5 ? c.d : null, r = null;
    if (!list) {
      try { r = await fetch(`${OCM}?output=json&countrycode=GE&maxresults=5000&compact=true&verbose=false&key=${encodeURIComponent(key)}`); } catch {}
      if (!r || !r.ok) { if (c && c.d) list = c.d; else throw new Error('OCM ' + (r && r.status)); } // offline / busy: use the last list
    }
    if (!list) {
      const js = await r.json();
      if (!Array.isArray(js) || js.length < 5 || (c && c.d && js.length < c.d.length * 0.5)) { if (c && c.d) list = c.d; else throw new Error('OCM bad'); } // broken / far fewer than last time: keep the good list
      else {
        list = js.filter(p => p.AddressInfo).map(p => ({ lat: p.AddressInfo.Latitude, lng: p.AddressInfo.Longitude, name: p.AddressInfo.Title, op: '', plugs: (p.Connections || []).map(c => c.PowerKW ? c.PowerKW + ' kW' : '').filter(Boolean).join(', '), src: 'ocm' }));
        store.set('ocm_chargers2', { t: Date.now(), d: list });
      }
    }
    list.forEach(p => { if (!out.some(o => dist(o, p) < 60)) out.push(p); }); // skip duplicates of OSM points
  } catch (e) { failed++; }
  if (failed) { // a free server was busy: quietly try again (1, 2 … 5 min apart), the map keeps what it has meanwhile
    chgRetry++; setTimeout(() => { chargers = null; drawChargers(); }, 60000 * Math.min(5, chgRetry));
    if (!out.length) toast('დამტენების სერვერი ახლა დაკავებულია, წუთში თავიდან ვცდი', 4000);
  } else chgRetry = 0;
  return chargers = [...out, ...userChgPts()];
}
const ptF = (p, props) => ({ type: 'Feature', properties: props, geometry: { type: 'Point', coordinates: [p.lng, p.lat] } });
async function drawChargers() {
  $('toggleChargers').classList.toggle('on', chargersOn);
  if (!chargersOn) { setSrc('chg', FC()); return; }
  const pts = await loadChargers();
  if (!chargersOn) return;
  const near = q => !navigating || !me || dist(me, q) < 6000;
  setSrc('chg', FC(pts.map((p, i) => near(p) ? ptF(p, { i, col: p.src === 'ocm' ? '#0f7a8a' : p.src === 'user' ? '#e6a700' : '#1f9d55' }) : null).filter(Boolean)));
}
function chargerPopup(p) {
  if (!p) return;
  const el = document.createElement('div');
  el.innerHTML = `<b>${esc(p.name)}</b>${p.op && p.op !== p.name ? '<br>' + esc(p.op) : ''}${p.plugs ? '<br>🔌 ' + esc(p.plugs) : ''}<br><small style="color:#9aa3ae">${p.src === 'ocm' ? 'Open Charge Map (CC BY 4.0)' : p.src === 'user' ? 'ჩემი დამატებული' : 'OpenStreetMap'}</small><button class="btn on">წასვლა</button>${p.src === 'user' ? '<button class="btn" style="margin-top:8px">📍 გადატანა</button><button class="btn end" style="margin-top:8px">წაშლა</button>' : ''}`;
  const bs = el.querySelectorAll('button');
  bs[0].onclick = () => { closePop(); setDestination(p.lat, p.lng, p.name || 'დამტენი', 'დამტენი', true); };
  if (bs[1]) bs[1].onclick = () => moveUserChg(p.id);
  if (bs[2]) bs[2].onclick = () => { closePop(); removeUserChg(p.id); };
  openPop([p.lng, p.lat], el);
}
/* Nearby chargers list: closest first, tap to go */
let chgR = store.get('chgR', 10);
async function openChgList() {
  closeSettings(); $('chgPanel').hidden = $('setBg').hidden = false;
  document.querySelectorAll('#chgR button').forEach(b => b.classList.toggle('on', +b.dataset.r === chgR));
  const ul = $('chgUl'); ul.innerHTML = '<li class="empty">ვეძებ…</li>';
  const pts = await loadChargers(), from = me || map.getCenter();
  const list = pts.map(p => ({ p, d: dist(from, p) })).filter(x => x.d <= chgR * 1000).sort((a, b) => a.d - b.d);
  const total = list.length; list.splice(150);
  if (!me) toast('GPS ჯერ არ არის: მანძილი რუკის ცენტრიდანაა');
  const srcN = s => pts.filter(p => p.src === s).length;
  const srcLine = `<li class="cnt" style="opacity:.7;font-size:14px">წყაროები: OSM ${srcN('osm')} · Open Charge Map ${srcN('ocm')} · ჩემი ${srcN('user')}${chgRetry ? ' · სერვერი დაკავებულია, ვცდი თავიდან' : ''}</li>`;
  ul.innerHTML = srcLine + (list.length ? `<li class="cnt">${chgR} კმ-ში: <b>${total}</b> დამტენი${total > list.length ? ` (ნაჩვენებია უახლოესი ${list.length})` : ''} · უახლოესი ზემოთაა</li>` : `<li class="empty">${chgR} კმ-ში დამტენი ვერ მოიძებნა. აირჩიე მეტი მანძილი.</li>`);
  ul.scrollTop = 0; $('chgPanel').scrollTop = 0;
  for (const { p, d } of list) {
    const tesla = /tesla/i.test(p.name + ' ' + p.op);
    const li = document.createElement('li');
    li.innerHTML = `<span class="ic ${tesla ? 't' : ''}">${BOLT}</span><span class="tx"><b></b><small></small></span><span class="km">${fmtDist(d)}</span>`;
    li.querySelector('b').textContent = p.name;
    li.querySelector('small').textContent = [p.src === 'user' ? '★ ჩემი' : '', p.op && p.op !== p.name ? p.op : '', p.plugs].filter(Boolean).join(' · ') || (p.src === 'ocm' ? 'Open Charge Map' : 'OpenStreetMap');
    li.onclick = () => { closeChgList(); setDestination(p.lat, p.lng, p.name || 'დამტენი', 'დამტენი', true); };
    ul.appendChild(li);
  }
}
function closeChgList() { $('chgPanel').hidden = $('setBg').hidden = true; }
$('chgBtn').onclick = openChgList;
$('closeChg').onclick = closeChgList;
$('addChgHere').onclick = () => { // standing by a charger the map doesn't have: one tap adds it where you are
  const p = me || map.getCenter(); closeChgList(); addUserChg(p, '');
  if (!me) toast('GPS არ არის: დავამატე რუკის ცენტრში');
};
document.querySelectorAll('#chgR button').forEach(b => b.onclick = () => { chgR = +b.dataset.r; store.set('chgR', chgR); openChgList(); });

/* ---------- Battery at arrival: you type the % once, the app subtracts what the drive uses ---------- */
const CARS = { sr: { cap: 55, k: 1.0 }, lr: { cap: 72, k: 1.03 }, pf: { cap: 72, k: 1.08 } }; // usable kWh, consumption factor
let bat = store.get('bat', null), batCar = store.get('batCar', 'sr'), batWarned = false;
// Wh per km, from the owner's car: town in normal traffic ~168 Wh/km (4.9 km, 16 min, 0.8 kWh), stop-and-go a bit more, steady 60–90 km/h less,
// fast highway more (drag). batK is learned by itself: each time you correct the %, the model moves toward what the car really used.
let batK = store.get('batK', 1);
function whPerKm(kmh) {
  const v = kmh || 0;
  const w = v < 15 ? 172 : v < 40 ? 172 - (v - 15) / 25 * 12 : v < 70 ? 160 - (v - 40) / 30 * 18 : v <= 95 ? 142 : 142 + (v - 95) * 2.6; // 4.9 km / 16 min town drive = 167.6 Wh/km on the car
  return w * CARS[batCar].k * batK * climK();
}
// Calibrated in winter (~5° outside, heating 22°, seat + wheel heating). Mild weather needs less, hot summer (A/C) a bit less than winter.
let outT = null;
function climK() { const t = outT; if (t == null) return 1; return t <= 5 ? 1 + (5 - Math.max(t, -10)) * 0.012 : t <= 18 ? 1 - (t - 5) / 13 * 0.12 : t <= 26 ? 0.88 : Math.min(0.96, 0.88 + (t - 26) * 0.01); }

function batNow() {
  if (!bat || Date.now() - bat.t > 12 * 3600e3) return null; // older than 12 h: the car may have been charged
  return bat.pct - bat.used / CARS[batCar].cap * 100;
}
function batTrack(a, b) { // called with each new GPS fix
  if (!bat || !a || !b) return;
  const d = dist(a, b), dt = (b.t - a.t) / 1000;
  if (d > 300 || dt <= 0 || dt > 60) return;
  if ((b.speed || 0) < 1.5 || d < Math.max(3, (b.acc || 0) * 0.5)) return; // parked / standing: GPS wobble is not driving (the car uses almost nothing standing)
  bat.used += d / 1000 * whPerKm(d / dt * 3.6) / 1000;
  store.set('bat', bat);
}
function energyKWh(steps, from = 0, partial = 1) { // kWh for steps[from..], first one only partly left
  let e = 0;
  for (let i = from; i < steps.length; i++) {
    const s = steps[i], f = i === from ? partial : 1;
    if (s.distance > 0) e += s.distance * f / 1000 * whPerKm(s.distance / Math.max(s.duration, 1) * 3.6) / 1000;
  }
  return e;
}
function showBat(el, cell, arr) {
  if (arr == null) { el.textContent = 'მიუთითე'; cell.classList.remove('low', 'mid'); return; }
  const a = Math.round(arr);
  el.textContent = (a < 0 ? 0 : a) + '%';
  cell.classList.toggle('low', a < 10); cell.classList.toggle('mid', a >= 10 && a < 20);
}
function batArrival(kwh) { const n = batNow(); return n == null ? null : n - kwh / CARS[batCar].cap * 100; }
function batPreview() {
  if (!route) return;
  showBat($('rBat'), $('rBatW'), batArrival(energyKWh(route.legs[0].steps)));
}
function batLive(kwh) {
  const a = batArrival(kwh);
  showBat($('batA'), $('bat'), a);
  if (a != null && a < 10 && !batWarned) {
    batWarned = true; beep(2, 660);
    toastAction(`ჩასვლისას ბატარეა დაახლოებით ${Math.max(0, Math.round(a))}% დარჩება`, 'დამტენები', openChgList);
  }
}
let batTmp = 80;
function setBatTmp(v) { batTmp = Math.max(1, Math.min(100, Math.round(v))); $('batV').textContent = batTmp + '%'; $('batR').value = batTmp; }
function openBat() {
  closeSettings(); closeChgList();
  const n = batNow(); setBatTmp(n == null ? (bat ? bat.pct : 80) : n);
  document.querySelectorAll('#batCar button').forEach(b => b.classList.toggle('on', b.dataset.c === batCar));
  $('batPanel').hidden = $('setBg').hidden = false;
}
function closeBat() { $('batPanel').hidden = true; if ($('chgPanel').hidden) $('setBg').hidden = true; }
$('bat').onclick = $('rBatW').onclick = openBat;
$('closeBat').onclick = closeBat;
$('batR').oninput = () => setBatTmp(+$('batR').value);
$('batMinus').onclick = () => setBatTmp(batTmp - 1);
$('batPlus').onclick = () => setBatTmp(batTmp + 1);
document.querySelectorAll('#batCar button').forEach(b => b.onclick = () => {
  batCar = b.dataset.c; store.set('batCar', batCar);
  document.querySelectorAll('#batCar button').forEach(x => x.classList.toggle('on', x === b));
});
$('batOk').onclick = () => {
  if (bat && Date.now() - bat.t < 12 * 3600e3) { // you corrected the %: learn from how far off the drive estimate was
    const pred = bat.used / CARS[batCar].cap * 100, real = bat.pct - batTmp;
    if (pred >= 3 && real >= 0) { batK = Math.max(0.5, Math.min(1.8, batK * (0.6 + 0.4 * Math.max(0.3, real) / pred))); store.set('batK', batK); }
  }
  bat = { pct: batTmp, used: 0, t: Date.now() }; store.set('bat', bat); batWarned = false;
  closeBat(); batPreview(); if (navigating) updateNav();
};

/* ---------- Weather (Open-Meteo, free, no key): small badge, full panel, weather along the route ---------- */
const WX_KA = { 0: 'მოწმენდილი', 1: 'ძირითადად მზიანი', 2: 'ნაწილობრივ ღრუბლიანი', 3: 'ღრუბლიანი', 45: 'ნისლი', 48: 'ნისლი, თრთვილი',
  51: 'მსუბუქი ჟინჟღლი', 53: 'ჟინჟღლი', 55: 'ძლიერი ჟინჟღლი', 56: 'მოყინული ჟინჟღლი', 57: 'მოყინული ჟინჟღლი',
  61: 'მცირე წვიმა', 63: 'წვიმა', 65: 'ძლიერი წვიმა', 66: 'მოყინული წვიმა', 67: 'ძლიერი მოყინული წვიმა',
  71: 'მცირე თოვლი', 73: 'თოვლი', 75: 'ძლიერი თოვლი', 77: 'თოვლის მარცვლები', 80: 'მცირე თავსხმა', 81: 'თავსხმა', 82: 'ძლიერი თავსხმა',
  85: 'თოვლჭყაპი', 86: 'ძლიერი თოვლჭყაპი', 95: 'ჭექა-ქუხილი', 96: 'ჭექა-ქუხილი, სეტყვა', 99: 'ჭექა-ქუხილი, ძლიერი სეტყვა' };
const wxKind = c => c <= 1 ? 'clear' : c === 2 ? 'part' : c === 3 ? 'cloud' : c <= 48 ? 'fog' : [56, 57, 66, 67].includes(c) ? 'frz' : c <= 67 || (c >= 80 && c <= 82) ? 'rain' : c <= 86 ? 'snow' : 'storm';
function wxIcon(c, day = 1) {
  const k = wxKind(c);
  const sun = (x, y, r) => `<g stroke="#ffcf4a" stroke-width="2.6" stroke-linecap="round">${[0, 45, 90, 135, 180, 225, 270, 315].map(a => { const t = a * Math.PI / 180; return `<path d="M${x + Math.cos(t) * (r + 3.5)} ${y + Math.sin(t) * (r + 3.5)}L${x + Math.cos(t) * (r + 7)} ${y + Math.sin(t) * (r + 7)}"/>`; }).join('')}</g><circle cx="${x}" cy="${y}" r="${r}" fill="#ffcf4a"/>`;
  const moon = (x, y, r) => `<path d="M${x + r * .35} ${y - r}A${r} ${r} 0 1 0 ${x + r} ${y + r * .45}A${r * .85} ${r * .85} 0 0 1 ${x + r * .35} ${y - r}z" fill="#dfe5ee"/>`;
  const orb = (x, y, r) => day ? sun(x, y, r) : moon(x, y, r);
  const cloud = (dy, col) => `<path transform="translate(0 ${dy})" d="M13 35h22a7.5 7.5 0 0 0 .6-15A10.5 10.5 0 0 0 15.8 18.3 8.4 8.4 0 0 0 13 35z" fill="${col}"/>`;
  const drops = n => [14, 22, 30, 38].slice(0, n).map((x, i) => `<path d="M${x} ${33 + (i % 2) * 3}l-2.5 6" stroke="#5fb2ff" stroke-width="3" stroke-linecap="round"/>`).join('');
  const flakes = [15, 24, 33].map((x, i) => `<circle cx="${x}" cy="${37 + (i % 2) * 4}" r="2.6" fill="#fff"/>`).join('');
  let g;
  if (k === 'clear') g = c === 0 ? orb(24, 24, 9) : orb(24, 24, 8) + cloud(10, '#ffffffcc').replace('d="M13', 'transform="translate(10 12) scale(.6)" d="M13');
  else if (k === 'part') g = orb(17, 17, 6.5) + cloud(4, '#e8edf3');
  else if (k === 'cloud') g = cloud(-1, '#cfd6df') ;
  else if (k === 'fog') g = cloud(-6, '#b7c0cb') + `<g stroke="#b7c0cb" stroke-width="3" stroke-linecap="round"><path d="M10 35h28M14 41h22"/></g>`;
  else if (k === 'rain') g = cloud(-7, '#c3cbd5') + drops(c === 61 || c === 80 || c < 60 ? 2 : c === 65 || c === 82 ? 4 : 3);
  else if (k === 'frz') g = cloud(-7, '#c3cbd5') + drops(2) + `<circle cx="34" cy="39" r="2.6" fill="#fff"/>`;
  else if (k === 'snow') g = cloud(-7, '#dfe5ee') + flakes;
  else g = cloud(-7, '#8d97a3') + `<path d="M25 28l-6 9h5l-3 8 8-11h-5l3-6z" fill="#ffcf4a"/>` + drops(1);
  return `<svg viewBox="0 0 48 48">${g}</svg>`;
}
const OM = 'https://api.open-meteo.com/v1/forecast';
let wx = null, wxAt = 0, wxP = null, wxRoute = null, wxRouteKey = '', wxRouteT = 0, wxBusy = false;
async function wxLoad(force) {
  const p = me || (map && map.getCenter && map.getCenter());
  if (!p || wxBusy) return;
  if (!force && wx && Date.now() - wxAt < 15 * 60e3 && wxP && dist(p, wxP) < 15000) return;
  wxBusy = true;
  try {
    const u = `${OM}?latitude=${p.lat.toFixed(3)}&longitude=${p.lng.toFixed(3)}&timezone=auto&timeformat=unixtime&forecast_days=7` +
      '&current=temperature_2m,apparent_temperature,weather_code,is_day,wind_speed_10m,wind_gusts_10m,relative_humidity_2m,precipitation' +
      '&hourly=temperature_2m,weather_code,precipitation_probability,is_day' +
      '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,wind_speed_10m_max,sunrise,sunset';
    const r = await fetch(u); if (!r.ok) throw 0;
    wx = await r.json(); wxAt = Date.now(); wxP = { lat: p.lat, lng: p.lng };
    wxBadge(); if (!$('wxPanel').hidden) wxRender();
  } catch {} finally { wxBusy = false; }
}
function wxBadge() {
  if (!wx || !wx.current) return;
  const c = wx.current;
  $('wxI').innerHTML = wxIcon(c.weather_code, c.is_day);
  $('wxT').textContent = Math.round(c.temperature_2m) + '°'; outT = c.temperature_2m;
  $('wxW').hidden = !(wxRoute && wxRoute.warn.length);
  $('wx').hidden = false;
}
const hhmm = t => new Date(t * 1000).toLocaleTimeString('ka-GE', { hour: '2-digit', minute: '2-digit', hour12: false });
const DAYS = ['კვი', 'ორშ', 'სამ', 'ოთხ', 'ხუთ', 'პარ', 'შაბ'];
function wxRender() {
  const b = $('wxBody');
  if (!wx) { b.innerHTML = '<p class="hint">იტვირთება…</p>'; return; }
  const c = wx.current, h = wx.hourly, d = wx.daily, now = Date.now() / 1000;
  let html = '';
  if (wxRoute) {
    const a = wxRoute.dest;
    html += `<div class="wxsec">დანიშნულებაზე, ჩასვლისას</div><div class="wxdest">${wxIcon(a.code, a.day)}<div><b>${Math.round(a.temp)}°</b> · ${esc(WX_KA[a.code] || '')}<small>ჩასვლა ${hhmm(a.t)}${a.prob != null ? ` · ნალექი ${a.prob}%` : ''}</small></div></div>`;
    html += wxRoute.warn.length ? `<div class="wxwarn">${wxRoute.warn.map(w => `<div><b>⚠ ${esc(w.what)}</b> · ${esc(w.where)}</div>`).join('')}</div>`
      : `<div class="wxwarn" style="background:#2fbf7122;border-color:#2fbf7166">✓ გზაზე საშიში ამინდი არ არის მოსალოდნელი</div>`;
  }
  const sr = d.sunrise[0], ss = d.sunset[0];
  html += `<div class="wxsec">ახლა, შენთან</div><div class="wxnow">${wxIcon(c.weather_code, c.is_day)}<div><div class="t">${Math.round(c.temperature_2m)}°</div>
    <div class="d">${esc(WX_KA[c.weather_code] || '')}</div>
    <div class="m">იგრძნობა ${Math.round(c.apparent_temperature)}° · ქარი ${Math.round(c.wind_speed_10m)} კმ/სთ${c.wind_gusts_10m > c.wind_speed_10m + 10 ? ` (ქარბორბალა ${Math.round(c.wind_gusts_10m)})` : ''} · ტენიანობა ${c.relative_humidity_2m}%</div>
    <div class="m">მზის ამოსვლა ${hhmm(sr)} · ჩასვლა ${hhmm(ss)}</div></div></div>`;
  let i0 = h.time.findIndex(t => t > now - 3600); if (i0 < 0) i0 = 0;
  html += '<div class="wxsec">მომდევნო 12 საათი</div><div class="wxhrs">' + h.time.slice(i0, i0 + 12).map((t, k) => { const i = i0 + k, pr = h.precipitation_probability[i];
    return `<div>${k ? hhmm(t).slice(0, 2) : 'ახლა'}${wxIcon(h.weather_code[i], h.is_day[i])}<b>${Math.round(h.temperature_2m[i])}°</b><span class="p">${pr >= 10 ? pr + '%' : ''}</span></div>`; }).join('') + '</div>';
  const lo = Math.min(...d.temperature_2m_min), hi = Math.max(...d.temperature_2m_max), sp = Math.max(1, hi - lo);
  html += '<div class="wxsec">7 დღე</div><div class="wxdays">' + d.time.map((t, i) => { const pr = d.precipitation_probability_max[i];
    return `<div><span>${i === 0 ? 'დღეს' : i === 1 ? 'ხვალ' : DAYS[new Date(t * 1000).getDay()]}</span>${wxIcon(d.weather_code[i])}<span class="lo">${Math.round(d.temperature_2m_min[i])}°</span>
      <span class="wxbar"><i style="left:${(d.temperature_2m_min[i] - lo) / sp * 100}%;right:${(hi - d.temperature_2m_max[i]) / sp * 100}%"></i></span><b>${Math.round(d.temperature_2m_max[i])}°</b><span class="p">${pr >= 10 ? '💧' + pr + '%' : ''}</span></div>`; }).join('') + '</div>';
  html += `<div class="wxsrc">Open-Meteo · განახლდა ${hhmm(wxAt / 1000)}</div>`;
  b.innerHTML = html;
}
function openWx() { closeSettings(); closeChgList(); closeBat(); $('wxPanel').hidden = $('setBg').hidden = false; wxRender(); wxLoad(); }
function closeWx() { $('wxPanel').hidden = true; if ($('chgPanel').hidden && $('batPanel').hidden) $('setBg').hidden = true; }
$('wx').onclick = openWx; $('closeWx').onclick = closeWx;
// Weather along the route: sample points, look at each one at the time you'll be there
let wxRtT = 0;
function wxRouteSoon() { clearTimeout(wxRtT); wxRtT = setTimeout(wxRouteLoad, 800); }
async function wxRouteLoad() {
  if (!route || !dest) return;
  const dk = `${dest.lat.toFixed(3)},${dest.lng.toFixed(3)}`, key = dk + ',' + Math.round(route.distance / 2000);
  if (key === wxRouteKey && Date.now() - wxRouteT < 20 * 60e3) return;
  const co = route.geometry.coordinates, n = Math.min(10, Math.max(2, Math.ceil(route.distance / 12000) + 1));
  const cum = [0]; for (let i = 1; i < co.length; i++) cum.push(cum[i - 1] + dist({ lat: co[i - 1][1], lng: co[i - 1][0] }, { lat: co[i][1], lng: co[i][0] }));
  const tot = cum[cum.length - 1] || 1, pts = [];
  for (let k = 0; k < n; k++) { const want = tot * k / (n - 1); let i = cum.findIndex(x => x >= want); if (i < 0) i = co.length - 1; pts.push({ lng: co[i][0], lat: co[i][1], km: want / 1000, s: route.duration * want / tot }); }
  try {
    const u = `${OM}?latitude=${pts.map(p => p.lat.toFixed(3)).join(',')}&longitude=${pts.map(p => p.lng.toFixed(3)).join(',')}&timezone=auto&timeformat=unixtime&forecast_days=3&hourly=temperature_2m,weather_code,precipitation_probability,is_day`;
    const r = await fetch(u); if (!r.ok) return;
    let j = await r.json(); if (!Array.isArray(j)) j = [j];
    const t0 = Date.now() / 1000, at = [];
    pts.forEach((p, k) => { const h = j[k] && j[k].hourly; if (!h) return; const t = t0 + p.s;
      let i = 0, bd = Infinity; h.time.forEach((x, q) => { const dd = Math.abs(x + 1800 - t); if (dd < bd) { bd = dd; i = q; } });
      at.push({ ...p, t, elev: j[k].elevation, temp: h.temperature_2m[i], code: h.weather_code[i], prob: h.precipitation_probability[i], day: h.is_day[i] }); });
    if (!at.length) return;
    const warn = [], seen = new Set();
    const where = p => (p.km < 1 ? 'დასაწყისში' : `~${Math.round(p.km)} კმ-ზე`) + (p.elev > 900 ? `, ${Math.round(p.elev)} მ სიმაღლეზე` : '') + ` · ${hhmm(p.t)} · ${Math.round(p.temp)}°`;
    for (const p of at) {
      const k = wxKind(p.code), list = [];
      if (k === 'snow') list.push('თოვლი');
      if (k === 'frz') list.push('მოყინული წვიმა');
      if (k === 'storm') list.push(WX_KA[p.code]);
      if (p.temp <= 1 && k !== 'snow') list.push('შესაძლოა გზა მოყინული იყოს');
      if (k === 'fog') list.push('ნისლი, ცუდი ხილვადობა');
      if (k === 'rain' && (p.prob ?? 100) >= 40) list.push(p.code === 65 || p.code === 82 ? 'ძლიერი წვიმა' : 'წვიმა');
      for (const w of list) if (!seen.has(w)) { seen.add(w); warn.push({ what: w, where: where(p) }); }
    }
    const nw = !wxRoute || wxRoute.dk !== dk;
    wxRoute = { key, dk, warn, dest: at[at.length - 1] }; wxRouteKey = key; wxRouteT = Date.now();
    wxBadge(); if (!$('wxPanel').hidden) wxRender();
    const serious = warn.filter(w => !/^წვიმა$/.test(w.what));
    if (nw && serious.length) toastAction('გზაზე: ' + serious.map(w => w.what).join(', '), 'ამინდი', openWx);
  } catch {}
}
setTimeout(() => wxLoad(), 2500);
setInterval(() => wxLoad(), 60e3);

/* ---------- Phone GPS: the phone sends its (better) GPS to this screen, encrypted; car GPS is the fallback ---------- */
let otInfo = '', otInfoT = 0;
let pair = store.get('pair', null), phoneRx = null, otRx = null, phoneAt = 0, phoneOn = false, phoneSrc = 'web', lkMode = store.get('lkMode2', 'ot');
const phoneUrl = ot => location.origin + location.pathname.replace(/[^/]*$/, '') + 'phone.html#' + pair.id + '.' + pair.key + (pair.otk ? '.' + pair.otk : '') + (ot ? '.ot' : '');
async function phoneStart() {
  if (!pair || phoneRx || !window.GeoLink || !(window.crypto && crypto.subtle)) return;
  const fix = src => o => {
    if (o.t === 'dest') return phoneDest(o);
    if (typeof o.la !== 'number' || typeof o.ln !== 'number') return;
    phoneAt = Date.now(); phoneSrc = src;
    if (!phoneOn) { phoneOn = true; $('phoneDot').hidden = false; toast('📱 ტელეფონის GPS ჩაირთო'); }
    if (!carGood()) onPos({ src: 'phone', coords: { latitude: o.la, longitude: o.ln, accuracy: o.ac, speed: o.sp, heading: o.hd } });
    linkStatus();
  };
  phoneRx = await GeoLink.receiver(pair, fix('web'), linkStatus);
  if (!window.nacl) await new Promise(ok => { const sc = document.createElement('script'); sc.src = 'vendor/nacl-fast.min.js'; sc.onload = sc.onerror = ok; document.head.appendChild(sc); });
  if (pair && !otRx) otRx = GeoLink.receiverOT(pair, fix('ot'), linkStatus, k => { otInfo = k; otInfoT = Date.now(); linkStatus(); });
}
// Destination sent from the phone ("Send to car"). It is retained on the broker, so a car that comes online later still gets it (for 2 h).
function phoneDest(o) {
  if (typeof o.lat !== 'number' || typeof o.lng !== 'number' || !o.id) return;
  const seen = store.get('destSeen', []);
  if (seen.includes(o.id) || !(Date.now() - (o.at || 0) < 2 * 3600e3)) return;
  store.set('destSeen', [o.id, ...seen].slice(0, 20));
  const name = String(o.name || 'ტელეფონიდან').slice(0, 80), addr = String(o.addr || '').slice(0, 120);
  toast('📱 ტელეფონიდან: ' + name, 3500);
  setDestination(o.lat, o.lng, name, addr, !!o.x);
}
// The car's own GPS wins whenever it is good (fresh and within 25 m): the phone's fixes arrive 1-3 s late, and mixing
// the two made the arrow jump back and forth along the road and set off false re-routes. The phone fills in when the car's GPS is poor.
let carAt = 0, carAcc = 999;
const carGood = () => Date.now() - carAt < 3000 && carAcc <= 25;
const phoneFresh = () => Date.now() - phoneAt < (phoneSrc === 'ot' ? 2500 : 4000);
function phoneStop() { if (phoneRx) phoneRx.close(); if (otRx) otRx.close(); phoneRx = otRx = null; phoneOn = false; phoneAt = 0; $('phoneDot').hidden = true; }
setInterval(() => { if (phoneOn && Date.now() - phoneAt > (phoneSrc === 'ot' ? 180000 : 6000)) { phoneOn = false; $('phoneDot').hidden = true; toast('📱 ტელეფონი გაითიშა, მანქანის GPS-ზე გადავედი'); linkStatus(); } }, 2000);
function linkStatus() {
  if ($('linkPanel').hidden) return;
  const up = (phoneRx ? phoneRx.up() : 0) + (otRx ? otRx.up() : 0);
  const OTI = { badkey: '⚠ OwnTracks-იდან შეტყობინება მოვიდა, მაგრამ დაშიფვრის გასაღები არ ემთხვევა. Secret encryption key ზუსტად გადაწერე', plain: '⚠ OwnTracks დაკავშირებულია, მაგრამ დაშიფვრის გარეშე. ჩაწერე Secret encryption key', stale: '⚠ OwnTracks-იდან ძველი მდებარეობა მოვიდა. ტელეფონის საათი შეამოწმე', nonacl: '⚠ დაშიფვრის მოდული ვერ ჩაიტვირთა, გვერდი განაახლე' };
  if (otInfo && OTI[otInfo] && Date.now() - otInfoT < 60000) { $('lkSt').textContent = OTI[otInfo]; return; }
  $('lkSt').textContent = phoneOn ? '✓ ტელეფონის GPS მუშაობს' : !pair ? 'გამორთულია' : up ? 'მზადაა. დაასკანერე და ტელეფონიდან მისამართი გამოაგზავნე.' : 'ინტერნეტს ვუკავშირდები…';
  $('lkTech').textContent = !pair ? '' : (phoneOn ? `ბოლო მდებარეობა ${Math.round((Date.now() - phoneAt) / 1000)} წმ წინ (${phoneSrc === 'ot' ? 'OwnTracks' : 'ბრაუზერი'})` : 'ტელეფონის GPS არ მოდის')
    + ` · სერვერები: ${up}` + (otRx ? ` · OwnTracks (emqx): ${otRx.up() ? '✓' : '✗'}${otRx.subRefused() ? ' (გამოწერა უარყო!)' : ''} · შეტყობინებები: ${otRx.seen()} · ${GeoLink.otTopic(pair)}` : '');
}
let qrLib = null;
function loadQr() {
  return qrLib || (qrLib = new Promise((ok, no) => { if (window.qrcode) return ok(); const sc = document.createElement('script'); sc.src = 'vendor/qrcode.js'; sc.onload = ok; sc.onerror = no; document.head.appendChild(sc); }));
}
const LK_STEPS = {
  web: ['ტელეფონის კამერით დაასკანერე ეს კოდი', 'გაიხსნება გვერდი: მოძებნე ან ბმული ჩასვი და „მანქანაში გაგზავნა“', 'მარშრუტი აქ თავისით აიგება'],
  ot: ['ტელეფონის კამერით დაასკანერე ეს კოდი', 'გაიხსნება გვერდი: მოძებნე ან ბმული ჩასვი და „მანქანაში გაგზავნა“', 'მარშრუტი აქ თავისით აიგება', 'სურვილისამებრ, უფრო ზუსტი GPS: იმავე გვერდის ბოლოში „OwnTracks“ ინსტრუქციაა']
};
async function drawQr() {
  $('lkAlt').textContent = lkMode === 'ot' ? 'OwnTracks-ის გარეშე? ბრაუზერის ვარიანტი (ტელეფონზე გვერდი გახსნილი უნდა დარჩეს) →' : '← უკან OwnTracks-ზე (რეკომენდებული)'; $('linkPanel').classList.toggle('ot', lkMode === 'ot');
  $('lkSteps').innerHTML = LK_STEPS[lkMode].map(t => `<li>${esc(t)}</li>`).join('');
  const url = phoneUrl(lkMode === 'ot'); // iPhone OwnTracks refuses config links, so the QR opens a helper page with copy buttons
  $('lkUrl').textContent = 'კოდები ყველა ეკრანს თავისი აქვს: შენს კომპს თავისი, მეგობრის მანქანას თავისი. ერთმანეთისას ვერ ხედავენ. „ახალი კოდი“ ძველ ტელეფონებს გათიშავს.';
  try { await loadQr(); const q = qrcode(0, 'M'); q.addData(url); q.make(); $('qr').innerHTML = q.createSvgTag({ cellSize: 4, margin: 0, scalable: true }); }
  catch { qrLib = null; $('qr').textContent = 'QR ვერ ჩაიტვირთა. ტელეფონში ქვემოთ მოცემული მისამართი ჩაწერე'; }
}
function openLink() {
  closeSettings();
  if (!pair) { pair = GeoLink.newPair(); store.set('pair', pair); }
  phoneStart(); drawQr();
  $('linkPanel').hidden = $('setBg').hidden = false; linkStatus();
}
function closeLink() { $('linkPanel').hidden = true; $('setBg').hidden = true; }
$('lkAlt').onclick = () => { lkMode = lkMode === 'ot' ? 'web' : 'ot'; store.set('lkMode2', lkMode); drawQr(); };
$('linkBtn').onclick = openLink; $('closeLink').onclick = closeLink;
$('lkNew').onclick = () => { phoneStop(); pair = GeoLink.newPair(); store.set('pair', pair); phoneStart(); drawQr(); linkStatus(); };
$('lkOff').onclick = () => { phoneStop(); pair = null; localStorage.removeItem('pair'); closeLink(); toast('ტელეფონის GPS გამორთულია'); };
setInterval(() => { linkStatus(); $('phoneDot').style.opacity = phoneFresh() ? 1 : .45; }, 2000);
phoneStart();
$('toggleChargers').onclick = () => { chargersOn = !chargersOn; store.set('chargersOn', chargersOn); drawChargers(); };
async function countChargersOnRoute() {
  if (!route) return;
  const r = route, pts = await loadChargers(), b = routeBounds(r), m = 0.01;
  if (r !== route) return;
  const n = pts.filter(p => p.lat > b.s - m && p.lat < b.n + m && p.lng > b.w - m && p.lng < b.e + m && distToRoute(p) < CHG_NEAR_ROUTE_M).length;
  $('chgOnRoute').hidden = !n;
  $('chgOnRoute').innerHTML = `<i>⚡</i>${n} დამტენი მარშრუტთან`;
}

/* ---------- Speed cameras ---------- */
let osmCams = [], userCams = store.get('userCams', []), camsOn = store.get('camsOn', true);
function drawCams() {
  $('myCamsInfo').textContent = `რუკის კამერები: ${osmCams.length} · ჩემი: ${userCams.length}`;
  $('toggleCams').classList.toggle('on', camsOn);
  if (!camsOn) { setSrc('cams', FC()); return; }
  setSrc('cams', FC([
    ...osmCams.filter(c => !navigating || !me || dist(me, c) < 6000).map(c => ptF(c, { user: false, id: c.id, max: c.tags.maxspeed || '' })),
    ...userCams.map(c => ptF(c, { user: true, id: c.id }))
  ]));
}
function camPopup(pr) {
  const el = document.createElement('div');
  const c = (pr.user ? userCams : osmCams).find(x => x.id === pr.id); if (!c) return;
  if (pr.user) {
    el.innerHTML = `ჩემი დამატებული კამერა<div style="font-size:20px;font-weight:700;margin-top:6px;user-select:text;-webkit-user-select:text">${c.lat.toFixed(6)}, ${c.lng.toFixed(6)}</div><button class="btn" style="margin-top:8px">📍 გადატანა</button><button class="btn end" style="margin-top:8px">წაშლა</button>`;
    const bs = el.querySelectorAll('button');
    bs[0].onclick = () => moveUserCam(c.id);
    bs[1].onclick = () => { closePop(); removeUserCam(c.id); };
  } else el.innerHTML = `სიჩქარის კამერა${pr.max ? '<br>ლიმიტი: ' + esc(pr.max) : ''}<br><small style="color:#9aa3ae">OpenStreetMap</small>`;
  openPop([c.lng, c.lat], el);
}
async function loadCams() {
  try { // speed cameras + red-light/average-speed enforcement devices mapped in OSM
    osmCams = await overpass('osm_cams2', `node["highway"="speed_camera"](${bb});node["speed_camera"](${bb});node["enforcement"~"maxspeed|traffic_signals|average_speed"](${bb});relation["type"="enforcement"](${bb});node(r:"device");`);
    const seen = new Set(); osmCams = osmCams.filter(c => c.id[0] === 'n' && !seen.has(c.id) && seen.add(c.id));
  } catch (err) { setTimeout(loadCams, 60000); } // server busy: try again in a minute
  try { // our own shared list (cameras reported by users, for every device): data/cams.json = [[lat, lng, limit?], …]
    const extra = await (await fetch('data/cams.json?v=' + Math.floor(Date.now() / 36e5))).json();
    extra.forEach(([lat, lng, lim], i) => { if (!osmCams.some(c => dist(c, { lat, lng }) < 40)) osmCams.push({ id: 'g' + i, lat, lng, tags: lim ? { maxspeed: String(lim) } : {} }); });
  } catch {}
  drawCams();
}
// Send my cameras: copy their coordinates so they can be added to the shared list
$('shareCams').onclick = async () => {
  if (!userCams.length) { toast('ჯერ კამერა არ გაქვს დამატებული'); return; }
  const txt = userCams.map(c => `${c.lat.toFixed(6)}, ${c.lng.toFixed(6)}`).join('\n');
  const o = $('camsOut'); o.hidden = false; o.value = txt; o.rows = userCams.length + 1; // visible: copy it, or just take a photo
  o.focus(); o.select();
  try { await navigator.clipboard.writeText(txt); toast('დაკოპირდა', 2500); } catch {}
};
$('camBtn').onclick = () => $('addCam').click();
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
const warned = new Set(), camState = {};
function checkCameras() {
  if (!camsOn || !me) { $('camw').hidden = true; camLimit = null; showLimit(); return; }
  let nearest = null, nd = Infinity;
  const moving = (me.speed || 0) > 4;
  for (const c of [...osmCams, ...userCams]) {
    const d = dist(me, c);
    const st = camState[c.id] || (camState[c.id] = { last: null, passed: false });
    if (d > CAM_WARN_M * 2) { st.passed = false; st.last = null; warned.delete(c.id); continue; } // far away again: ready for next time
    if (st.last != null && d > st.last + 4) st.passed = true; // distance growing = you've passed it: hide at once
    if (st.last == null || Math.abs(d - st.last) > 4) st.last = d;
    if (st.passed || d >= nd) continue;
    if (moving && d > 30) { const a = Math.abs(((bearing(me, c) - heading) % 360 + 540) % 360 - 180); if (a > 55) continue; } // only cameras ahead of you
    nd = d; nearest = c;
  }
  if (nearest && nd < CAM_WARN_M) {
    $('camw').hidden = false; $('camw').innerHTML = `${CAM}კამერა ${Math.round(nd / 10) * 10} მ`;
    if (userCams.includes(nearest)) {
      const b = document.createElement('button'); b.className = 'btn'; b.textContent = '✕ წაშლა';
      b.style.cssText = 'min-height:44px;margin-left:8px;font-size:18px;background:#0006;border-color:#fff6';
      b.onclick = () => removeUserCam(nearest.id); $('camw').appendChild(b);
    }
    const lim = parseInt(nearest.tags?.maxspeed);
    camLimit = lim || null; showLimit();
    if (!warned.has(nearest.id)) { warned.add(nearest.id); if (clips?.has(V.camera) || kaVoice()) say(['camera']); else beep(3, 1400); }
  } else {
    $('camw').hidden = true; camLimit = null; showLimit();
  }
}


/* ---------- 2D / 3D ---------- */
let view = lite ? '2d' : store.get('view', '3d');
function applyBldVis() { // 3D: solid buildings only (flat footprints off, no flicker at the base)
  if (!map.getLayer('bld-3d')) return;
  map.setLayoutProperty('bld-3d', 'visibility', view === '3d' ? 'visible' : 'none');
  if (map.getLayer('route-ghost')) map.setLayoutProperty('route-ghost', 'visibility', view === '3d' ? 'visible' : 'none');
  if (map.getLayer('jam-ghost')) map.setLayoutProperty('jam-ghost', 'visibility', view === '3d' ? 'visible' : 'none');
  for (const id of ['building', 'bld-line']) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', view === '3d' ? 'none' : 'visible');
}
function applyPitch() {
  pitchTarget = view === '3d' && follow ? 60 : 0;
  applyBldVis();
  if (!anim.raf && Math.abs(map.getPitch() - pitchTarget) > 0.5) map.easeTo({ pitch: pitchTarget, duration: 500 });
}
function setView3d(v) {
  view = v; store.set('view', v);
  $('view3d').textContent = v === '3d' ? '2D' : '3D';
  $('view3d').title = v === '3d' ? 'ბრტყელი ხედი' : '3D ხედი';
  document.querySelectorAll('#viewSeg button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
  if (v === '3d' && !follow && me) { setFollow(true); map.easeTo({ center: [me.lng, me.lat], zoom: Math.max(map.getZoom(), 16), pitch: 60 }); }
  if (navigating && follow) setFollow(true); else applyPitch();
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
  curMode = mode; applyMapB(); loadStyle(mode);
}
let curMode = null;
const MAPB_DEF = { day: 86, night: 100 };
function applyMapB() { // darkens (or lightens) only the base map, not the route or markers
  const mode = curMode || 'night', v = store.get('mapB2_' + mode, MAPB_DEF[mode]);
  $('mapB').value = v; $('mapBv').textContent = v + '%';
  if (!map.getLayer('dim')) return;
  map.setPaintProperty('dim', 'fill-color', v < 100 ? '#000' : '#fff');
  map.setPaintProperty('dim', 'fill-opacity', Math.min(0.6, Math.abs(100 - v) / 100));
}
document.querySelectorAll('#themeSeg button').forEach(b => b.onclick = () => { theme = b.dataset.v; store.set('theme', theme); applyTheme(); });
$('mapB').oninput = () => { store.set('mapB2_' + (curMode || 'night'), +$('mapB').value); applyMapB(); };
applyTheme(); setInterval(applyTheme, 5 * 60 * 1000);
/* ---------- Settings panel ---------- */
function openSettings() { $('settings').hidden = $('setBg').hidden = false; $('ocmKey').value = store.get('ocmKey', '') || ''; }
function closeSettings() { $('settings').hidden = $('setBg').hidden = true; }
$('gear').onclick = openSettings;
$('closeSet').onclick = closeSettings; $('setBg').onclick = () => { closeSettings(); closeChgList(); closeBat(); closeWx(); closeLink(); };
$('ocmKey').onchange = () => {
  const k = $('ocmKey').value.trim(); store.set('ocmKey', k || null);
  localStorage.removeItem('ocm_chargers2'); chargers = null; drawChargers();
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
  const pts = route.geometry.coordinates.map(([x, y]) => ({ lat: y, lng: x }));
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

/* ---------- Shops, brands, fuel (labels come with the map; this only shows/hides them) ---------- */
// all = every label; few = only useful places (malls, police, hospitals, fuel, stations…); off = none
let poiMode = lite ? 'off' : store.get('poiMode', 'few'); // the old on/off switch is not carried over: start with the important places
const POI_FEW = ['any',
  ['match', ['get', 'class'], ['hospital', 'police', 'fuel', 'charging_station', 'lodging', 'town_hall', 'stadium', 'fire_station', 'college', 'attraction'], true, false],
  ['match', ['get', 'subclass'], ['mall', 'department_store', 'hypermarket', 'wholesale', 'charging_station', 'marketplace', 'hospital', 'police', 'fuel', 'hotel', 'motel'], true, false]];
function toExpr(f) { // old-style style filter → expression, so it can be combined with ours
  if (!Array.isArray(f)) return f;
  const [op, ...a] = f;
  if (op === 'all' || op === 'any') return [op, ...a.map(toExpr)];
  if (op === 'none') return ['!', ['any', ...a.map(toExpr)]];
  if (typeof a[0] !== 'string') return f; // already an expression
  const k = a[0], g = k === '$type' ? ['geometry-type'] : k === '$id' ? ['id'] : ['get', k];
  if (/^(==|!=|<|<=|>|>=)$/.test(op)) return [op, g, a[1]];
  if (op === 'in') return ['match', g, a.slice(1), true, false];
  if (op === '!in') return ['match', g, a.slice(1), false, true];
  if (op === 'has') return ['has', k];
  if (op === '!has') return ['!', ['has', k]];
  return f;
}
const poiOrig = new Map(); // the style's own filter of each label layer (taken when the style loads)
function applyPoiVis(fresh) {
  const st = map.getStyle(); if (!st || !st.layers) return;
  if (fresh) poiOrig.clear();
  for (const l of st.layers) if (/^poi_/.test(l.id)) {
    const transit = /^poi_transit/.test(l.id); // bus / metro / train stops: only in "all"
    map.setLayoutProperty(l.id, 'visibility', poiMode === 'off' || (transit && poiMode === 'few') ? 'none' : 'visible');
    if (transit) continue;
    if (!poiOrig.has(l.id)) poiOrig.set(l.id, map.getFilter(l.id) || null);
    const o = poiOrig.get(l.id);
    try { map.setFilter(l.id, poiMode === 'few' ? (o ? ['all', toExpr(o), POI_FEW] : POI_FEW) : o); } catch { map.setLayoutProperty(l.id, 'visibility', poiMode === 'off' ? 'none' : 'visible'); }
  }
  $('poiBtn').classList.toggle('on', poiMode === 'all');
  document.querySelectorAll('#poiSeg button').forEach(b => b.classList.toggle('on', b.dataset.p === poiMode));
}
function setPoiMode(m) { poiMode = m; store.set('poiMode', m); applyPoiVis(); }
document.querySelectorAll('#poiSeg button').forEach(b => b.onclick = () => setPoiMode(b.dataset.p));
$('poiBtn').onclick = () => { setPoiMode(poiMode === 'all' ? 'few' : 'all'); toast(poiMode === 'all' ? 'ყველა სახელი ჩანს' : 'მხოლოდ მთავარი ადგილები'); };
$('houseTg').classList.toggle('on', store.get('houseNums', true));
$('houseTg').onclick = () => { const on = !store.get('houseNums', true); store.set('houseNums', on); $('houseTg').classList.toggle('on', on); if (map.getLayer('gn-housenum')) map.setLayoutProperty('gn-housenum', 'visibility', on ? 'visible' : 'none'); };
$('liteTg').classList.toggle('on', lite);
$('liteTg').onclick = () => { store.set('lite', !lite); location.reload(); };
if (liteAuto) $('liteTg').parentElement.firstElementChild.insertAdjacentHTML('beforeend', ' <small style="opacity:.6">· ჩაირთო თავისით</small>');
// Map running slowly (fewer than ~20 frames a second while it moves)? Light mode from the next start (now, if you're not driving a route).
if (!lite && liteSet == null && !window.__gnTest) map.once('load', () => setTimeout(() => {
  let n = 0, t0 = performance.now(); const tick = t => { n++; if (t - t0 < 4000) requestAnimationFrame(tick); else done(); };
  const done = () => { const fps = n / ((performance.now() - t0) / 1000); if (fps >= 20) return;
    store.set('liteAuto', true);
    if (navigating) toast('ეს კომპიუტერი ნელია: შემდეგ გახსნაზე მსუბუქი რეჟიმი ჩაირთვება', 5000);
    else { toast('ეს კომპიუტერი ნელია: მსუბუქ რეჟიმზე გადავდივარ…', 3000); setTimeout(() => location.reload(), 3000); } };
  map.triggerRepaint(); const rp = setInterval(() => map.triggerRepaint(), 30); setTimeout(() => clearInterval(rp), 4000); // keep it drawing so we measure real work
  requestAnimationFrame(tick);
}, 8000));
if (lite) $('view3d').hidden = true;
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
  setDestination(p.lat, p.lng, PL[k].name, p.addr || p.name, true);
}
function savePlace(k, sure) {
  if (!dest) return;
  if (!sure) { // ask first, so a tap meant as "go home" never overwrites Home
    const old = store.get('place_' + k);
    toastAction(`შევინახო „${dest.name}“ როგორც ${PL[k].name}?${old ? ' (ძველი წაიშლება)' : ''}`, 'დიახ, შენახვა', () => savePlace(k, true));
    return;
  }
  store.set('place_' + k, { lat: dest.lat, lng: dest.lng, name: dest.name, addr: $('dstAddr').textContent ? `${dest.name}, ${$('dstAddr').textContent}` : dest.name });
  drawPlaces(); toast(`შენახულია: ${PL[k].name}`);
}
$('plHome').onclick = () => goPlace('home');
$('plWork').onclick = () => goPlace('work');
$('saveHome').onclick = () => savePlace('home');
$('saveWork').onclick = () => savePlace('work');
// Undo a moved pin: forget the saved entrance (and the usual way in) for this destination, back to where it was
$('pinReset').onclick = () => {
  if (!dest) return; const o = dest.orig || dest, near = a => dist(a.from, o) > 80;
  store.set('destFix', store.get('destFix', []).filter(near)); store.set('destApproach', store.get('destApproach', []).filter(near));
  toast('პინი თავდაპირველ ადგილზე დავაბრუნე', 3000); setDestination(o.lat, o.lng, dest.name, dest.addr, true);
};
const forgetFixNear = p => { if (!p) return; const far = a => dist(a.from, p) > 80 && dist(a.to || a.via || a.from, p) > 80; store.set('destFix', store.get('destFix', []).filter(far)); store.set('destApproach', store.get('destApproach', []).filter(far)); };
$('clearHome').onclick = () => { forgetFixNear(store.get('place_home')); localStorage.removeItem('place_home'); drawPlaces(); toast('სახლი წაიშალა'); };
$('clearWork').onclick = () => { forgetFixNear(store.get('place_work')); localStorage.removeItem('place_work'); drawPlaces(); toast('სამსახური წაიშალა'); };
drawPlaces();

loadCams();
drawChargers();
// Tesla hides or shrinks the browser while reversing (the rear camera takes the screen). When the page comes back,
// fit the map to the new window and, mid-trip, snap the view back onto the car.
{ let backT = 0;
  const comeBack = () => { clearTimeout(backT); backT = setTimeout(() => {
    if (document.hidden) return;
    map.resize();
    if (navigating) setFollow(true);
  }, 400); };
  document.addEventListener('visibilitychange', () => { if (!document.hidden) comeBack(); });
  addEventListener('pageshow', comeBack);
  addEventListener('focus', comeBack);
  addEventListener('resize', comeBack); }
{ const a = store.get('activeNav'); // the page was closed mid-trip (less than 2 h ago): pick the trip up again
  if (a && a.dest && Date.now() - a.t < 2 * 3600e3) { resumeNav = true; setDestination(a.dest.lat, a.dest.lng, a.name || a.dest.name, a.addr || '', true); toast('ნავიგაცია გრძელდება', 3000); } }
const fromParam = new URLSearchParams(location.search).get('from'); // testing: ?from=lat,lng sets a fixed start point
if (fromParam) { const [la, ln] = fromParam.split(',').map(Number); onPos({ coords: { latitude: la, longitude: ln, speed: 0, accuracy: 5 } }); setFollow(true); }
else if ('geolocation' in navigator) {
  navigator.geolocation.watchPosition(p => { carAt = Date.now(); carAcc = p.coords.accuracy || 999; if (carGood() || !phoneFresh()) onPos(p); }, e => { if (!phoneFresh()) toast('GPS: ' + e.message); }, { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 });
} else toast('GPS მიუწვდომელია');

/* ---------- Car icon picker (settings) ---------- */
function drawCarPicker() {
  const p = carPref();
  $('carShapes').innerHTML = Object.keys(CAR_SHAPES).map(k => `<button class="cpick ${p.shape === k ? 'on' : ''}" data-k="${k}">${carSvg({ ...p, shape: k })}</button>`).join('');
  $('carCols').innerHTML = Object.keys(CAR_COL).map(k => `<button class="cdot ${p.col === k ? 'on' : ''}" data-k="${k}" style="background:${CAR_COL[k]}"></button>`).join('');
  const save = q => { store.set('carIcon', q); drawCarPicker(); if (meMarker) meMarker.getElement().innerHTML = carSvg(q); };
  $('carShapes').querySelectorAll('button').forEach(b => b.onclick = () => save({ ...carPref(), shape: b.dataset.k }));
  $('carCols').querySelectorAll('button').forEach(b => b.onclick = () => save({ ...carPref(), col: b.dataset.k }));
}
drawCarPicker();
})();
