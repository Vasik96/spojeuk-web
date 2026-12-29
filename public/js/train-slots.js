// Stojící vlaky u zastávky, které leží (skoro) na sobě, dostanou místa za sebou po své trati. Stejná logika jako
// TrainSlots.kt v appce. Posouvá se poloha, kterou dostane mapa, takže nezávisí na zoomu, záběru ani vybraném voze.
import { Path, locateStops } from './shapes.js';

export const SLOT_GAP_M = 35;     // rozestup: od přiblížení na nádraží jsou štítky vedle sebe
const STOP_REACH_M = 400;         // „u zastávky“: takhle daleko po trati
const MOVE_M = 30;                // o tolik se poloha musí změnit, aby se vlak bral jako jedoucí…
const MOVE_HOLD_MS = 30_000;      // …a takhle dlouho se tak bere
const MAX_STEPS = 30;
const ROUTE_WAIT_MS = 2000;
const M_PER_DEG = 111_320;
const K = Math.cos((50.3 * Math.PI) / 180);   // jedna projekce pro celé Česko: chyba měřítka pár procent

const byKey = (a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);

export class TrainSlots {
  constructor() { this.seen = new Map(); this.slots = new Map(); this.tracks = new Map(); }

  /** Skupiny stojících vlaků, kterým je potřeba přidělit místa: blíž než rozestup, nebo už místo mají. */
  groups(trains, now) {
    const alive = new Set();
    for (const t of trains) {
      alive.add(t.key);
      let s = this.seen.get(t.key);
      if (!s) { s = { x: t.x, y: t.y, movedAt: -Infinity }; this.seen.set(t.key, s); }
      if (Math.hypot(t.x - s.x, t.y - s.y) > MOVE_M) { s.x = t.x; s.y = t.y; s.movedAt = now; }
    }
    for (const k of this.seen.keys()) if (!alive.has(k)) this.seen.delete(k);
    const still = trains.filter((t) => now - this.seen.get(t.key).movedAt >= MOVE_HOLD_MS).sort(byKey);
    const parent = still.map((_, i) => i);
    const find = (i) => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
    for (let i = 0; i < still.length; i++) {
      for (let j = 0; j < i; j++) {
        if (Math.hypot(still[i].x - still[j].x, still[i].y - still[j].y) < SLOT_GAP_M) parent[find(i)] = find(j);
      }
    }
    const out = new Map();
    still.forEach((t, i) => { const r = find(i); if (out.has(r)) out.get(r).push(t); else out.set(r, [t]); });
    return [...out.values()].filter((g) => g.length > 1 || this.slots.has(g[0].key));
  }

  /**
   * Přidělí místa: Map klíč → { along, dx, dy } (metry). [track](klíč) = vlastní trasa vlaku
   * { length, project(x, y), at(s), nearStop(s, reach) } nebo null (půjčí si trasu vlaku ze skupiny).
   */
  place(groups, track) {
    const out = new Map();
    const placed = [];
    const has = (t) => (this.slots.has(t.key) ? 0 : 1);   // kdo už místo má, je na řadě první
    const ordered = groups.map((g) => [...g].sort((a, b) => has(a) - has(b) || byKey(a, b)))
      .sort((a, b) => has(a[0]) - has(b[0]) || byKey(a[0], b[0]));
    for (const g of ordered) {
      for (const t of g) {
        let line = track(t.key);
        let s = line ? line.project(t.x, t.y) : null;
        if (s == null) {
          line = null;
          for (const o of g) {
            const other = track(o.key);
            const q = other ? other.project(t.x, t.y) : null;
            if (q != null) { line = other; s = q; break; }
          }
        }
        if (!line || !line.nearStop(s, STOP_REACH_M)) { placed.push([t.x, t.y]); continue; }
        const base = line.at(s);
        const slot = (d) => { const p = line.at(s + d); return { along: d, dx: p[0] - base[0], dy: p[1] - base[1] }; };
        const free = (c) => placed.every((p) => Math.hypot(p[0] - t.x - c.dx, p[1] - t.y - c.dy) >= SLOT_GAP_M * 0.9);
        let chosen = this.slots.has(t.key) ? slot(this.slots.get(t.key).along) : null;
        if (chosen && !free(chosen)) chosen = null;
        if (!chosen && free(slot(0))) chosen = slot(0);
        for (let i = 1; !chosen && i <= MAX_STEPS; i++) {
          for (const d of [-i * SLOT_GAP_M, i * SLOT_GAP_M]) {   // přednost dozadu
            if (chosen || s + d < 0 || s + d > line.length) continue;
            const c = slot(d);
            if (free(c)) chosen = c;
          }
        }
        chosen = chosen || slot(0);
        out.set(t.key, chosen);
        placed.push([t.x + chosen.dx, t.y + chosen.dy]);
      }
    }
    this.slots = out;
    return out;
  }

  /** Trasa spoje vlaku: tvar, bez tvaru spojnice zastávek; null = spoj není v jízdním řádu / tvar se nenačetl. */
  async _track(v, live) {
    const tid = v._tid, trip = tid ? live.tt.trips[tid] : null;
    if (!trip) return null;
    const known = this.tracks.get(tid);
    if (known) return known;
    const stops = live.poly(tid).pts;
    const pts = trip.shp ? await live.shapes.points(trip.shp) : stops;
    if (!pts || pts.length < 2) return null;
    const track = makeTrack(pts, stops);
    this.tracks.set(tid, track);
    return track;
  }

  /** Posuny poloh pro mapu: Map uid → [dLat, dLng]; vozy, které se neposouvají, chybí. */
  async offsets(vehicles, live, now) {
    const trains = new Map();
    for (const v of vehicles) if (v.train) trains.set(v.uid, v);
    const groups = this.groups(
      [...trains].map(([key, v]) => ({ key, x: v.lng * M_PER_DEG * K, y: v.lat * M_PER_DEG })), now);
    // na trasy se chvíli počká, ať se vlaky objeví rovnou rozestavené; co se nestihne, doplní další dávka
    const tracks = new Map();
    let timer;
    await Promise.race([
      Promise.all(groups.flat().map(async (t) => {
        try {
          const tr = await this._track(trains.get(t.key), live);
          if (tr) tracks.set(t.key, tr);
        } catch { /* bez trasy */ }
      })),
      new Promise((done) => { timer = setTimeout(done, ROUTE_WAIT_MS); }),
    ]);
    clearTimeout(timer);
    const out = new Map();
    for (const [key, s] of this.place(groups, (k) => tracks.get(k) || null)) {
      if (s.dx || s.dy) out.set(key, [s.dy / M_PER_DEG, s.dx / (M_PER_DEG * K)]);
    }
    return out;
  }
}

/** Trať v metrech společné projekce nad [pts] = [[lat, lng], …]; [stops] = zastávky spoje. */
export function makeTrack(pts, stops) {
  const path = new Path(pts);
  const stopAt = locateStops(path, stops).filter((s) => !Number.isNaN(s));
  return {
    length: path.length,
    project(x, y) {
      let best = null;
      for (const c of path.candidates(y / M_PER_DEG, x / (M_PER_DEG * K), 150)) if (!best || c[1] < best[1]) best = c;
      return best ? best[0] : null;
    },
    at(s) { const p = path.pointAt(s); return [p[1] * M_PER_DEG * K, p[0] * M_PER_DEG]; },
    nearStop(s, reach) { return stopAt.some((q) => Math.abs(q - s) <= reach); },
  };
}
