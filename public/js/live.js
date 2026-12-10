// Živá vozidla: stahování z API, přiřazení ke spoji z jízdního řádu, příští a konečná zastávka.
import { CONFIG } from './config.js';
import { distanceM, M_PER_DEG_LAT, M_PER_DEG_LNG, prettyName, pragueNow, addDays, dayDiff, foldText, normLine } from './util.js';
import { t } from './i18n.js';
import { LineKindBatch, applyLineKindBatch } from './line-kinds.js';
import { baseTrainNo } from './train-line.js';

// párování vozidel bez čísla spoje (DPMÚL) podle polohy: port TripLocator.matchByPosition z Android appky
const SCORE_LIMIT = 800;
const REGION = { s: 50.40, n: 50.90, w: 13.70, e: 14.45 };   // jízdní řád webu = Ústecký kraj (BBOX + rezerva)
const MATCH_TTL_MS = 30_000;
// hledání vozu pro spoj (Mapa u výsledku hledání): port findVehicle / pickMostPlausible z appky
const IMPLAUSIBLE = 10_000;
const MAX_ROUTE_OFF_M = 150;     // trasa webu = přímky mezi zastávkami, proto víc než 50 m v appce
const MAX_APPROACH_M = 8_000;
const MAX_HEADING_DIFF = 70;
// směr jízdy a držení přiřazení (jako HeadingTracker a TripLocator v appce)
const MIN_TRAIL_M = 15, PROGRESS_EPS_M = 5;
const WRONG_DIRECTION_PENALTY = 500, RIGHT_DIRECTION_BONUS = 60, HEADING_MISMATCH_PENALTY = 300;
const STICKY_BONUS = 150, STICKY_MS = 10 * 60_000, STICKY_MAX = 6000;
const TRACK_MIN_MOVE_M = 20, TRACK_STEP_M = 8, TRACK_JUMP_M = 800, TRACK_KEEP_M = 300, TRACK_POINTS = 12;

const bearing = (la1, lo1, la2, lo2) => {
  const r = Math.PI / 180, y = Math.sin((lo2 - lo1) * r) * Math.cos(la2 * r);
  const x = Math.cos(la1 * r) * Math.sin(la2 * r) - Math.sin(la1 * r) * Math.cos(la2 * r) * Math.cos((lo2 - lo1) * r);
  return ((Math.atan2(y, x) / r) + 360) % 360;
};
const angleDiff = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };
const usableHeading = (h) => Number.isFinite(h) && h !== 0;

/**
 * Směr jízdy vozu pro párování: azimut ze zdroje, kromě DPMÚL (jeho „azimut“ míří k nejbližší zastávce, ne po
 * směru jízdy), jinak směr z posunu polohy (v.moveHeading).
 */
export const travelHeading = (v) => (v.source !== 'dpmul' && usableHeading(v.heading) ? v.heading : usableHeading(v.moveHeading) ? v.moveHeading : null);

// stání v točně (port Layover.kt z appky)
const LAYOVER_RADIUS_M = 230;          // točny a nádraží bývají rozlehlé
export const TERMINUS_MARK_RADIUS_M = 150;   // žlutý obrys na mapě jen přímo na zastávce (ne při příjezdu / odjezdu)
// fronta v točně: vůz v točně podle JŘ (do LAYOVER_RADIUS_M) je žlutý i dál od zastávky, když stojí u jiného žlutého
const TERMINUS_QUEUE_GAP_M = 60;
const LAYOVER_DEPART_GRACE_S = 60;     // po plánovaném odjezdu se ještě chvíli ukazuje „vyjíždí“
const LAYOVER_MAX_LEAD_S = 30 * 60;    // „spoj ještě nevyjel“ nejvýš tak dlouho před odjezdem, když vůz na výchozí není
const LAYOVER_LATE_START_S = 5 * 60;   // po plánovaném odjezdu ještě „čeká“, když pořád stojí na výchozí
const LAYOVER_END_EARLY_S = 3 * 60;    // u konečné dojetý i o chvíli dřív, než říká jízdní řád
const TERMINUS_STILL_MS = 60_000;      // nepohnul se tak dlouho = stojí (fronta u žlutého vozu)

