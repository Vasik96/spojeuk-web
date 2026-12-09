// Mapa na MapLibre GL JS (stejný engine jako v Android appce). Tenký obal se stejným API jako dřívější
// vlastní engine: setView, fitBounds, addMarker, addPolyline, setTheme, on('click' | 'tilesfailed').
// Plynulé přibližování, setrvačnost a gesta řeší MapLibre. Vozidla kreslí vehicle-layer.js do vlastního canvasu
// (DOM značky jsou jen pro pár bodů trasy a polohu uživatele).
import { loadMapConfig, softenDark } from './map-style.js';
import { t } from './i18n.js';

const ml = () => window.maplibregl;
const EMPTY = (bg) => ({ version: 8, sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': bg } }] });
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

const CFG_KEY = 'spojeuk:mapCfg';
function readCachedConfig() {
  try { const c = JSON.parse(localStorage.getItem(CFG_KEY)); return c && c.light && c.dark ? c : null; } catch { return null; }
}
function writeCachedConfig(c) {
  try { localStorage.setItem(CFG_KEY, JSON.stringify(c)); } catch { /* ignore */ }
}

/**
 * Šipka směru jízdy jako v Android appce (routeArrowBitmap): široký chevron, který přesahuje z trasy.
 * Tvar je z appky (mřížka 72, otočený tak, aby mířil doprava = ve směru čáry), výplň bílá, obrys jen jemně černý.
 */
function arrowImage() {
  const s = 96, c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d');
  g.scale(s / 72, s / 72);
  g.lineCap = g.lineJoin = 'round';
  g.beginPath(); g.moveTo(29, 13); g.lineTo(57, 36); g.lineTo(29, 59);
  g.strokeStyle = 'rgba(0,0,0,.8)'; g.lineWidth = 13.5; g.stroke();   // velmi slabý černý okraj
  g.strokeStyle = '#fff'; g.lineWidth = 11; g.stroke();
  return g.getImageData(0, 0, s, s);
}

/**
 * Plný kroužek pěší trasy (průměr [d] CSS px) v barvě [color]. Čárkovaná linka s kulatými konci dává v MapLibre
 * ovály / čárky místo kroužků, proto se pěší trasa kreslí jako symboly s tímto obrázkem (jako Dot() na Google mapě).
 */
const DOT_RATIO = 2;
const dotImageId = (color, d) => `walk-dot-${d}-${color}`;
function dotImage(color, d) {
  const s = Math.ceil((d + 2) * DOT_RATIO), c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d');
  g.fillStyle = color;
  g.beginPath(); g.arc(s / 2, s / 2, (d * DOT_RATIO) / 2, 0, Math.PI * 2); g.fill();
  return g.getImageData(0, 0, s, s);
}
function ensureDotImage(map, color, d) {
  const id = dotImageId(color, d);
  if (!map.hasImage(id)) map.addImage(id, dotImage(color, d), { pixelRatio: DOT_RATIO });
  return id;
}

export class MapView {
  /**
   * @param {HTMLElement} el
   * @param {{center?:[number,number], zoom?:number, minZoom?:number, maxZoom?:number, theme?:'light'|'dark', configUrl:string}} opts
   */
  constructor(el, opts) {
    this.el = el;
    this.opts = { minZoom: 7, maxZoom: 24, center: [50.66, 14.04], zoom: 12, theme: 'light', ...opts };
    this.theme = this.opts.theme;
    this.listeners = {};
    this.markers = new Set();
    this.lines = new Set();
    this.stopDots = new Set();   // tečky zastávek trasy (vrstva mapy pod vozidly, viz addStopDot)
    this._seq = 0;
    this._errors = 0; this._tilesOk = 0; this._warned = false;

    el.setAttribute('role', 'application');
    el.setAttribute('aria-label', 'Mapa vozidel');
    const host = document.createElement('div');
    // z-index:0 = vlastní stacking context; z-index značek (5–8) pak nepřeleze tlačítka nad mapou
    host.style.cssText = 'position:absolute;inset:0;z-index:0';
    el.append(host);

    const L = ml();
    L.setWorkerUrl('/vendor/maplibre-gl-csp-worker.js');
    L.prewarm?.();   // workery pro dlaždice se spustí hned, ne až s prvním stylem
    this.map = new L.Map({
      container: host,
      style: EMPTY(this.theme === 'dark' ? '#2a2f3a' : '#e8f1fa'),
      center: [this.opts.center[1], this.opts.center[0]], zoom: this.opts.zoom,
      minZoom: this.opts.minZoom, maxZoom: this.opts.maxZoom,
      dragRotate: false, pitchWithRotate: false, attributionControl: false, renderWorldCopies: false,
      fadeDuration: 200,
      // Telefony s hustotou 3× by kreslily 9× víc pixelů než 1×; 2× je na oko stejně ostré a GPU má o ~45 % méně
      // práce (plynulejší zoom a posun). Vrstva vozidel bere stejnou hodnotu (map.getPixelRatio()).
      pixelRatio: Math.min(2, window.devicePixelRatio || 1),
      // plynulejší kolečko myši (výchozí je dost skokové)
      scrollZoom: true,
      // styl je od CARTO / OpenFreeMap, kontrola proti schématu jen zdržuje start (stovky vrstev a výrazů)
      validateStyle: false,
      // prošlé dlaždice v cache se při posunu znovu nestahují a nezpracovávají (podklad se během jízdy nemění)
      refreshExpiredTiles: false,
      // dlaždice, které už nejsou potřeba (rychlý zoom přes několik úrovní), se přestanou stahovat
      cancelPendingTileRequestsWhileZooming: true,
    });
    this.map.touchZoomRotate.disableRotation();
    this.map.keyboard.disableRotation?.();
    this.map.addControl(new L.AttributionControl({ compact: true }), 'bottom-right');
    this._buildControls();

    this.map.on('click', (e) => this._emit('click', e));
    this.map.on('style.load', () => { this._styleOk = true; this._reapply(); });
    this.map.on('styleimagemissing', (e) => {
      if (e.id === 'route-arrow' && !this.map.hasImage('route-arrow')) this.map.addImage('route-arrow', arrowImage(), { pixelRatio: 2 });
      const m = /^walk-dot-(\d+)-(.+)$/.exec(e.id);
      if (m) ensureDotImage(this.map, m[2], +m[1]);
    });
    this.map.on('data', (e) => { if (e.dataType === 'source' && e.tile) this._tilesOk++; });
    this.map.on('error', (e) => this._onError(e));
    this._frame = this._frame.bind(this);
    this._looping = false;
    // Konfigurace stylu (adresy CARTO) z minula: styl se začne stahovat hned, ne až po odpovědi /api/map-config.
    // Čerstvá se načte na pozadí; když se liší (jiný klíč, výpadek CARTO), styl se přepne.
    this.cfg = readCachedConfig();
    this._applyStyle(this.theme);
    loadMapConfig(this.opts.configUrl).then((fresh) => {
      if (!fresh || this._dead) return;
      const changed = JSON.stringify(fresh) !== JSON.stringify(this.cfg);
      writeCachedConfig(fresh);
      if (changed) { this.cfg = fresh; this._applyStyle(this.theme); }
    });
  }

  // ───────────── styl ─────────────

  async _applyStyle(theme, useFallback = false) {
    ++this._seq;
    const cfg = this.cfg;
    if (!cfg) return;   // první návštěva: styl se nastaví, až přijde /api/map-config
    const url = useFallback ? cfg.fallback?.[theme] : cfg[theme];
    if (!url) { this._warn(); return; }
    if (url === this._styleUrl && !useFallback === !this._usingFallback && this._styleOk) return;
    this._styleOk = false; this._styleUrl = url; this._usingFallback = useFallback;
    const recolor = useFallback || cfg.provider !== 'carto';
    this.map.setStyle(url, {
      diff: false,
      transformStyle: (_prev, next) => (theme === 'dark' ? softenDark(next, { recolorLabels: recolor }) : next),
    });
  }

  _onError(e) {
    const status = e?.error?.status;
    if (!this._styleOk && !this._usingFallback && this.cfg?.fallback) {
      // hlavní styl (CARTO) se nenačetl, třeba kvůli klíči: přepne se na záložní bez klíče
      this._applyStyle(this.theme, true);
      return;
    }
    if (!this._styleOk) return this._warn();
    if (e?.sourceId || status) { this._errors++; if (this._errors >= 8 && !this._tilesOk) this._warn(); }
  }

  _warn() { if (!this._warned) { this._warned = true; this._emit('tilesfailed', {}); } }

  setTheme(theme) {
    if (theme === this.theme) return;
    this.theme = theme;
    this._applyStyle(theme);
  }

  // ───────────── veřejné API ─────────────

  on(type, fn) { (this.listeners[type] ||= []).push(fn); return this; }
  _emit(type, e) { for (const fn of this.listeners[type] || []) fn(e); }

  get zoom() { return this.map.getZoom(); }
  invalidate() { this.map.resize(); }

  getBounds() {
    const b = this.map.getBounds();
    return { north: b.getNorth(), south: b.getSouth(), east: b.getEast(), west: b.getWest() };
  }

  toScreen(lat, lng) { const p = this.map.project([lng, lat]); return { x: p.x, y: p.y }; }

  /** offset = [x, y] px: bod center vyjde o tolik vedle středu mapy (např. pod kartou nahoře). */
  setView(center, zoom, { animate = false, offset = null } = {}) {
    const o = { center: [center[1], center[0]], zoom: clamp(zoom ?? this.map.getZoom(), this.opts.minZoom, this.opts.maxZoom) };
    if (offset) o.offset = offset;
    if (animate) this.map.easeTo({ ...o, duration: 600 }); else this.map.jumpTo(o);
  }

  /** Přiblíží tak, aby se vešly všechny body. padding = {top,right,bottom,left} v px. */
  fitBounds(points, { padding = {}, maxZoom = 16, animate = true } = {}) {
    if (!points.length) return;
    const b = new (ml().LngLatBounds)();
    for (const [la, lo] of points) b.extend([lo, la]);
    this.map.fitBounds(b, { padding: { top: 40, right: 40, bottom: 40, left: 40, ...padding }, maxZoom, duration: animate ? 700 : 0 });
  }

  zoomBy(delta) { this.map.zoomTo(clamp(this.map.getZoom() + delta, this.opts.minZoom, this.opts.maxZoom), { duration: 350 }); }

  addMarker({ lat, lng, el, onClick, z = 0 }) {
    const m = new GlMarker(this, lat, lng, el, onClick, z);
    this.markers.add(m);
    return m;
  }

  addPolyline(points, style = {}) {
    const line = new GlLine(this, points, style);
    this.lines.add(line);
    line._apply();
    return line;
  }

  /**
   * Tečka zastávky na zobrazené trasě: bílý kroužek s obrysem v barvě trasy. Kreslí se jako vrstva mapy POD vozidly
   * (jako v appce), dřív DOM značka nad vším. Vrací { setColor, remove } (remove kvůli seznamu značek v app.js).
   */
  addStopDot(lat, lng, color, mid = true) {
    const view = this;
    const d = { lat, lng, color, mid, dataset: {},
      setColor(c) { d.color = c; view._stopDotsDirty(); },
      remove() { view.stopDots.delete(d); view._stopDotsDirty(); } };
    this.stopDots.add(d);
    this._stopDotsDirty();
    return d;
  }

  /** Změny teček se sejdou do jedné aktualizace zdroje za snímek. */
  _stopDotsDirty() {
    if (this._dotsRaf) return;
    this._dotsRaf = requestAnimationFrame(() => { this._dotsRaf = 0; this._applyStopDots(); });
  }

  _applyStopDots() {
    const map = this.map;
    const data = {
      type: 'FeatureCollection',
      features: [...this.stopDots].map((d) => ({ type: 'Feature', properties: { c: d.color || '#3fa9f0', m: d.mid ? 1 : 0 }, geometry: { type: 'Point', coordinates: [d.lng, d.lat] } })),
    };
    try {
      const src = map.getSource('route-stops');
      if (src) { src.setData(data); return; }
      if (!this.stopDots.size) return;
      map.addSource('route-stops', { type: 'geojson', data });
      map.addLayer({
        id: 'route-stops', type: 'circle', source: 'route-stops',
        paint: {
          'circle-color': '#fff',
          'circle-radius': ['case', ['==', ['get', 'm'], 1], 2.5, 4],
          'circle-stroke-width': ['case', ['==', ['get', 'm'], 1], 2, 3],
          'circle-stroke-color': ['get', 'c'],
          'circle-pitch-alignment': 'map',
        },
      }, map.getLayer('veh-gl') ? 'veh-gl' : undefined);
    } catch { /* styl se načítá: doplní se ze 'style.load' */ }
  }

  destroy() { this._dead = true; this.map.remove(); }

  _reapply() {
    if (!this.map.hasImage('route-arrow')) this.map.addImage('route-arrow', arrowImage(), { pixelRatio: 2 });
    for (const l of this.lines) l._apply(true);
    if (this.stopDots.size) this._applyStopDots();
  }

  _buildControls() {
    const box = document.createElement('div');
    box.className = 'map-controls';
    const mk = (label, aria, fn) => {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = label; b.setAttribute('aria-label', aria);
      b.addEventListener('click', fn);
      return b;
    };
    box.append(mk('+', t('zoomIn'), () => this.zoomBy(1)), mk('−', t('zoomOut'), () => this.zoomBy(-1)));
    this.el.append(box);
  }

  /** Smyčka na animaci značek (plynulý přesun mezi dvěma polohami); běží jen, dokud se nějaká značka hýbe. */
  _kick() {
    if (this._looping || this._dead) return;
    this._looping = true;
    requestAnimationFrame(this._frame);
  }

  _frame(now) {
    if (this._dead) { this._looping = false; return; }
    let busy = false;
    for (const m of this.markers) if (m.anim) { m._step(now); busy ||= !!m.anim; }
    if (busy) requestAnimationFrame(this._frame); else this._looping = false;
  }
}

class GlMarker {
  constructor(view, lat, lng, el, onClick, z) {
    this.view = view;
    this.lat = lat; this.lng = lng; this.dLat = lat; this.dLng = lng; this.anim = null;
    this.root = document.createElement('div');
    this.root.className = 'map-marker';
    this.root.style.zIndex = z;
    this.root.append(el);
    this.el = el;
    if (onClick) this.root.addEventListener('click', (e) => { e.stopPropagation(); onClick(e); });
    this.marker = new (ml().Marker)({ element: this.root, anchor: 'center' }).setLngLat([lng, lat]).addTo(view.map);
    // plynulé objevení (jen průhlednost: transform kořene patří MapLibre, jím se značka umisťuje)
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) this.root.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: 'ease-out' });
  }

  setLatLng(lat, lng, animate = false) {
    if (lat === this.lat && lng === this.lng) return;
    this.anim = animate ? { fromLat: this.dLat, fromLng: this.dLng, t0: performance.now(), dur: 1200 } : null;
    this.lat = lat; this.lng = lng;
    if (!animate) { this.dLat = lat; this.dLng = lng; this.marker.setLngLat([lng, lat]); } else this.view._kick();
  }

  setZ(z) { this.root.style.zIndex = z; }

  _step(now) {
    if (!this.anim) return;
    const t = Math.min(1, (now - this.anim.t0) / this.anim.dur), e = 1 - (1 - t) ** 2;
    this.dLat = this.anim.fromLat + (this.lat - this.anim.fromLat) * e;
    this.dLng = this.anim.fromLng + (this.lng - this.anim.fromLng) * e;
    this.marker.setLngLat([this.dLng, this.dLat]);
    if (t >= 1) this.anim = null;
  }

  remove() {
    this.view.markers.delete(this);
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { this.marker.remove(); return; }
    const a = this.root.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, easing: 'ease-in', fill: 'forwards' });
    a.finished.then(() => this.marker.remove()).catch(() => this.marker.remove());
  }
}

