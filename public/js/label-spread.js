// Vozy na stejném místě (vlaky ve stanici, autobusy na točně) "za sebou" jako balíček karet. Stejný algoritmus
// jako LabelSpread.kt v appce.
//
// Skupina se pozná podle skutečné polohy (pevné měřítko STACK_ZOOM, ~50 m), ne podle obrazovky: při zoomování
// se balíček nerozpadá ani nehýbe. Každý další vůz v balíčku je o pár pixelů níž (jen svisle, vozy se nestahují
// k sobě), takže je vidět, že jich tam je víc. Ťuknutí na balíček nabídne výběr ze všech jeho vozů.

export const STACK_ZOOM = 15;       // měřítko, ve kterém se pozná "stejné místo" (zoom MapLibre, svět 512 px)
const NEAR_Y = 10, NEAR_X = 15;     // px při STACK_ZOOM (~50 / 70 m): blíž = stejné místo
const STEP = 5;                     // posun dalšího štítku v balíčku (px)
const MAX_SHIFT = 15;               // balíček je nejvýš takhle vysoký (víc vozů = menší krok)

/**
 * @param {Float64Array|number[]} wx světové souřadnice vozů 0..1 (Web Mercator)
 * @param {Float64Array|number[]} wy
 * @returns {{dy: Float32Array, z: Int32Array}} dy = svislý posun štítku v px obrazovky (dolů), z = pořadí kreslení
 *   v balíčku (0 = vzadu, kreslit dřív); osamocené 0
 */
export function stackLabels(wx, wy) {
  const n = wx.length;
  const dy = new Float32Array(n), z = new Int32Array(n);
  if (n < 2) return { dy, z };
  const ws = 512 * 2 ** STACK_ZOOM;
  const px = (i) => wx[i] * ws, py = (i) => wy[i] * ws;
  const parent = Int32Array.from({ length: n }, (_, i) => i);
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const cell = 2 * NEAR_X, grid = new Map();
  for (let i = 0; i < n; i++) {
    const x = px(i), y = py(i);
    const cx = Math.floor(x / cell), cy = Math.floor(y / cell);
    for (let gx = cx - 1; gx <= cx + 1; gx++) {
      for (let gy = cy - 1; gy <= cy + 1; gy++) {
        const l = grid.get(gx * 100003 + gy);
        if (!l) continue;
        for (const j of l) {
          if (Math.abs(x - px(j)) < NEAR_X && Math.abs(y - py(j)) < NEAR_Y) {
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
    // severněji vzadu (stabilně): vzadu horní vůz, vepředu dolní
    g.sort((a, b) => wy[a] - wy[b] || wx[a] - wx[b] || a - b);
    const step = Math.min(STEP, MAX_SHIFT / (g.length - 1));
    g.forEach((i, k) => { dy[i] = Math.round((k - (g.length - 1) / 2) * step); z[i] = k; });
  }
  return { dy, z };
}