/**
 * Stojí vůz v točně? Podle jízdního řádu (spoj ještě nezačal / už skončil) a vzdálenosti od výchozí / konečné zastávky.
 * Na výchozí zastávce se nevěří zápornému zpoždění (vůz ze zastávky dřív neodjede) a kladné se k odjezdu přičte.
 * first / last = { t (s od půlnoci dne spoje), lat, lng, name }; dayShift = spoj ze včerejška (časy za 86400).
 * @returns {{ kind: 'start'|'before'|'end', stop: string|null, departAt: number|null } | null} departAt = epoch ms
 */
export function detectLayover(v, first, last, dayShift, now = pragueNow(), nowMs = Date.now(), radiusM = LAYOVER_RADIUS_M) {
  if (!first || first.t < 0 || (v.ageSec || 0) > 180) return null;
  const nowSec = now.sec + (dayShift ? 86400 : 0);
  const delay = v.delay || 0;
  const departSec = first.t + Math.max(0, delay) * 60;
  const near = (p) => (p.lat || p.lng) && distanceM(v.lat, v.lng, p.lat, p.lng) <= radiusM;
  // ještě nevyjel (+ krátká rezerva: zdroj odjezd hlásí s pár desítkami sekund zpoždění)
  if (nowSec < departSec + LAYOVER_DEPART_GRACE_S) {
    const departAt = nowMs + (departSec - nowSec) * 1000;
    if (near(first)) return { kind: 'start', stop: first.name || null, departAt };
    // daleko před odjezdem a mimo zastávku: spíš špatně přiřazený spoj než přejezd, nic netvrdit
    if (departSec - nowSec <= LAYOVER_MAX_LEAD_S) return { kind: 'before', stop: first.name || null, departAt };
    return null;
  }
  // odjezd už měl být, ale vůz pořád stojí na výchozí (zdroj zpoždění před odjezdem nehlásí); vůz, který už jede po
  // trase, z toho vyřadí departedAlong
  if (nowSec < departSec + LAYOVER_LATE_START_S && near(first)) return { kind: 'start', stop: first.name || null, departAt: nowMs + (departSec - nowSec) * 1000 };
  const plannedNow = nowSec - delay * 60;
  // na konečnou dojel i o chvíli dřív (zdroj zpoždění zaokrouhluje); u okružních spojů až v druhé polovině jízdy
  const endFrom = last && Math.max(last.t - LAYOVER_END_EARLY_S, (first.t + last.t) / 2);
  if (last && last.t >= 0 && plannedNow >= endFrom && near(last)) return { kind: 'end', stop: last.name || null, departAt: null };
  return null;
}

// odjezd z točny (Layover.kt departedAlong v appce)
const DEPART_CHECK_STOPS = 6, DEPART_ROUTE_OFF_M = 80, DEPART_MIN_PROGRESS_M = 40, DEPART_FORWARD_M = 10, DEPART_MOVED_RECENT_MS = 90_000;

/**
 * Vůz už vyjel z výchozí zastávky: je na trase spoje (lomená čára prvních zastávek) aspoň DEPART_MIN_PROGRESS_M za
 * výchozí, nedávno se pohnul a jeho předchozí poloha (v.trail) je na trase za ním. Vůz stojící v točně se nepohybuje.
 */
export function departedAlong(v, poly, nowMs = Date.now()) {
  if (!v.trail || !v.movedAt || nowMs - v.movedAt > DEPART_MOVED_RECENT_MS) return false;
  const k = Math.min(poly.pts.length, DEPART_CHECK_STOPS);
  if (k < 2) return false;
  const head = { pts: poly.pts.slice(0, k), cum: poly.cum.slice(0, k) };
  const here = progressAlong(head, v.lat, v.lng);
  if (!here || here.off > DEPART_ROUTE_OFF_M || here.pos < DEPART_MIN_PROGRESS_M) return false;
  const back = progressAlong(head, v.trail[0], v.trail[1]);
  return !!back && back.off <= DEPART_ROUTE_OFF_M && back.pos < here.pos - DEPART_FORWARD_M;
}

/** Je spoj ze včerejška (vůz jede po půlnoci spoj, který začal včera)? Plánovaný čas „teď“ vs. rozsah spoje. */
function isDayShift(v, t0, t1, now) {
  const rel = now.sec - (v.delay || 0) * 60;
  return t0 >= 0 && rel < t0 - 3600 && rel + 86400 <= t1 + 3600;
}

/**
 * Směr trasy v místě vozu (azimut úseku nejblíž poloze), null = vůz není u trasy. Trasa, která jde po stejné ulici
 * tam i zpět (smyčka, konečná), má poblíž víc úseků: se známým směrem jízdy [hd] se vybere ten, který mu odpovídá.
 * @param {number[][]} pts body trasy [lat, lng] ve směru jízdy spoje
 */
