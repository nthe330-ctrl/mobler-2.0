/**
 * Liquid Glass optics (layout/tint stay in CSS: shared/styles/glass.css).
 *
 * Every `.liquid-glass` surface is modelled as a slab of glass with a convex squircle
 * bevel around its rounded-rect outline and a flat top:
 *  - Refraction (`.liquid-refract`, Chromium): for each pixel the bevel's surface normal
 *    bends a straight-down view ray by Snell's law (IOR 1.5); the sideways shift through
 *    the glass's depth is baked into a displacement map that the element's backdrop-filter
 *    samples. So the real page behind bends at the rim, nothing is faked with blur.
 *  - Light (all surfaces): a canvas under the content holds Fresnel (Schlick) rim
 *    reflection, a Blinn-Phong specular from the same normals, a dimmer internal
 *    reflection on the far rim, a caustic where that light gathers, and shading on the
 *    rim facing away. The light follows the pointer over the hovered surface.
 * WebGL is not used on purpose: it cannot read the DOM behind a surface, so it could only
 * refract a static image, not the live app.
 */

const IOR = 1.5;
const F0 = ((IOR - 1) / (IOR + 1)) ** 2; // Schlick base reflectance, ~0.04 for glass
type Light = [number, number, number, number]; // point light, element px: x, y, height above the glass, intensity 0..1
/** Resting light: high overhead, leaning to the top-right corner, so the whole face is lit evenly with no hot corner.
 * (The 4th value is intensity; it is always 1, kept so the easing handles it with the position.) */
const restLight = (w: number, h: number): Light => [w / 2 + (w + h) * 0.5, h / 2 - (w + h) * 0.5, (w + h) * 1.2, 1];
const POINTER_HEIGHT = 70; // px above the glass when the pointer is the light

/** Convex squircle bevel height, s = 0 at the rim .. 1 where the flat top starts. */
export const bevelHeight = (s: number) => Math.pow(1 - Math.pow(1 - Math.min(Math.max(s, 0), 1), 4), 0.25);

/** d(height)/ds, numeric; capped because the squircle is vertical exactly at the rim. */
export function bevelSlope(s: number) {
  const a = Math.max(0, s - 1e-3), b = Math.min(1, s + 1e-3);
  return Math.min((bevelHeight(b) - bevelHeight(a)) / (b - a), 40);
}

/** Sideways shift (px) of a vertical view ray entering a surface tilted atan(k), over `depth` px of glass. */
export function refractShift(k: number, depth: number, ior = IOR) {
  const ti = Math.atan(k);
  const tt = Math.asin(Math.sin(ti) / ior);
  return depth * Math.tan(ti - tt);
}

/** Signed distance inside (positive) a w×h rounded rect of radius r, at (x, y). */
function inside(x: number, y: number, w: number, h: number, r: number) {
  const qx = Math.abs(x - w / 2) - (w / 2 - r), qy = Math.abs(y - h / 2) - (h / 2 - r);
  return r - Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) - Math.min(Math.max(qx, qy), 0);
}

type Surface = {
  canvas: HTMLCanvasElement;
  w: number; h: number;
  rim: Float32Array; // per rim pixel: index, nx, ny, nz, outward gx, gy, s
  filter?: SVGFilterElement;
  light?: Light;  // what is painted
  target?: Light; // where it is easing to; undefined = resting light
};

const surfaces = new Map<HTMLElement, Surface>();
let defs: SVGSVGElement;
let filterSeq = 0;
let refractOk = false;