let lineSeq = 0;
const FADE_MS = 320;   // objevení / zmizení trasy na mapě

class GlLine {
  constructor(view, points, style) {
    this.view = view;
    this.points = points;
    this.id = `route-${++lineSeq}`;
    this.style = { color: '#2b85d6', width: 5, dash: null, opacity: 0.9, casing: '#fff', arrows: false, ...style };
  }

  _data() {
    return { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: this.points.map(([la, lo]) => [lo, la]) } };
  }

  /** Přidá zdroj a vrstvy (znovu i po výměně stylu). */
  _apply() {
    const map = this.view.map, s = this.style, id = this.id;
    try {
      if (map.getSource(id)) { map.getSource(id).setData(this._data()); return; }
      this._add(map, s, id);
    } catch { /* styl se právě načítá; vrstvy se doplní ze 'style.load' */ }
  }

  _add(map, s, id) {
    map.addSource(id, { type: 'geojson', data: this._data() });
    // trasy pod vozidly (vrstva 'veh-gl' z vehicle-layer.js), vozidla zůstanou navrch jako v appce;
    // pěší trasa (tečky) nad trasou spoje jako v appce: čára spoje jde pod první už nakreslené tečky
    const dots = s.dash ? null : [...this.view.lines].map((l) => `${l.id}-dots`).find((d) => map.getLayer(d));
    // tečky zastávek trasy (addStopDot) zůstávají nad čarou i u trasy dokreslené později (tvar ze serveru / OSRM)
    const before = dots ?? (map.getLayer('route-stops') ? 'route-stops' : map.getLayer('veh-gl') ? 'veh-gl' : undefined);
    // trasa se plynule objeví: průhlednost začne na 0 a přechodem (paint transition) jde na cílovou hodnotu
    const fade = { duration: FADE_MS, delay: 0 };
    if (s.dash) { this._addDots(map, s, id, before, fade); return; }
    if (s.casing) map.addLayer({ id: `${id}-casing`, type: 'line', source: id, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': s.casing, 'line-width': s.width + 4, 'line-opacity': 0, 'line-opacity-transition': fade } }, before);
    map.addLayer({
      id: `${id}-line`, type: 'line', source: id, layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': s.color, 'line-width': s.width, 'line-opacity': 0, 'line-opacity-transition': fade, ...(s.dash ? { 'line-dasharray': [0.1, 2.2] } : {}) },
    }, before);
    if (s.arrows) {
      map.addLayer({
        id: `${id}-arrows`, type: 'symbol', source: id,
        layout: { 'symbol-placement': 'line', 'symbol-spacing': 110, 'icon-image': 'route-arrow', 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-rotation-alignment': 'map' },
        paint: { 'icon-opacity': 0, 'icon-opacity-transition': fade },
      }, before);
      map.setLayoutProperty(`${id}-arrows`, 'icon-size', ['interpolate', ['linear'], ['zoom'], 8, 0.32, 10, 0.45, 12, 0.6, 14, 0.78, 16, 0.95, 18, 1.1]);
    }
    requestAnimationFrame(() => this._opacity(1));
  }

  /** Pěší trasa: plné kroužky podél čáry, rozestup středů = 2 průměry (jako Google Dot() + Gap). */
  _dotSize() { return this.style.width + 2; }

  _addDots(map, s, id, before, fade) {
    const d = this._dotSize();
    map.addLayer({
      id: `${id}-dots`, type: 'symbol', source: id,
      layout: {
        'symbol-placement': 'line', 'symbol-spacing': d * 2, 'icon-image': ensureDotImage(map, s.color, d),
        'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-padding': 0,
      },
      paint: { 'icon-opacity': 0, 'icon-opacity-transition': fade },
    }, before);
    requestAnimationFrame(() => this._opacity(1));
  }

  /** Průhlednost všech vrstev čáry (0 = schovaná, 1 = podle stylu); mění se plynule přechodem. */
  _opacity(k) {
    const map = this.view.map, id = this.id, s = this.style;
    try {
      if (map.getLayer(`${id}-casing`)) map.setPaintProperty(`${id}-casing`, 'line-opacity', 0.85 * k);
      if (map.getLayer(`${id}-line`)) map.setPaintProperty(`${id}-line`, 'line-opacity', s.opacity * k);
      if (map.getLayer(`${id}-arrows`)) map.setPaintProperty(`${id}-arrows`, 'icon-opacity', k);
      if (map.getLayer(`${id}-dots`)) map.setPaintProperty(`${id}-dots`, 'icon-opacity', s.opacity * k);
    } catch { /* mapa už je zrušená */ }
  }

  setColor(color) {
    this.style.color = color;
    try {
      const map = this.view.map;
      if (map.getLayer(`${this.id}-line`)) map.setPaintProperty(`${this.id}-line`, 'line-color', color);
      if (map.getLayer(`${this.id}-dots`)) map.setLayoutProperty(`${this.id}-dots`, 'icon-image', ensureDotImage(map, color, this._dotSize()));
    } catch { /* mapa se načítá */ }
  }

  setPoints(points) {
    this.points = points;
    const src = this.view.map.getSource?.(this.id);
    if (src) src.setData(this._data());
  }

  remove() {
    const map = this.view.map, id = this.id;
    this.view.lines.delete(this);
    // nejdřív plynule zmizí, pak se vrstvy odeberou
    this._opacity(0);
    setTimeout(() => {
      try {
        for (const l of ['arrows', 'dots', 'line', 'casing']) if (map.getLayer(`${id}-${l}`)) map.removeLayer(`${id}-${l}`);
        if (map.getSource(id)) map.removeSource(id);
      } catch { /* mapa už je zrušená */ }
    }, FADE_MS + 40);
  }
}