export function routeBearingAt(pts, lat, lng, hd = null, maxOff = 120) {
  if (!pts || pts.length < 2) return null;
  const cosLat = Math.cos((lat * Math.PI) / 180);
  const segs = [];
  let bestD = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const ax = (pts[i][1] - lng) * M_PER_DEG_LNG * cosLat, ay = (pts[i][0] - lat) * M_PER_DEG_LAT;
    const dx = (pts[i + 1][1] - lng) * M_PER_DEG_LNG * cosLat - ax, dy = (pts[i + 1][0] - lat) * M_PER_DEG_LAT - ay;
    const len2 = dx * dx + dy * dy;
    if (len2 < 1) continue;   // body na sobě (pod metr): směr nemá smysl
    const t = Math.max(0, Math.min(1, (-ax * dx - ay * dy) / len2));
    const d = Math.hypot(ax + t * dx, ay + t * dy);
    if (d > maxOff) continue;
    segs.push({ d, i });
    if (d < bestD) bestD = d;
  }
  if (!segs.length) return null;
  const brg = (i) => bearing(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
  if (hd == null) return brg(segs.find((x) => x.d === bestD).i);
  // ze stejně blízkých úseků (do 25 m od nejbližšího) ten ve směru jízdy; trasa proti skutečnému pohybu (špatně
  // přiřazený spoj) se nebere, jako DIR_MISMATCH_DOT v appce (~100°)
  let best = null, bestA = Infinity;
  for (const x of segs) {
    if (x.d > bestD + 25) continue;
    const b = brg(x.i), a = angleDiff(b, hd);
    if (a < bestA) { bestA = a; best = b; }
  }
  return bestA <= 100 ? best : null;
}

export async function fetchVehicles() {
  const res = await fetch(`${CONFIG.API_BASE}/api/vehicles`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export const vehicleUid = (v) => v.uid || (v.id ? `v${v.id}` : `p${v.lat.toFixed(4)},${v.lng.toFixed(4)}`);

export function sourceStatusParts(sources = []) {
  const active = sources.filter((s) => s.vehicles > 0 && s.health !== 'down');
  return active.length
    ? active.map((s) => ({ name: s.name, stale: s.health === 'stale' }))
    : [{ name: t('source.none'), stale: true }];
}

/** Vzdálenost bodu od začátku lomené čáry spoje (m) podél trasy. */
export function progressAlong(poly, lat, lng) {
  if (poly.pts.length < 2) return null;
  const cosLat = Math.cos((lat * Math.PI) / 180);
  let bestD = Infinity, bestPos = 0;
  for (let i = 0; i < poly.pts.length - 1; i++) {
    const ax = (poly.pts[i][1] - lng) * M_PER_DEG_LNG * cosLat, ay = (poly.pts[i][0] - lat) * M_PER_DEG_LAT;
    const dx = (poly.pts[i + 1][1] - lng) * M_PER_DEG_LNG * cosLat - ax, dy = (poly.pts[i + 1][0] - lat) * M_PER_DEG_LAT - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, (-ax * dx - ay * dy) / len2));
    const d = Math.hypot(ax + t * dx, ay + t * dy);
    if (d < bestD) { bestD = d; bestPos = poly.cum[i] + t * (poly.cum[i + 1] - poly.cum[i]); }
  }
  return { pos: bestPos, off: bestD };
}

export class LiveTracker {
  constructor(tt) {
    this.tt = tt;
    this.polys = new Map();
    this.byTrip = new Map(); // "cis:trip" nebo číslo vlaku → vozidlo (pro zpoždění ve výsledcích)
    this.vehicles = [];
    this.matchCache = new Map();   // uid → { at, line, tid } (párování podle polohy je dražší, drží se chvíli)
    this.motion = new Map();       // uid → { pts, heading, trail, seen }: historie poloh pro směr jízdy
    this.sticky = new Map();       // uid → { tid, line, at }: spoj přiřazený podle polohy se drží (jinak by se odhad mohl při každém dotazu změnit)
    this.shapes = null;            // ShapeStore (app.js): přesné tvary tras pro směr šipky
  }