/** Rebuilds geometry (and the refraction map) for the element's current size and radius. */
function build(el: HTMLElement, sf: Surface) {
  const w = el.clientWidth, h = el.clientHeight;
  if (!w || !h) return;
  const cs = getComputedStyle(el);
  const r = Math.min(parseFloat(cs.borderTopLeftRadius) || 0, w / 2, h / 2);
  // shallow enough to leave a real flat top: a bevel near h/2 reads as a dark seam in the middle
  const bevel = Math.max(6, Math.min(Math.max(r * 0.6, 10), w * 0.3, h * 0.3, 20));
  const thickness = bevel * (parseFloat(cs.getPropertyValue('--lg-thickness')) || 1);
  sf.w = w; sf.h = h;
  sf.canvas.width = w; sf.canvas.height = h;

  const rim: number[] = [];
  const shift = new Float32Array(w * h * 2);
  let maxShift = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const px = x + 0.5, py = y + 0.5;
    const d = inside(px, py, w, h, r);
    if (d <= 0) continue;
    // flat top: normal straight up, no bend, but it still reflects (see paint)
    if (d >= bevel) { rim.push(y * w + x, 0, 0, 1, 0, 0, 1); continue; }
    // outward direction = -gradient of the inside distance
    let gx = inside(px - 0.5, py, w, h, r) - inside(px + 0.5, py, w, h, r);
    let gy = inside(px, py - 0.5, w, h, r) - inside(px, py + 0.5, w, h, r);
    const gl = Math.hypot(gx, gy) || 1; gx /= gl; gy /= gl;
    const s = d / bevel;
    const k = (thickness * bevelSlope(s)) / bevel; // surface tilt
    const nl = Math.hypot(k, 1);
    const i = y * w + x;
    rim.push(i, (gx * k) / nl, (gy * k) / nl, 1 / nl, gx, gy, s);
    // refracted ray bends toward the inward normal: sample from further inside
    const m = refractShift(k, thickness * bevelHeight(s));
    shift[i * 2] = -gx * m; shift[i * 2 + 1] = -gy * m;
    if (m > maxShift) maxShift = m;
  }
  sf.rim = Float32Array.from(rim);
  paint(el, sf);

  if (!refractOk || !el.classList.contains('liquid-refract') || !maxShift) return;
  const map = document.createElement('canvas');
  map.width = w; map.height = h;
  const mctx = map.getContext('2d')!;
  const img = mctx.createImageData(w, h);
  for (let i = 0; i < w * h; i++) {
    img.data[i * 4] = 128 + Math.round((127 * shift[i * 2]) / maxShift);
    img.data[i * 4 + 1] = 128 + Math.round((127 * shift[i * 2 + 1]) / maxShift);
    img.data[i * 4 + 2] = 128;
    img.data[i * 4 + 3] = 255;
  }
  mctx.putImageData(img, 0, 0);
  if (!sf.filter) {
    sf.filter = document.createElementNS('http://www.w3.org/2000/svg', 'filter');
    sf.filter.id = `lg-r${++filterSeq}`;
    sf.filter.setAttribute('color-interpolation-filters', 'sRGB'); // the map holds raw numbers, not colours
    defs.appendChild(sf.filter);
    el.style.setProperty('--lg-filter', `url(#${sf.filter.id})`);
  }
  // feDisplacementMap moves by scale*(c/255 - 0.5), so scale = 2*maxShift maps 255 to +maxShift
  sf.filter.innerHTML = `<feImage href="${map.toDataURL()}" x="0" y="0" width="${el.offsetWidth}" height="${el.offsetHeight}" preserveAspectRatio="none" result="lens"/>`
    + `<feDisplacementMap in="SourceGraphic" in2="lens" scale="${(2 * maxShift).toFixed(2)}" xChannelSelector="R" yChannelSelector="G"/>`;
}

/** Blinn-Phong term for a point light at (lx, ly, lz) seen straight down (view = +z) at pixel (x, y). */
function phong(x: number, y: number, nx: number, ny: number, nz: number, lx: number, ly: number, lz: number, power: number) {
  let dx = lx - x, dy = ly - y;
  const dl = Math.hypot(dx, dy, lz);
  dx /= dl; dy /= dl;
  const dz = lz / dl;
  const hl = Math.hypot(dx, dy, dz + 1);
  return { spec: Math.pow(Math.max((nx * dx + ny * dy + nz * (dz + 1)) / hl, 0), power), diffuse: Math.max(nx * dx + ny * dy + nz * dz, 0), dx, dy };
}

/** Shades the rim for the surface's point light. Per pixel, so the highlight sits on the
 * stretch of rim nearest the light and slides along straight edges as the light moves. */
function paint(el: HTMLElement, sf: Surface) {
  if (!sf.w) return;
  const cs = getComputedStyle(el);
  const strength = parseFloat(cs.getPropertyValue('--lg-light')) || 1;
  const shadeMax = parseFloat(cs.getPropertyValue('--lg-shade')) || 0.12;
  const ctx = sf.canvas.getContext('2d')!;
  const img = ctx.createImageData(sf.w, sf.h);
  const [lx, ly, lz, li] = sf.light ?? restLight(sf.w, sf.h);
  // internal bounce: the same light mirrored through the centre reaches the far rim
  const bx = sf.w - lx, by = sf.h - ly;
  const rim = sf.rim;
  for (let p = 0; p < rim.length; p += 7) {
    const i = rim[p], nx = rim[p + 1], ny = rim[p + 2], nz = rim[p + 3], gx = rim[p + 4], gy = rim[p + 5], s = rim[p + 6];
    const x = (i % sf.w) + 0.5, y = Math.floor(i / sf.w) + 0.5;
    const fresnel = F0 + (1 - F0) * Math.pow(1 - nz, 5);
    const direct = phong(x, y, nx, ny, nz, lx, ly, lz, 40);
    const rimness = (1 - s) ** 2;
    const bounce = 0.12 * li * phong(x, y, nx, ny, nz, bx, by, lz, 24).spec;
    // light entering on the lit side gathers just inside the rim facing away from it
    const caustic = 0.08 * li * Math.max(0, -(gx * direct.dx + gy * direct.dy)) * Math.exp(-((s - 0.7) ** 2) / 0.02);
    // the flat top mirrors the light as a soft pool under it (scaled so text on top stays
    // readable) plus the bright sky overhead, fading down the face like a real reflection
    // one formula across rim and flat top so there is no seam where the bevel ends:
    // the specular share eases from full on the rim to a soft pool on the flat
    const top = (0.16 + 0.5 * rimness) * li * direct.spec + 0.06 * (1 - y / sf.h);
    // feather the outermost ~2px so the glass ends softly instead of drawing an outline
    const white = Math.min(1, (0.15 * fresnel + top + bounce + caustic) * strength * Math.min(1, s * 8));
    const black = shadeMax * (1 - direct.diffuse) * (1 - s) ** 3; // only a thin line at the very edge
    const a = white + black * (1 - white);
    if (a <= 0.004) continue;
    const v = Math.round((255 * white) / a);
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = Math.round(255 * a);
  }
  ctx.putImageData(img, 0, 0);
}

