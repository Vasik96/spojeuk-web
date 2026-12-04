// Chytré napovídání zastávek, stejně jako v appce (StopPicker.getStopMatches). Řazení: 1. podle používání,
// 2. podle vzdálenosti od uživatele (stačí přibližná poloha), mimo region nebo bez polohy od středu Ústí,
// 3. začátek slova, 4. název.
import { foldText, distanceM } from './util.js';

/** Střed Ústí nad Labem: výchozí bod řazení bez polohy (jako UstiCenter v appce). */
export const USTI_CENTER = { lat: 50.6606, lng: 14.0323 };

/** Poloha v regionu (jako v appce); jinak se řadí od Ústí, ne třeba od Prahy podle IP adresy. */
const inRegion = (l) => !!l && l.lat >= 50.35 && l.lat <= 50.95 && l.lng >= 13.55 && l.lng <= 14.60;

/**
 * @param {{place:string,norm:string,words:string[],lat:number,lng:number,hasCoords:boolean}[]} index
 * @param {string} query
 * [loc] = přesná poloha (vzdálenost se ukazuje u návrhu), [approxLoc] = i přibližná (jen pro řazení).
 * @param {{usage?:Record<string,number>, loc?:{lat:number,lng:number}|null, approxLoc?:{lat:number,lng:number}|null, limit?:number}} opts
 */
export function suggest(index, query, { usage = {}, loc = null, approxLoc = null, limit = 8 } = {}) {
  const q = foldText(query).trim();
  const words = q.split(/[\s,.\-/]+/).filter(Boolean);
  const dist = (p) => (loc && p.hasCoords ? distanceM(loc.lat, loc.lng, p.lat, p.lng) : Infinity);
  const origin = inRegion(loc) ? loc : inRegion(approxLoc) ? approxLoc : USTI_CENTER;
  const rankDist = (p) => (p.hasCoords ? distanceM(origin.lat, origin.lng, p.lat, p.lng) : Infinity);

  let pool;
  if (!words.length) {
    // bez dotazu: nejdřív často používané, potom nejbližší
    const used = index.filter((p) => usage[p.place] > 0).sort((a, b) => usage[b.place] - usage[a.place]).slice(0, limit);
    const near = loc ? index.filter((p) => p.hasCoords && p.inreg && !usage[p.place]).sort((a, b) => dist(a) - dist(b)).slice(0, Math.max(0, limit - used.length)) : [];
    return [...used, ...near].map((p) => ({ place: p.place, dist: dist(p), used: usage[p.place] || 0 }));
  }

  pool = [];
  for (const p of index) {
    // každé slovo dotazu musí být v názvu (podřetězec), jako v appce
    if (!words.every((w) => p.norm.includes(w))) continue;
    const starts = p.words.some((x) => x.startsWith(words[0])) ? 0 : 1;
    pool.push({ p, starts, r: rankDist(p), d: dist(p), u: usage[p.place] || 0 });
  }
  pool.sort((a, b) => b.u - a.u || a.r - b.r || a.starts - b.starts || a.p.place.localeCompare(b.p.place, 'cs'));
  return pool.slice(0, limit).map(({ p, d, u }) => ({ place: p.place, dist: d, used: u }));
}

/** Nejbližší místo (a vzdálenost v m) k dané poloze. */
export function nearestPlaces(index, lat, lng, limit = 5) {
  return index.filter((p) => p.hasCoords)
    .map((p) => ({ place: p.place, lat: p.lat, lng: p.lng, dist: distanceM(lat, lng, p.lat, p.lng) }))
    .sort((a, b) => a.dist - b.dist).slice(0, limit);
}