  /**
   * Směr šipky na mapě (jako VehicleMotion.updateDir v appce): tečna přesného tvaru trasy spoje v místě vozu, funguje
   * hned, i když vůz stojí a zdroj azimut nedává (DPMÚL); jinak azimut ze zdroje / z pohybu; jinak spojnice zastávek
   * spoje. Tvar se načítá na pozadí, do té doby (a u spojů bez tvaru) se bere zbytek.
   */
  directionOf(v) {
    const hd = travelHeading(v);
    const t = v._tid ? this.tt.trips[v._tid] : null;
    if (t && v.state !== 255) {
      if (t.shp && this.shapes) {
        const c = this.shapes._cache;
        if (c.has(t.shp)) {
          const b = routeBearingAt(c.get(t.shp), v.lat, v.lng, hd);
          if (b != null) return b;
        } else this.shapes.points(t.shp).catch(() => {});   // načte se do příští dávky poloh
      }
      if (hd != null) return hd;
      return routeBearingAt(this.poly(v._tid).pts, v.lat, v.lng, null, 300);
    }
    return hd;
  }

  lineIndex() {
    if (!this._lineIndex) {
      this._lineIndex = new Map();
      const tt = this.tt;
      for (let tid = 1; tid < tt.trips.length; tid++) {
        const k = normLine(tt.trips[tid].line);
        (this._lineIndex.get(k) || this._lineIndex.set(k, []).get(k)).push(tid);
      }
    }
    return this._lineIndex;
  }

  /**
   * Sleduje pohyb vozu: v.moveHeading = směr z posledního pohybu (lokálně, ne tětiva přes zatáčku) a v.trail =
   * [lat, lng] bodu aspoň ~20 m za vozem, z něhož se pozná směr po trase spoje.
   */
  trackMotion(v, nowMs = Date.now()) {
    const uid = v.uid || vehicleUid(v);
    let st = this.motion.get(uid);
    if (!st) { st = { pts: [], heading: null, trail: null, seen: 0, movedAt: 0 }; this.motion.set(uid, st); }
    st.seen = nowMs;
    const d = (p) => distanceM(p[0], p[1], v.lat, v.lng);
    if (st.pts.length && d(st.pts[st.pts.length - 1]) > TRACK_JUMP_M) { st.pts = []; st.heading = null; st.trail = null; }
    if (!st.pts.length || d(st.pts[st.pts.length - 1]) >= TRACK_STEP_M) {
      if (st.pts.length) st.movedAt = nowMs;
      st.pts.push([v.lat, v.lng]);
      if (st.pts.length > TRACK_POINTS) st.pts.shift();
    }
    let anchor = null;
    for (let i = st.pts.length - 1; i >= 0; i--) if (d(st.pts[i]) >= TRACK_MIN_MOVE_M) { anchor = st.pts[i]; break; }
    if (anchor) {
      st.heading = bearing(anchor[0], anchor[1], v.lat, v.lng) || 0.1;   // přesně 0 by se bralo jako „neznámý“
      st.trail = anchor;
    } else if (st.trail && d(st.trail) > TRACK_KEEP_M) st.trail = null;
    v.moveHeading = st.heading;
    v.trail = st.trail;
    v.movedAt = st.movedAt;
  }

  /** Spoj, který byl vozu naposledy přiřazen podle polohy (stejná linka, ne starší než 10 min). */
  stickyTid(v, nowMs = Date.now()) {
    const s = this.sticky.get(v.uid || vehicleUid(v));
    return s && s.line === v.line && nowMs - s.at < STICKY_MS ? s.tid : null;
  }

  /**
   * Spoj vozidla podle linky, polohy na úseku mezi zastávkami, času (po odečtení zpoždění), směru jízdy a cíle.
   * Pro zdroje bez čísla spoje (DPMÚL), jako TripLocator.matchByPosition v appce.
   */
  matchByPosition(v, now = pragueNow()) {
    const prefer = this.stickyTid(v);
    const best = this._matchByPosition(v, now, prefer);
    if (best != null) {
      if (this.sticky.size > STICKY_MAX) this.sticky.clear();
      this.sticky.set(v.uid || vehicleUid(v), { tid: best, line: v.line, at: Date.now() });
    }
    return best;
  }

