// Vozy na stejném místě (vlaky ve stanici, autobusy na točně) "za sebou" jako balíček karet. Stejný algoritmus
// jako LabelSpread.kt v appce.
//
// Štítky, jejichž středy jsou skoro na sobě, se překrývají dál, jen každý další je o pár pixelů níž: je vidět,
// že jich tam je víc, a všechny zůstávají na svém místě (nic se nepřichytává k silnici ani nerozjíždí do mřížky).
// Skupinu tvoří jen vozy opravdu na jednom místě, sousední štítky se neřetězí (dřív se oddálená mapa celá
// srovnala do mřížky). Ťuknutí na balíček nabídne výběr ze všech jeho vozů.

const STEP = 5;          // posun dalšího štítku v balíčku (px)
const MAX_SHIFT = 15;    // balíček je nejvýš takhle vysoký (víc vozů = menší krok)

/**
 * @param {{x:number, y:number, hw:number, hh:number}[]} boxes středy a poloviční rozměry štítků v px obrazovky
 * @returns {{off: Float32Array, z: Int32Array}} off = posuny [dx0, dy0, …] v celých px; z = pořadí kreslení
 *   v balíčku (0 = vzadu, kreslit dřív), u osamocených štítků 0
 */
export function spreadLabels(boxes) {
  const n = boxes.length;
  const off = new Float32Array(n * 2), z = new Int32Array(n);
  if (n < 2) return { off, z };
  const parent = Int32Array.from({ length: n }, (_, i) => i);
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };

  // "stejné místo": středy blíž než polovina výšky štítku (vodorovně o kousek víc), přes mřížku
  let cell = 4;
  for (const b of boxes) cell = Math.max(cell, b.hh * 2);
  const grid = new Map();
  for (let i = 0; i < n; i++) {
    const bi = boxes[i];
    const cx = Math.floor(bi.x / cell), cy = Math.floor(bi.y / cell);
    for (let gx = cx - 1; gx <= cx + 1; gx++) {
      for (let gy = cy - 1; gy <= cy + 1; gy++) {
        const l = grid.get(gx * 100003 + gy);
        if (!l) continue;
        for (const j of l) {
          const bj = boxes[j], lim = Math.min(bi.hh, bj.hh);
          if (Math.abs(bi.x - bj.x) < lim * 1.5 && Math.abs(bi.y - bj.y) < lim) {
            const a = find(i), b = find(j);
            if (a !== b) parent[b] = a;
          }
        }
      }
    }
    const k = cx * 100003 + cy;
    (grid.get(k) || grid.set(k, []).get(k)).push(i);
  }

  const groups = new Map();
  for (let i = 0; i < n; i++) { const r = find(i); (groups.get(r) || groups.set(r, []).get(r)).push(i); }
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    // shora dolů (stabilně): vzadu horní vůz, vepředu dolní
    g.sort((a, b) => boxes[a].y - boxes[b].y || boxes[a].x - boxes[b].x || a - b);
    let cx = 0, cy = 0;
    for (const i of g) { cx += boxes[i].x; cy += boxes[i].y; }
    cx /= g.length; cy /= g.length;
    const step = Math.min(STEP, MAX_SHIFT / (g.length - 1));
    g.forEach((i, k) => {
      off[i * 2] = Math.round(cx - boxes[i].x);
      off[i * 2 + 1] = Math.round(cy + (k - (g.length - 1) / 2) * step - boxes[i].y);
      z[i] = k;
    });
  }
  return { off, z };
}
