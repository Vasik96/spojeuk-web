// Linka vlaku z čísla vlaku. Sdílí prohlížeč (Timetable) i server (sestavení dat, trip-lookup).
//
// Varianty vlaku (výluky, NAD, změněné trasy) mají k číslu přičteno 100 000, 200 000… (R 101322 je vlak 1322 = R14).
// V jízdním řádu pak často nemají linku, jen surové označení "R 300941 (NAD)"; linka se vezme z původního čísla.

const NAD = /\s*\(NAD\)\s*$/i;

/** Číslo vlaku bez úvodních nul ('' když chybí). */
export const trainNo = (num) => String(num ?? '').trim().replace(/^0+/, '');

/** Původní číslo varianty (101322 → 1322), jinak null. */
export function baseTrainNo(num) {
  const n = trainNo(num);
  if (n.length <= 5 || !/^\d+$/.test(n)) return null;
  const b = String(Number(n) % 100000);
  return b === '0' ? null : b;
}

/** Je "linka" jen druh + číslo vlaku ("Os 6805", "R 300941 (NAD)"), ne skutečná linka (R14, S1, U5)? */
export function isRawTrainLine(line) {
  const l = String(line ?? '').replace(NAD, '').trim();
  return !l || l === '?' || /\d{3,}/.test(l);
}

/**
 * Skutečná linka vlaku: vlastní, pokud ji má; jinak linka původního čísla varianty (s "(NAD)", když jde o NAD).
 * @param {string} line linka z jízdního řádu / zdroje (může být surová)
 * @param {string|number} num číslo vlaku
 * @param {(n:string) => string|undefined} lookup číslo vlaku → linka (celá síť)
 */
export function resolveTrainLine(line, num, lookup) {
  if (!isRawTrainLine(line)) return line;
  const b = baseTrainNo(num);
  const bl = b ? lookup(b) : null;
  if (!bl || isRawTrainLine(bl)) return line;
  const plain = bl.replace(NAD, '').trim();
  return NAD.test(String(line ?? '')) ? `${plain} (NAD)` : plain;
}

/** Do mapy číslo vlaku → linka zapíše skutečnou linku přednostně před surovým označením. */
export function rememberTrainLine(map, num, line) {
  const n = trainNo(num);
  if (!n || !line || line === '?') return;
  if (!(n in map) || (isRawTrainLine(map[n]) && !isRawTrainLine(line))) map[n] = line;
}
