// Ripple (vlnka) při stisku jako v Android appce: tlačítka, řádky seznamů, karty spojení, čipy … Vozidla a značky
// na mapě ne (v appce taky ne). Jeden delegovaný posluchač pro celý dokument, takže funguje i pro později vykreslené prvky.

const TARGETS = [
  'button', 'a[href]', 'summary', 'label.filter-row',
  '[role="button"]', '[role="option"]', '[role="tab"]', '[role="radio"]', '[role="switch"]', '[role="menuitem"]',
  '.suggest li', '.journey', '.trip-row',
].join(',');
// na mapě jen ovládací prvky (tlačítka přiblížení, polohy …), ne značky a vozidla
const EXCLUDE = '.map-marker, .maplibregl-marker, .maplibregl-canvas-container, [data-no-ripple], input, textarea, select';

const MOVE_CANCEL_PX = 10;   // posun prstu = posouvání / přejetí, ne stisk => vlnka zmizí
const MIN_SHOW_MS = 220;     // i krátké ťuknutí ukáže vlnku aspoň trochu rozběhnutou

const reduced = matchMedia('(prefers-reduced-motion: reduce)');

function targetOf(el) {
  const t = el?.closest?.(TARGETS);
  if (!t || t.closest(EXCLUDE) || t.disabled || t.getAttribute('aria-disabled') === 'true') return null;
  return t;
}

/** Vrstva pro vlnky: ořízne je na tvar prvku (border-radius) bez overflow:hidden na prvku samotném. */
function hostOf(t) {
  let host = [...t.children].find((c) => c.classList?.contains('ripple-host'));
  if (!host) {
    if (getComputedStyle(t).position === 'static') t.style.position = 'relative';
    host = document.createElement('span');
    host.className = 'ripple-host';
    host.setAttribute('aria-hidden', 'true');
    t.append(host);
  }
  return host;
}

function spawn(target, x, y) {
  // spodní navigace: vlnka jen v "pilulce" ikony jako Material 3 v appce, ne přes celé tlačítko
  const t = target.querySelector(':scope > .pill') || target;
  const r = t.getBoundingClientRect();
  if (!r.width || !r.height) return null;
  const inside = x != null && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  const cx = inside ? x : r.left + r.width / 2, cy = inside ? y : r.top + r.height / 2;
  // poloměr až do nejvzdálenějšího rohu, ať vlnka pokryje celý prvek
  const rad = Math.hypot(Math.max(cx - r.left, r.right - cx), Math.max(cy - r.top, r.bottom - cy));
  const wave = document.createElement('span');
  wave.className = 'ripple';
  wave.style.cssText = `width:${rad * 2}px;height:${rad * 2}px;left:${cx - r.left - rad}px;top:${cy - r.top - rad}px`;
  hostOf(t).append(wave);
  return { wave, born: performance.now() };
}

function release(rip) {
  if (!rip || rip.done) return;
  rip.done = true;
  const wait = Math.max(0, MIN_SHOW_MS - (performance.now() - rip.born));
  setTimeout(() => {
    rip.wave.classList.add('out');
    setTimeout(() => rip.wave.remove(), 400);
  }, wait);
}

let active = null;   // { wave, born, x, y }

document.addEventListener('pointerdown', (e) => {
  if (reduced.matches || (e.pointerType === 'mouse' && e.button !== 0)) return;
  const t = targetOf(e.target);
  if (!t) return;
  release(active);
  active = spawn(t, e.clientX, e.clientY);
  if (active) { active.x = e.clientX; active.y = e.clientY; }
}, { passive: true });

document.addEventListener('pointermove', (e) => {
  if (active && Math.hypot(e.clientX - active.x, e.clientY - active.y) > MOVE_CANCEL_PX) {
    active.wave.remove();
    active.done = true;
    active = null;
  }
}, { passive: true });

for (const ev of ['pointerup', 'pointercancel', 'dragstart']) {
  document.addEventListener(ev, () => { release(active); active = null; }, { passive: true });
}

// klávesnice (Enter / mezerník): vlnka ze středu
document.addEventListener('click', (e) => {
  if (e.detail !== 0 || reduced.matches) return;
  const t = targetOf(e.target);
  if (t) release(spawn(t));
});