  _matchByPosition(v, now, prefer) {
    const tt = this.tt;
    const ids = this.lineIndex().get(normLine(v.line));
    if (!ids) return null;
    const wanted = foldText(v.dest || '');
    const maxDist = 700;
    const k = Math.cos((v.lat * Math.PI) / 180) * M_PER_DEG_LNG;
    const px = v.lng * k, py = v.lat * M_PER_DEG_LAT;
    let best = null, bestScore = SCORE_LIMIT;
    for (let back = 0; back <= 1; back++) {
      const day = back ? addDays(now.day, -1) : now.day;
      const rel = now.sec + back * 86400 - (v.delay || 0) * 60;
      const active = tt.activeSvcs(day);
      for (const tid of ids) {
        const t = tt.trips[tid];
        if (!active.has(t.svc) || rel < t.t0 - 900 || rel > t.t1 + 900) continue;
        let score = Infinity, legHeading = NaN, prev = -1;
        for (let j = 0; j < t.stops.length; j++) {
          const b = tt.stops[t.stops[j]];
          if (!b.hasCoords) continue;
          const i = prev; prev = j;
          if (i < 0) continue;
          const a = tt.stops[t.stops[i]];
          const ax = a.lng * k, ay = a.lat * M_PER_DEG_LAT;
          const dx = b.lng * k - ax, dy = b.lat * M_PER_DEG_LAT - ay;
          const len2 = dx * dx + dy * dy;
          const f = len2 < 1e-9 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
          const d = Math.hypot(px - ax - dx * f, py - ay - dy * f);
          if (d > maxDist) continue;
          const tm = t.dep[i] + (t.arr[j] - t.dep[i]) * f;
          const cost = d + 0.5 * Math.abs(tm - rel);
          if (cost < score) { score = cost; legHeading = bearing(a.lat, a.lng, b.lat, b.lng); }
        }
        if (score === Infinity) continue;
        const h = foldText(t.head);
        if (wanted && h) { if (h.includes(wanted) || wanted.includes(h)) score -= 250; else continue; }
        // směr jízdy: nejdřív podle postupu po trase spoje (nezávisí na zatáčkách, protisměrný spoj má postup opačný);
        // úhel úsečky mezi zastávkami se od skutečného směru v oblouku liší o 90° i víc, proto je to jen penalizace
        let dirKnown = false;
        if (v.trail && distanceM(v.trail[0], v.trail[1], v.lat, v.lng) >= MIN_TRAIL_M) {
          const poly = this.poly(tid);
          const a0 = progressAlong(poly, v.trail[0], v.trail[1]), a1 = progressAlong(poly, v.lat, v.lng);
          if (a0 && a1) {
            const moved = a1.pos - a0.pos;
            if (moved < -PROGRESS_EPS_M) { score += WRONG_DIRECTION_PENALTY; dirKnown = true; }
            else if (moved > PROGRESS_EPS_M) { score -= RIGHT_DIRECTION_BONUS; dirKnown = true; }
          }
        }
        const hd = travelHeading(v);
        if (!dirKnown && hd != null && !Number.isNaN(legHeading) && angleDiff(hd, legHeading) > 90) score += HEADING_MISMATCH_PENALTY;
        if (tid === prefer) score -= STICKY_BONUS;
        if (score < bestScore) { bestScore = score; best = tid; }
      }
    }
    return best;
  }

  poly(tid) {
    let p = this.polys.get(tid);
    if (!p) { p = this.tt.tripPolyline(tid); this.polys.set(tid, p); }
    return p;
  }

  /** Najde spoj vozidla v jízdním řádu (přesně podle čísla, jinak podle polohy na lince). */
  matchTrip(v, now = pragueNow()) {
    const tt = this.tt;
    if (v._tid) return { tid: v._tid, exact: !!v._exact };
    const exact = v.train ? tt.findTrainTripId(v.cis) : tt.findTripId(v.cis, v.trip);
    if (exact) return { tid: exact, exact: true };
    const variant = v.train ? this.variantTrip(v) : null;
    if (variant) return { tid: variant, exact: false };
    // odhad podle polohy: stejné přiřazení jako na mapě (drží se), jinak by trasa po kliknutí mohla být jiná
    const byPos = !v.train ? this.matchByPosition(v, now) : null;
    if (byPos) return { tid: byPos, exact: false };
    const near = tt.nearestOnLine(v.line, v.lat, v.lng, now);
    return near ? { tid: near, exact: false } : null;
  }

  /** Varianta vlaku (R 101322), která v jízdním řádu není: spoj původního čísla (1322), když dnes jede. */
  variantTrip(v) {
    const base = baseTrainNo(v.cis);
    return base ? this.tt.findTrainTripId(base) : null;
  }

