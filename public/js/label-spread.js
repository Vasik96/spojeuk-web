// Rozestoupení překrývajících se štítků vozidel (vlaky ve stanici, autobusy na točně). Stejný algoritmus jako
// LabelSpread.kt v appce.
//
// Pracuje jen v pixelech obrazovky: štítky, které se překrývají, se naskládají těsně vedle sebe kolem jejich
// společného středu. Nic se nepřichytává k silnici ani trati, takže vozy na konečné zůstanou na konečné, jen
// čitelně. Posun je nejmenší možný a po přiblížení (kdy se štítky nepřekrývají) zmizí.

const GAP = 2;          // mezera mezi rozestoupenými štítky (px)
const ROUNDS = 4;       // kolikrát se ještě slučují skupiny, které se po rozestoupení překryly s jinými

/**
 * @param {{x:number, y:number, hw:number, hh:number}[]} boxes středy a poloviční rozměry štítků v px obrazovky
 * @returns {Float32Array} posuny [dx0, dy0, dx1, dy1, …] v celých px (0 = štítek zůstává na místě)
 */
export function spreadLabels(boxes) {
  const n = boxes.length;
  const off = new Float32Array(n * 2);
  if (n < 2) return off;
  const parent = Int32Array.from({ length: n }, (_, i) => i);
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const union = (a, b) => { a = find(a); b = find(b); if (a === b) return false; parent[b] = a; return true; };

  // dvojice překrývajících se štítků přes mřížku (tisíce vozů: ne každý s každým)
  const overlapPairs = (px, py) => {
    let cell = 8;
    for (const b of boxes) cell = Math.max(cell, 2 * b.hw + GAP, 2 * b.hh + GAP);
    const grid = new Map();
    const pairs = [];
    for (let i = 0; i < n; i++) {
      const cx = Math.floor(px[i] / cell), cy = Math.floor(py[i] / cell);
      for (let gx = cx - 1; gx <= cx + 1; gx++) {
        for (let gy = cy - 1; gy <= cy + 1; gy++) {
          const l = grid.get(gx * 100003 + gy);
          if (!l) continue;
          for (const j of l) {
            if (Math.abs(px[i] - px[j]) < boxes[i].hw + boxes[j].hw + GAP / 2 &&
                Math.abs(py[i] - py[j]) < boxes[i].hh + boxes[j].hh + GAP / 2) pairs.push(i, j);
          }
        }
      }
      const k = cx * 100003 + cy;
      (grid.get(k) || grid.set(k, []).get(k)).push(i);
    }
    return pairs;
  };

  const x0 = Float64Array.from(boxes, (b) => b.x), y0 = Float64Array.from(boxes, (b) => b.y);
  let pairs = overlapPairs(x0, y0);
  if (!pairs.length) return off;
  for (let r = 0; r < ROUNDS && pairs.length; r++) {
    for (let k = 0; k < pairs.length; k += 2) union(pairs[k], pairs[k + 1]);
    layout();
    // po rozestoupení se skupina mohla překrýt se sousední: sloučit a rozložit znovu
    const px = Float64Array.from(x0, (x, i) => x + off[i * 2]), py = Float64Array.from(y0, (y, i) => y + off[i * 2 + 1]);
    const again = overlapPairs(px, py);
    pairs = [];
    for (let k = 0; k < again.length; k += 2) if (find(again[k]) !== find(again[k + 1])) pairs.push(again[k], again[k + 1]);
  }
  return off;

  function layout() {
    const groups = new Map();
    for (let i = 0; i < n; i++) { const r = find(i); (groups.get(r) || groups.set(r, []).get(r)).push(i); }
    for (const g of groups.values()) {
      if (g.length < 2) { off[g[0] * 2] = 0; off[g[0] * 2 + 1] = 0; continue; }
      // pořadí podle polohy (shora dolů, zleva doprava): rozestoupené štítky drží vzájemnou polohu vozů
      g.sort((a, b) => y0[a] - y0[b] || x0[a] - x0[b] || a - b);
      let cx = 0, cy = 0, w = 0, h = 0;
      for (const i of g) { cx += x0[i]; cy += y0[i]; w = Math.max(w, 2 * boxes[i].hw); h = Math.max(h, 2 * boxes[i].hh); }
      cx /= g.length; cy /= g.length;
      // štítky jsou širší než vysoké: do 3 pod sebe, víc do mřížky blízké čtverci
      const cols = g.length <= 3 ? 1 : Math.ceil(Math.sqrt((g.length * h) / w));
      const rows = Math.ceil(g.length / cols);
      const cw = w + GAP, ch = h + GAP;
      g.forEach((i, k) => {
        const row = Math.floor(k / cols), inRow = Math.min(cols, g.length - row * cols), col = k % cols;
        const sx = cx + (col - (inRow - 1) / 2) * cw, sy = cy + (row - (rows - 1) / 2) * ch;
        off[i * 2] = Math.round(sx - x0[i]);
        off[i * 2 + 1] = Math.round(sy - y0[i]);
      });
    }
  }
}
