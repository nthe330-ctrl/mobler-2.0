// Self-check for the optics maths: run `npx tsx shared/liquidGlass.check.ts`.
import assert from 'node:assert';
(globalThis as any).ResizeObserver = class { observe() {} unobserve() {} };
const { bevelHeight, bevelSlope, refractShift } = await import('./liquidGlass');
assert.equal(bevelHeight(0), 0);
assert.equal(bevelHeight(1), 1);
assert.ok(bevelSlope(0.05) > bevelSlope(0.5) && bevelSlope(0.5) > bevelSlope(0.95), 'convex: steep at rim, flat inside');
assert.equal(refractShift(0, 20), 0, 'flat glass does not bend a straight ray');
assert.ok(refractShift(2, 20) > refractShift(0.5, 20), 'steeper surface bends more');
// Snell at 45°: theta_t = asin(sin45/1.5) = 28.13°, shift = 20*tan(16.87°) = 6.07px
assert.ok(Math.abs(refractShift(1, 20) - 6.07) < 0.02);
console.log('liquidGlass optics ok');
