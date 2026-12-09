// Druh dopravy linek, který jízdní řád nemá (trolejbus, tramvaj mimo Prahu jsou v GTFS „autobus“). Server u živých
// vozů posílá `mode`; jakmile se vůz spáruje se spojem, zapamatuje se druh pro dvojici dopravce + linka a odjezdy,
// výsledky i trasy z jízdního řádu pak mají správnou barvu (port LineKinds.kt z appky). Vozy na mapě berou druh
// přímo ze serveru, tohle je jen pro jízdní řád.
//
// Jeden autobus na trolejbusové lince (výluka) druh nepřepíše; teprve když v několika snímcích za sebou jezdí na lince
// jen autobusy bez jediného vozu jiného druhu (předchozí chyba, ojedinělý parciální trolejbus na autobusové lince),
// zapamatovaný druh se zruší. Naopak ojedinělý trolejbus mezi autobusy na stejné lince se vůbec nenaučí.
import { store } from './store.js';

const LEARNABLE = new Set(['trolleybus', 'tram', 'metro', 'ferry', 'funicular']);
const BUS = 'bus';
/** Kolik po sobě jdoucích snímků jen s autobusy (bez vozu jiného druhu) zruší zapamatovaný druh. */
export const UNLEARN_STREAK = 5;
// Starší verze se mohly natrvalo zaseknout na chybném druhu (např. bus linka 83 jako trolejbus): jednou se smažou.
const VERSION = 2;

let kinds = null;     // klíč → druh
let strikes = null;   // klíč → počet snímků za sebou jen s autobusy

const key = (agency, line) => `${String(agency ?? '').trim()}|${String(line ?? '').trim().toUpperCase()}`;
const valid = (agency, line, mode) => !!agency && !!String(line ?? '').trim() && line !== '?' && (mode === BUS || LEARNABLE.has(mode));

function load() {
  if (kinds) return;
  const map = (k) => { const o = store.get(k, {}); return new Map(Object.entries(o && typeof o === 'object' ? o : {})); };
  if (store.get('lineKindsV', 1) < VERSION) {
    kinds = new Map(); strikes = new Map();
    persist();
    return;
  }
  kinds = map('lineKinds');
  strikes = map('lineKindStreaks');
  for (const k of strikes.keys()) if (!kinds.has(k)) strikes.delete(k);
}

function persist() {
  store.set('lineKinds', Object.fromEntries(kinds));
  store.set('lineKindStreaks', Object.fromEntries(strikes));
  store.set('lineKindsV', VERSION);
}

/** Další snímek jen s autobusy na lince se zapamatovaným druhem; po UNLEARN_STREAK se druh zapomene. */
function busStrike(k) {
  const next = (strikes.get(k) || 0) + 1;
  if (next >= UNLEARN_STREAK) { kinds.delete(k); strikes.delete(k); } else strikes.set(k, next);
  return true;
}

/** Druh linky ze živých dat, null = nezjištěno. */
export function lineKind(agency, line) {
  load();
  return kinds.size ? kinds.get(key(agency, line)) ?? null : null;
}

/** Jeden vůz (mimo dávku). */
export function learnLineKind(agency, line, mode) {
  if (!valid(agency, line, mode)) return;
  load();
  const k = key(agency, line);
  let changed;
  if (LEARNABLE.has(mode)) {
    changed = kinds.get(k) !== mode || strikes.has(k);
    kinds.set(k, mode); strikes.delete(k);
  } else changed = kinds.has(k) && busStrike(k);
  if (changed) persist();
}

/** Druhy vozů jednoho snímku poloh (počty podle linky), zpracují se naráz v applyLineKindBatch. */
export class LineKindBatch {
  constructor() { this.counts = new Map(); }
  add(agency, line, mode) {
    if (!valid(agency, line, mode)) return;
    const k = key(agency, line);
    let m = this.counts.get(k);
    if (!m) this.counts.set(k, (m = new Map()));
    m.set(mode, (m.get(mode) || 0) + 1);
  }
}

function applyCounts(k, counts) {
  const busCount = counts.get(BUS) || 0;
  let mode = null, count = 0;
  for (const [md, n] of counts) if (LEARNABLE.has(md) && n > count) { mode = md; count = n; }
  if (mode) {
    const cur = kinds.get(k);
    if (cur == null) {
      // ojedinělý vůz jiného druhu na autobusové lince (trolejbus mezi autobusy) ji nepřepíše
      if (count < busCount) return false;
      kinds.set(k, mode); strikes.delete(k);
      return true;
    }
    if (cur === mode) return strikes.delete(k);
    if (count >= busCount && count > (counts.get(cur) || 0)) { kinds.set(k, mode); strikes.delete(k); return true; }
    return false;
  }
  return busCount > 0 && kinds.has(k) ? busStrike(k) : false;
}

export function applyLineKindBatch(batch) {
  if (!batch.counts.size) return;
  load();
  let changed = false;
  for (const [k, counts] of batch.counts) if (applyCounts(k, counts)) changed = true;
  if (changed) persist();
}

/** Jen pro testy. */
export function resetLineKinds() { kinds = new Map(); strikes = new Map(); }