  /**
   * Spáruje vůz s jízdním řádem (jako TripEnricher v Androidu): vlak podle čísla vlaku, autobus podle čísla spoje.
   * Linka ze spoje (S1, R22, U5…) nahradí surové označení zdroje ("Os 6805"); bez shody zůstane původní.
   */
  enrich(v) {
    const tt = this.tt;
    const tid = v.train ? tt.findTrainTripId(v.cis) : v.cis && v.cis !== '000000' && v.trip ? tt.findTripId(v.cis, v.trip) : null;
    if (!tid) {
      // vlak mimo oblast jízdního řádu webu: linka aspoň z tabulky čísel vlaků
      const line = v.train && tt.trainLine(v.cis);
      if (line) v.line = line;
      return v;
    }
    const line = tt.trips[tid].line;
    if (line && line.trim() && line !== '?') v.line = line.trim();
    return v;
  }

  /** Přepočítá index zpoždění pro výsledky hledání (a doplní vozům linku z jízdního řádu). */
  update(vehicles) {
    this.byTrip.clear();
    this.vehicles = vehicles;
    const nowMs0 = Date.now();
    for (const v of vehicles) { this.trackMotion(v, nowMs0); this.enrich(v); }
    if (this.motion.size > 3000) for (const [k, s] of this.motion) if (nowMs0 - s.seen > 10 * 60_000) this.motion.delete(k);
    // spoj vozidla (_tid): přesně podle čísla spoje / vlaku, jinak (DPMÚL) podle polohy v oblasti jízdního řádu webu
    const tt = this.tt, now = pragueNow(), nowMs = Date.now();
    for (const v of vehicles) {
      v._tid = null; v._exact = false;
      const exact = v.train ? tt.findTrainTripId(v.cis) : v.cis && v.cis !== '000000' && v.trip ? tt.findTripId(v.cis, v.trip) : null;
      if (exact) { v._tid = exact; v._exact = true; continue; }
      if (v.train) { v._tid = this.variantTrip(v); continue; }
      if (v.lat < REGION.s || v.lat > REGION.n || v.lng < REGION.w || v.lng > REGION.e) continue;
      const key = [v.line, v.lat.toFixed(3), v.lng.toFixed(3), Math.round(v.delay || 0), foldText(v.dest || ''), travelHeading(v) != null ? Math.round(travelHeading(v) / 15) : null].join('|');
      const c = this.matchCache.get(v.uid);
      if (c && c.key === key && nowMs - c.at < MATCH_TTL_MS) { v._tid = c.tid; continue; }
      v._tid = this.matchByPosition(v, now);
      this.matchCache.set(v.uid, { at: nowMs, key, tid: v._tid });
    }
    if (this.matchCache.size > 3000) this.matchCache.clear();
    // druh linky (trolejbus, tramvaj…) ze serveru pro barvy odjezdů a tras z jízdního řádu (line-kinds.js)
    // (po snímcích: ojedinělý vůz jiného druhu linku nepřepíše, opakovaně jen autobusy ji odnaučí; neaktuální vozy ne)
    const kindsBatch = new LineKindBatch();
    for (const v of vehicles) {
      if (!v._tid || !v.mode || v.state === 255) continue;
      const trip = tt.trips[v._tid];
      if (trip && (v._exact || normLine(v.line) === normLine(trip.line))) kindsBatch.add(trip.agency, trip.line, v.mode);
    }
    applyLineKindBatch(kindsBatch);
    // vůz stojící v točně (žlutý obrys na mapě); čas se posouvá, takže se počítá s každou dávkou
    const atTerm = (v, radius) => {
      const l = v._tid && v.state !== 255 ? this.layover(v, v._tid, now, radius) : null;
      return !!l && (l.kind === 'start' || l.kind === 'end');
    };
    const marked = [], queue = [];
    for (const v of vehicles) {
      v.dirHeading = this.directionOf(v);
      v.atTerminus = atTerm(v, TERMINUS_MARK_RADIUS_M);
      if (v.atTerminus) marked.push(v);
    }
    // fronta za žlutým vozem (i řetězem)
    if (marked.length) {
      // ve frontě: v točně podle jízdního řádu, nebo prostě stojí (spoj z JŘ nesedí: přiřazený další spoj, jiný čas)
      const still = (v) => v.state !== 255 && (!v.movedAt || nowMs0 - v.movedAt > TERMINUS_STILL_MS);
      for (const v of vehicles) if (!v.atTerminus && (still(v) || atTerm(v))) queue.push(v);
      for (let changed = true; changed && queue.length;) {
        changed = false;
        for (let i = queue.length - 1; i >= 0; i--) {
          const v = queue[i];
          if (marked.some((m) => distanceM(v.lat, v.lng, m.lat, m.lng) <= TERMINUS_QUEUE_GAP_M)) {
            v.atTerminus = true; marked.push(v); queue.splice(i, 1); changed = true;
          }
        }
      }
    }
    for (const v of vehicles) {
      if (v.train) { if (v.cis) this.byTrip.set(`train:${v.cis.replace(/^0+/, '')}`, v); }
      else if (v.cis !== '000000' && v.trip) this.byTrip.set(`${v.cis}:${v.trip}`, v);
    }
  }