const resize = new ResizeObserver(entries => {
  for (const e of entries) { const sf = surfaces.get(e.target as HTMLElement); if (sf) build(e.target as HTMLElement, sf); }
});

/** Attaches optics to new `.liquid-glass` elements and drops them from removed ones. */
function scan() {
  for (const [el, sf] of surfaces) {
    if (el.isConnected && el.classList.contains('liquid-glass')) continue;
    resize.unobserve(el); sf.canvas.remove(); sf.filter?.remove(); el.style.removeProperty('--lg-filter');
    surfaces.delete(el);
  }
  document.querySelectorAll<HTMLElement>('.liquid-glass').forEach(el => {
    if (surfaces.has(el)) return;
    const canvas = document.createElement('canvas');
    canvas.className = 'lg-light';
    canvas.setAttribute('aria-hidden', 'true');
    el.prepend(canvas); // first, so `space-y-*` keeps treating the real last child as last
    surfaces.set(el, { canvas, w: 0, h: 0, rim: new Float32Array() });
    resize.observe(el);
  });
}

export function installLiquidGlass(): void {
  if (document.getElementById('lg-defs')) return;
  defs = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  defs.id = 'lg-defs';
  defs.setAttribute('aria-hidden', 'true');
  defs.setAttribute('style', 'position:absolute;width:0;height:0');
  document.body.appendChild(defs);

  // Only Chromium runs SVG filters inside backdrop-filter; Safari/Firefox keep blur + light.
  const brands = (navigator as Navigator & { userAgentData?: { brands: { brand: string }[] } }).userAgentData?.brands;
  refractOk = !!brands?.some(b => b.brand === 'Chromium') && matchMedia('(hover: hover) and (pointer: fine)').matches;
  if (refractOk) document.documentElement.classList.add('lg-refract-ok');

  let queued = 0;
  new MutationObserver(records => {
    // theme switch on <html>: same geometry, new light strength
    if (records.some(r => r.target === document.documentElement)) for (const [el, sf] of surfaces) paint(el, sf);
    if (!queued) queued = requestAnimationFrame(() => { queued = 0; scan(); });
  }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
  scan();

  // Touch has no hover light to follow; reduced motion keeps the light still.
  if (!matchMedia('(hover: hover) and (pointer: fine)').matches || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  // The light eases toward its target instead of jumping, both while following the pointer
  // and when it returns to rest, so no stretch of rim snaps on or off.
  const moving = new Set<HTMLElement>();
  let frame = 0;
  const tick = () => {
    frame = 0;
    for (const el of moving) {
      const sf = surfaces.get(el);
      if (!sf || !sf.w) { moving.delete(el); continue; }
      const rest = restLight(sf.w, sf.h);
      const to = sf.target ?? rest, from = sf.light ?? rest;
      const next = from.map((v, k) => v + (to[k] - v) * 0.22) as Light;
      if (next.every((v, k) => Math.abs(v - to[k]) < 0.5)) { sf.light = sf.target; moving.delete(el); }
      else sf.light = next;
      paint(el, sf);
    }
    if (moving.size) frame = requestAnimationFrame(tick);
  };
  const aim = (el: HTMLElement, target: Light | undefined) => {
    const sf = surfaces.get(el);
    if (!sf) return;
    sf.target = target;
    moving.add(el);
    if (!frame) frame = requestAnimationFrame(tick);
  };

  let lit: HTMLElement[] = [];
  addEventListener('pointermove', e => {
    // the hovered surface and any glass it sits in (an active tab inside its track) share the light
    const now: HTMLElement[] = [];
    for (let el = (e.target as Element | null)?.closest?.<HTMLElement>('.liquid-glass'); el; el = el.parentElement?.closest<HTMLElement>('.liquid-glass')) now.push(el);
    for (const el of lit) if (!now.includes(el)) aim(el, undefined);
    lit = now;
    for (const el of now) {
      const b = el.getBoundingClientRect();
      aim(el, [e.clientX - b.left, e.clientY - b.top, POINTER_HEIGHT, 1]);
    }
  }, { passive: true });
}
