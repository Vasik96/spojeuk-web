/**
 * Krátké podržení vozu, který na chvíli vypadl z dat (jako VehicleHold v appce). PID vozy z odpovědi serveru
 * vypadávají na 1–9 odpovědí (až ~55 s): bez podržení na mapě zmizely a za pár sekund se objevily znovu.
 *
 * Drží se jen vozy se stabilním uid (ne podle polohy "p…": tam nejde poznat, že je to tentýž vůz). Podržený vůz
 * zůstane, kde ho data naposledy ukázala; do holdMs se buď vrátí, nebo zmizí. Jen pro vykreslení mapy:
 * vyhledávání a sledování spoje dál vidí přesně odpověď serveru.
 */
import { distanceM } from './util.js';

export const HOLD_MS = 60_000;
/** Tentýž spoj a linka z jiného zdroje do takové vzdálenosti je tentýž vůz. */
const CROSS_SOURCE_SAME_M = 1000;

const stable = (v) => !!v.uid && !v.uid.startsWith('p');
const sameTripNo = (a, b) => !!a.cis && !!a.trip && a.cis === b.cis && a.trip === b.trip;

/** Tentýž vůz pod jiným uid: číslo vozu jen v rámci zdroje (čísla se mezi zdroji opakují), jinak tentýž spoj nedaleko. */
function same(a, b) {
  if (a.source === b.source && ((a.id && a.id === b.id) || sameTripNo(a, b))) return true;
  const sameTrip = (a._tid && a._tid === b._tid) || sameTripNo(a, b);
  return !!sameTrip && a.line === b.line && distanceM(a.lat, a.lng, b.lat, b.lng) < CROSS_SOURCE_SAME_M;
}

export class VehicleHold {
  constructor(holdMs = HOLD_MS) { this.holdMs = holdMs; this.seen = new Map(); this.renamed = new Map(); }

  /** Podržený vůz (na mapě je, v odpovědi teď chybí), nebo null. Pro detail vozu, ať neříká "už ho zdroj nedodává". */
  held(uid, nowMs = Date.now()) {
    const s = uid ? this.seen.get(uid) : null;
    return s && nowMs - s.at <= this.holdMs ? s.v : null;
  }

  /** Nové uid vozu, který se přejmenoval (jiný zdroj, týž spoj), nebo null. */
  renamedTo(uid) { return this.renamed.get(uid) ?? null; }

  /** list doplněný o vozy, které v něm teď chybí, ale byly vidět před méně než holdMs. */
  apply(list, nowMs) {
    // prázdná odpověď = server nedostupný: mapa se má vyprázdnit, ne držet
    if (!list.length) { this.seen.clear(); return list; }
    const present = new Set();
    for (const v of list) {
      if (!stable(v)) continue;
      present.add(v.uid);
      this.seen.set(v.uid, { v, at: nowMs });
    }
    const extra = [];
    for (const [uid, s] of this.seen) {
      if (present.has(uid)) continue;
      if (nowMs - s.at > this.holdMs) { this.seen.delete(uid); continue; }
      extra.push(s.v);
    }
    if (!extra.length) return list;
    // přejmenovaný vůz nezdvojovat a starý uid zapomenout (jinak by se při dalším výpadku podržel starý i nový)
    const kept = extra.filter((h) => {
      const now = list.find((v) => same(h, v));
      if (!now) return true;
      if (this.renamed.size > 500) this.renamed.clear();
      this.renamed.set(h.uid, now.uid);
      this.seen.delete(h.uid);
      return false;
    });
    return kept.length ? list.concat(kept) : list;
  }
}