  /**
   * Živé vozidlo pro spoj z výsledků hledání (tlačítko Mapa), jako findVehicle v appce:
   * 1) vozy spárované s prvním spojem cesty (přesně nebo podle polohy), z nich ten nejvěrohodnější,
   * 2) když odjezd není v minulosti a je do 30 min: nejbližší vůz stejné linky před nástupní zastávkou správným směrem.
   * @returns {{ v: object, approximate: boolean } | null}
   */
  vehicleForJourney(d, now = pragueNow()) {
    const tt = this.tt;
    const ride = d.rides?.[0];
    if (!ride) return null;
    const t = tt.trips[ride.tid];
    const depIn = ride.dep + dayDiff(now.day, d.day) * 86400 - now.sec;   // s do odjezdu z nástupní zastávky
    const live = this.vehicles.filter((v) => v.state !== 255);
    const poly = this.poly(ride.tid);
    const boardI = poly.idx.indexOf(t.stops.indexOf(ride.from));
    const boardPos = boardI >= 0 ? poly.cum[boardI] : null;
    const key = t.isTrain ? `train:${t.num}` : t.cis ? `${t.cis}:${t.num}` : null;

    // 1) vozy tohoto spoje
    const cands = live.filter((v) => v._tid === ride.tid || (key && (v.train ? `train:${String(v.cis).replace(/^0+/, '')}` : `${v.cis}:${v.trip}`) === key));
    let best = null, bestScore = Infinity;
    for (const v of cands) {
      let score = v._exact ? 0 : 500;
      score += Math.min(v.ageSec || 0, 600) / 2;
      const pr = progressAlong(poly, v.lat, v.lng);
      if (pr) {
        score += Math.min(pr.off, 2000);
        // vůz, který měl podle odjezdu (+ zpoždění) dávno odjet, ale stojí pořád před nástupní zastávkou (točna)
        const shouldHaveLeft = -depIn - Math.max(v.delay || 0, 0) * 60 > 120;
        if (boardPos != null && shouldHaveLeft && boardPos - pr.pos > 200) score += IMPLAUSIBLE;
      }
      if (score < bestScore) { bestScore = score; best = v; }
    }
    if (best && bestScore < IMPLAUSIBLE) return { v: best, approximate: false };

    // 2) odhad: jen pro odjezd v nejbližších 30 min (minulé ani vzdálené nemá smysl tipovat)
    if (depIn < 0 || depIn > 30 * 60 || boardPos == null || poly.pts.length < 2) return null;
    const wanted = foldText(t.head);
    let near = null, nearGap = Infinity;
    for (const v of live) {
      if (normLine(v.line) !== normLine(t.line)) continue;
      const pr = progressAlong(poly, v.lat, v.lng);
      if (!pr || pr.off > MAX_ROUTE_OFF_M || pr.pos > boardPos) continue;
      const vd = foldText(v.dest || '');
      if (wanted && vd && !wanted.includes(vd) && !vd.includes(wanted)) continue;
      // směr jízdy jako při párování: azimut DPMÚL míří k zastávce, ne po směru jízdy (travelHeading ho nebere)
      const vh = travelHeading(v);
      if (vh != null) {
        const k = poly.cum.findIndex((c) => c >= pr.pos);
        const i0 = Math.max(0, (k < 0 ? poly.pts.length - 1 : k) - 1), i1 = Math.min(poly.pts.length - 1, i0 + 1);
        if (i1 > i0 && angleDiff(bearing(poly.pts[i0][0], poly.pts[i0][1], poly.pts[i1][0], poly.pts[i1][1]), vh) > MAX_HEADING_DIFF) continue;
      }
      const gap = boardPos - pr.pos;
      if (gap <= MAX_APPROACH_M && gap < nearGap) { nearGap = gap; near = v; }
    }
    return near ? { v: near, approximate: true } : null;
  }

