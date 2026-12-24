// node --test src/tour/
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({ configFile: false, appType: 'custom', logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false, watch: null } });
after(() => vite.close());
const { CameraPath, aim, glide, newPose, poseOf, pullBack } = await vite.ssrLoadModule('/src/tour/path.ts');
const { FRAMES } = await vite.ssrLoadModule('/src/data/layout.ts');

/** Desk to atom, with turns, a sideways move, a hold and uneven timing. */
const KEYS = [
  { t: 0, frame: 'macro', at: [0, 4.6, 0], az: -30, el: 12, dist: 50 },
  { t: 4, frame: 'macro', at: [-2.66, 6.627, -9.85], az: -150, el: 4, dist: 9, roll: 3 },
  { t: 5.5, frame: 'macro', at: [-2.66, 6.627, -9.85], az: -180, el: 0, dist: 0.4, fov: 60 },
  { t: 9, frame: 'board', at: [4, 0.2, 5], az: -200, el: 30, dist: 6 },
  { t: 10, frame: 'board', at: [4, 0.2, 5], az: -200, el: 30, dist: 6 },
  { t: 13, frame: 'die', at: [73.1, 1.5, 46.2], az: -170, el: 55, dist: 3 },
  { t: 17, frame: 'micro', at: [0, 2, 0], az: -160, el: 70, dist: 8 },
  { t: 21, frame: 'nano', at: [0.4, 3, 0], az: -140, el: 35, dist: 9 },
  { t: 26, frame: 'nano', at: [0.4, 5, 0.1], az: -130, el: 20, dist: 0.1, focus: [0.42, 5, 0.1] },
];
const path = new CameraPath(KEYS);
const at = (t) => aim(path.sample(t, newPose()));
/** Position of b seen from a, in units of the distance to the subject. */
const apparent = (a, b) => b.eye.clone().sub(a.eye).divideScalar(a.dist).toArray();
const channels = (p) => [Math.log(p.dist), Math.log(p.size), Math.log(p.focus), p.az / 57.3, p.el / 57.3, p.roll / 57.3, p.fov / 57.3];
const difference = (a, b) => [...channels(b).map((v, i) => v - channels(a)[i]), ...apparent(a, b)];
const biggest = (v) => Math.max(...v.map(Math.abs));

test('arrives exactly on every key', () => {
  for (const k of KEYS) {
    const f = FRAMES[k.frame];
    const p = at(k.t);
    const want = f.toAbs(p.at.clone().set(...k.at));
    assert.ok(p.at.distanceTo(want) < 1e-8 * k.dist * f.unit, 'target at ' + k.t);
    assert.ok(Math.abs(p.dist / (k.dist * f.unit) - 1) < 1e-10, 'distance at ' + k.t);
    assert.ok(Math.abs(p.az - k.az) + Math.abs(p.el - k.el) < 1e-9);
  }
});

test('speed is continuous across keys at every scale', () => {
  const e = 1e-4;
  for (const { t } of KEYS.slice(1, -1)) {
    const before = difference(at(t - e), at(t)).map((v) => v / e);
    const beyond = difference(at(t), at(t + e)).map((v) => v / e);
    assert.ok(biggest(before.map((v, i) => v - beyond[i])) < 2e-2, `jump in speed at ${t}`);
  }
});

test('acceleration is continuous across keys too', () => {
  const e = 1e-3;
  const acceleration = (t) => {
    const a = difference(at(t - e), at(t)), b = difference(at(t), at(t + e));
    return b.map((v, i) => (v - a[i]) / (e * e));
  };
  for (const { t } of KEYS.slice(1, -1)) {
    const before = acceleration(t - 2 * e), beyond = acceleration(t + 2 * e);
    assert.ok(biggest(before.map((v, i) => v - beyond[i])) < 0.3, `jump in acceleration at ${t}`);
  }
});

test('no jitter at a nanometre', () => {
  // Third differences at 120 Hz, in distances to the subject: far below a thousandth of a pixel.
  const p = [0, 1, 2, 3].map((i) => at(25 + i / 120));
  const d = [0, 1, 2].map((i) => apparent(p[i], p[i + 1]));
  for (const c of [0, 1, 2]) assert.ok(Math.abs(d[2][c] - 2 * d[1][c] + d[0][c]) < 1e-5);
});

test('never passes a key it turns round at, and never overshoots a stop', () => {
  for (let i = 0; i < KEYS.length - 1; i++) {
    const a = at(KEYS[i].t), b = at(KEYS[i + 1].t);
    for (let s = 0; s <= 1; s += 0.02) {
      const p = at(KEYS[i].t + s * (KEYS[i + 1].t - KEYS[i].t));
      for (const c of ['dist', 'az', 'el', 'size', 'fov']) {
        const slack = 1e-9 * Math.max(1, Math.abs(a[c]));
        assert.ok(p[c] >= Math.min(a[c], b[c]) - slack && p[c] <= Math.max(a[c], b[c]) + slack, `${c} after key ${i}`);
      }
    }
  }
});

test('a zoom from rest to rest keeps one point still on screen', () => {
  const zoom = new CameraPath([
    { t: 0, frame: 'macro', at: [0, 5, 0], az: 20, el: 10, dist: 50 },
    { t: 5, frame: 'macro', at: [3, 6, 9], az: 20, el: 10, dist: 0.5 },
  ]);
  const see = (t) => aim(zoom.sample(t, newPose()));
  const a = see(0), b = see(5);
  const fixed = a.at.clone().add(b.at.clone().sub(a.at).divideScalar(1 - b.dist / a.dist));
  const place = (p) => fixed.clone().sub(p.eye).divideScalar(p.dist);
  for (const t of [1, 2, 3, 4]) assert.ok(place(see(t)).distanceTo(place(a)) < 1e-9);
});

test('glide pulls back to travel and lands on both ends', () => {
  const a = { t: 0, frame: 'die', at: [0, 1.2, 0], az: 0, el: 40, dist: 5 }, b = { t: 4, frame: 'die', at: [80, 1.2, 40], az: 30, el: 60, dist: 5 };
  const keys = [a, ...glide(a, b), b];
  const p = new CameraPath(keys);
  const middle = p.sample(2, newPose());
  assert.ok(middle.dist > 4 * 5e-4, 'pulled back');
  assert.ok(Math.abs(p.sample(4, newPose()).dist / 5e-4 - 1) < 1e-9);
});

test('a free camera survives the round trip through a pose', () => {
  const p = at(12.3);
  const q = aim(poseOf({ pos: p.eye.clone(), quat: p.quat.clone(), size: p.size, fov: p.fov }, p.focus));
  assert.ok(q.eye.distanceTo(p.eye) < 1e-12 && Math.abs(q.quat.dot(p.quat)) > 1 - 1e-12);
  const back = aim(pullBack(at(20), q, 1));
  assert.ok(back.eye.distanceTo(p.eye) < 1e-12 && Math.abs(back.quat.dot(p.quat)) > 1 - 1e-12);
});