  /** Stání vozu v točně podle spoje [tid] z jízdního řádu webu (viz detectLayover). */
  layover(v, tid, now = pragueNow(), radiusM = undefined) {
    const tt = this.tt, t = tt.trips[tid];
    if (!t || !t.stops.length) return null;
    const n = t.stops.length;
    const s0 = tt.stops[t.stops[0]], sN = tt.stops[t.stops[n - 1]];
    const pt = (s, time) => ({ t: time, lat: s?.hasCoords ? s.lat : 0, lng: s?.hasCoords ? s.lng : 0, name: s ? prettyName(s.name) : null });
    const l = detectLayover(v, pt(s0, t.dep[0]), pt(sN, t.arr[n - 1]), isDayShift(v, t.t0, t.t1, now), now, undefined, radiusM);
    // jízdní řád říká „ještě nevyjel“, ale vůz už jede po trase spoje: vyjel (dřív, nebo zdroj hlásí špatné zpoždění)
    if (l && l.kind !== 'end' && departedAlong(v, this.poly(tid))) return null;
    return l;
  }

  /** Živé vozidlo, které jede daný spoj (nebo undefined). */
  forTrip(tid) {
    const t = this.tt.trips[tid];
    return t.isTrain ? this.byTrip.get(`train:${t.num}`) : t.cis ? this.byTrip.get(`${t.cis}:${t.num}`) : undefined;
  }

  /**
   * Podrobnosti ze serverového dohledání (vozidla mimo oblast jízdního řádu webu, např. Praha).
   * r = { line, head, agency, isTrain, stops: [[název, lat, lng, příjezd, odjezd]], route: [[lat, lng]] | null }
   */
  detailFromRemote(v, r) {
    const stops = r.stops.map(([name, lat, lng, arr, dep], i) => ({ id: i, name: prettyName(name), lat, lng, arr, dep, has: !!(lat || lng) }));
    const pts = [], idx = [];
    stops.forEach((s, i) => { if (s.has) { pts.push([s.lat, s.lng]); idx.push(i); } });
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + distanceM(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]));
    const poly = { pts, idx, cum };
    const pr = progressAlong(poly, v.lat, v.lng);
    let nextIdx = null;
    if (pr && pr.off < 1500) {
      const k = cum.findIndex((c) => c >= pr.pos - 40);
      nextIdx = idx[k < 0 ? idx.length - 1 : k];
    }
    const s0 = stops[0], sN = stops[stops.length - 1];
    const now = pragueNow();
    const layover = stops.length >= 2
      ? detectLayover(v, { t: s0.dep ?? s0.arr, lat: s0.lat, lng: s0.lng, name: s0.name }, { t: sN.arr, lat: sN.lat, lng: sN.lng, name: sN.name },
        isDayShift(v, s0.dep ?? s0.arr, sN.arr, now), now)
      : null;
    return {
      layover,
      trip: { line: r.line, head: r.head, agency: r.agency, isTrain: r.isTrain, remote: true },
      tid: null, exact: false,
      terminal: stops.length ? stops[stops.length - 1].name : null,
      next: nextIdx != null ? stops[nextIdx].name : null,
      route: pts, shape: r.route && r.route.length >= 2 ? r.route : null,
      stops, nextIdx,
    };
  }

  /** Podrobnosti o vozidle: spoj, příští a konečná zastávka, zbývající zastávky. */
  detail(v) {
    const m = this.matchTrip(v);
    if (!m) return { trip: null };
    const tt = this.tt, t = tt.trips[m.tid];
    const name = (sid) => prettyName(tt.stops[sid].name);
    const poly = this.poly(m.tid);
    const pr = progressAlong(poly, v.lat, v.lng);
    let nextIdx = null;
    if (pr && pr.off < 600) {
      const k = poly.cum.findIndex((c) => c >= pr.pos - 40);
      nextIdx = poly.idx[k < 0 ? poly.idx.length - 1 : k];
    }
    return {
      layover: this.layover(v, m.tid),
      trip: t, tid: m.tid, exact: m.exact,
      terminal: name(t.stops[t.stops.length - 1]),
      next: nextIdx != null ? name(t.stops[nextIdx]) : null,
      route: poly.pts,
      stops: Array.from(t.stops, (sid, i) => ({ id: sid, name: name(sid), lat: tt.stops[sid].lat, lng: tt.stops[sid].lng, arr: t.arr[i], dep: t.dep[i], has: tt.stops[sid].hasCoords })),
      nextIdx,
    };
  }
}

export { distanceM };
