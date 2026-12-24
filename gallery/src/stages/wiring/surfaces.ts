import * as THREE from 'three/webgpu';
import { CELL_Z, DEVICE, FINS, LATTICE, METALS, PADS, PLATE, SHELLS } from '../../data/wiring';
import { type N, T } from '../../render/tsl';
import { FIN_ROUND, Kind } from './devices';
import { above, CROSSING, GATE_NETS, TRACK_COUNT } from './layout';
import { Canyon, CanyonMaterial, rgb } from './light';
import { Face, Part } from './mesh';

const {
  abs, attribute, dot, exp, float, floor, Fn, fract, hash, If, int, interleavedGradientNoise, ivec2, length, max, min, mix, normalize, normalLocal,
  positionLocal, screenCoordinate, sign, smoothstep, step, textureLoad, transformNormalToView, uint, uniformArray, vec2, vec3,
} = T;

const data = (): N => attribute('aData', 'vec4');
const kindOf = (): N => attribute('aKind', 'vec4');
const hex = (c: string): N => rgb(new THREE.Color(c));

const COPPER = hex('#d67a4a');
const LINER = hex('#3b3836');
/** what little light the insulator scatters, and the film under every metal layer */
const GLASS = vec3(0.017, 0.028, 0.039), FILM = hex('#8c9db3');

const cellHash = (c: N): N => {
  const h = uint(int(c.x)).mul(uint(73856093)).bitXor(uint(int(c.y)).mul(uint(19349663))).bitXor(uint(int(c.z)).mul(uint(83492791)));
  return vec3(hash(h), hash(h.add(uint(7919))), hash(h.add(uint(104729))));
};

/** Crystal grains: the random vector of the grain that p lies in. */
const grain: N = Fn(([p]: N[]) => {
  const cell = floor(p).toVar(), f = fract(p).toVar(), near = step(0.5, f).mul(2).sub(1).toVar();
  const best = float(9).toVar(), id = vec3(0).toVar();
  for (let i = 0; i < 8; i++) {
    const o = vec3(near.x.mul(i & 1), near.y.mul((i >> 1) & 1), near.z.mul((i >> 2) & 1));
    const r = cellHash(cell.add(o)).toVar();
    const d = o.add(r).sub(f).toVar(), l = dot(d, d).toVar(), closer = l.lessThan(best).toVar();
    id.assign(closer.select(r, id));
    best.assign(closer.select(l, best));
  }
  return id;
});

/** Copper with a dark liner on its sides and underside, and grains as large as the wire allows. */
export function copper(canyon: Canyon): CanyonMaterial {
  const m = new CanyonMaterial(canyon), d = data(), k = kindOf(), p = positionLocal;
  // The seed of a wire along z is shifted by one, so that a single number also tells its direction.
  const w = k.y, h = k.z, part = k.x, turned = step(1, k.w), seed = k.w.sub(turned);
  const pixel = length(canyon.uCam.sub(p)).mul(canyon.uPixel);
  const cap = part.greaterThan(Part.cap - 0.5).and(part.lessThan(Part.cap + 0.5)), pad = part.greaterThan(Part.pad - 0.5);

  const size = min(w, h).mul(0.4), close = smoothstep(0.5, 0.12, pixel.div(size));
  const id = grain(p.div(size).add(seed.mul(37))).toVar();
  const n = normalLocal;
  // Polishing leaves every wire very slightly hollow, which draws a gradient across its crown.
  const hollow = mix(vec3(0, 0, 1), vec3(1, 0, 0), turned).mul(d.z).mul(pad.or(cap).select(0, -0.085));
  const tilt = id.sub(0.5).mul(0.035).mul(close).add(hollow);
  m.normalNode = normalize(transformNormalToView(normalize(n.add(tilt.sub(n.mul(dot(tilt, n)))))));

  // On a cut end the liner shows as a thin dark line round three sides.
  const skin = max(w.mul(0.045), 1.6);
  const inset = min(abs(d.z).oneMinus().mul(w).mul(0.5), d.w.mul(h));
  const soft = max(pixel.mul(0.7), skin.mul(0.15));
  const section = smoothstep(skin.sub(soft), skin.add(soft), inset);
  const crown = smoothstep(0.2, 0.62, n.y);
  const bare = pad.select(1, cap.select(section, crown)).toVar();
  const shade = mix(1, id.x.mul(0.14).add(0.93), close).mul(seed.mul(0.16).add(0.92));
  m.colorNode = mix(LINER, COPPER.mul(shade), bare);
  m.metalnessNode = float(1);
  m.roughnessNode = mix(float(0.42), float(0.24).add(id.y.sub(0.5).mul(0.07).mul(close)).add(close.oneMinus().mul(0.05)), bare);

  // The pulse runs in the copper: brightest along the crown, a trace on the sides.
  const along = exp(d.z.mul(d.z).mul(-7));
  const shape = cap.select(section.mul(0.75), mix(float(0.05), along, crown));
  m.emit(canyon.pulses.emission(d.x, d.y, shape));
  return m;
}

/** Rows of the layer table for the shader. Row 0 is the transistor layer, row i + 1 is Mi. */
function layerTable(): { size: N; place: N } {
  const size = [new THREE.Vector4(0, DEVICE.gateTop, DEVICE.gateLength + 2 * DEVICE.spacer, DEVICE.gatePitch)];
  const place = [new THREE.Vector4(0, 1, 0, 0)];
  for (const m of METALS) {
    size.push(new THREE.Vector4(m.z0, m.t, m.w, m.pitch));
    place.push(new THREE.Vector4(m.phase, m.axis === 'z' ? 1 : 0, m.open.hx, CROSSING / (above(m).hx - m.open.hx)));
  }
  size.push(new THREE.Vector4(PADS.z0, PADS.t, PADS.diameter, PADS.pitch));
  place.push(new THREE.Vector4(PADS.phase, 0, PADS.open.hx, 0));
  return { size: uniformArray(size, 'vec4'), place: uniformArray(place, 'vec4') };
}

/**
 * The insulator: nearly black, polished glass. Looking into it, a ray bends at the surface and is
 * followed to the first wire in the two layers it can meet, which is enough to give it real depth.
 */
export function glass(canyon: Canyon, tracks: Float32Array): CanyonMaterial {
  const m = new CanyonMaterial(canyon), d = data(), p = positionLocal;
  const table = layerTable();
  const map = new THREE.DataTexture(tracks as Float32Array<ArrayBuffer>, TRACK_COUNT, METALS.length * 2, THREE.RGBAFormat, THREE.FloatType);
  map.needsUpdate = true;

  m.takesGlow = false;
  const layer = int(d.x.add(0.5)), face = d.y, side = d.z;
  const v = normalize(p.sub(canyon.uCam)).toVar();
  const n = normalLocal;
  const pixel = length(canyon.uCam.sub(p)).mul(canyon.uPixel).toVar();

  // The etch-stop film under every metal layer shows on the walls as a fine paler line.
  const s = table.size.element(layer.add(1)), film = max(s.y.mul(0.07), 4);
  const soft = max(pixel, film.mul(0.12));
  const onWall = face.greaterThan(Face.wallX - 0.5).and(face.lessThan(Face.wallZ + 0.5)).select(1, 0);
  const line = smoothstep(s.x.sub(film).sub(soft), s.x.sub(film).add(soft), p.y).mul(smoothstep(s.x.add(soft), s.x.sub(soft), p.y)).mul(onWall)
    .mul(smoothstep(0.9, 0.3, pixel.div(film)).mul(0.8).add(0.2));

  const inside: N = Fn(() => {
    const r = v.refract(normalize(n), 1 / 1.46).toVar();
    const size = table.size.element(layer.add(1)).toVar(), place = table.place.element(layer.add(1)).toVar();
    const lower = table.size.element(layer).toVar(), lowPlace = table.place.element(layer).toVar();
    const depth = float(1e9).toVar(), towards = vec3(0, 1, 0).toVar(), light = vec3(0).toVar();

    const level = face.lessThan(Face.floor + 0.5);
    const wallX = face.greaterThan(Face.wallX - 0.5).and(face.lessThan(Face.wallX + 0.5));
    const wall = face.greaterThan(Face.wallX - 0.5).and(face.lessThan(Face.wallZ + 0.5));

    // Looking down through a terrace: the crowns of the layer below.
    const drop = p.y.sub(lower.x.add(lower.y)).div(max(r.y.negate(), 0.05));
    const q = p.add(r.mul(drop)).toVar();
    const across = lowPlace.y.greaterThan(0.5).select(q.x, q.z), along = lowPlace.y.greaterThan(0.5).select(q.z, q.x);
    const lane = across.div(lower.w).sub(lowPlace.x), k = floor(lane.add(0.5));
    const off = abs(lane.sub(k)).mul(lower.w), blur = max(pixel, lower.z.mul(0.04));
    const luck = hash(uint(int(k).add(512)).add(uint(layer).mul(uint(4099))));
    const broken = smoothstep(0.44, 0.47, abs(fract(along.div(lower.w.mul(luck.mul(9).add(8))).add(luck)).sub(0.5))).oneMinus();
    const crown = smoothstep(lower.z.mul(0.5).add(blur), lower.z.mul(0.5).sub(blur), off).mul(step(0.12, luck)).mul(broken);
    const seenBelow = crown.mul(exp(drop.div(lower.w.mul(-1.1)))).mul(level.select(1, 0));

    // Looking into a wall: the flanks of wires that run into it, or the first wire that runs along it.
    const u = wallX.select(p.z, p.x), du = wallX.select(r.z, r.x), dn = max(wallX.select(abs(r.x), abs(r.z)), 0.02);
    const hidden = float(0).toVar();
    If(wall, () => {
      const look = (s: N, at: N, index: N): void => {
        const turned = at.y.greaterThan(0.5), into = wallX.select(turned.not(), turned);
        const cell = u.div(s.w).sub(at.x), next = floor(cell).add(du.greaterThan(0).select(1, 0));
        const row = index.mul(2).add(side.greaterThan(0).select(1, 0));
        const entry = textureLoad(map, ivec2(int(next).add(TRACK_COUNT / 2).clamp(0, TRACK_COUNT - 1), row.clamp(0, METALS.length * 2 - 1))).toVar();
        const flank = next.add(at.x).add(du.greaterThan(0).select(entry.x, entry.y)).mul(s.w).sub(u);
        const there = entry.y.greaterThan(entry.x);
        const t1 = flank.div(abs(du).lessThan(1e-3).select(1e-3, du));
        const first = floor(abs(wallX.select(p.x, p.z)).div(s.w).sub(at.x)).add(1).add(at.x).mul(s.w).sub(s.z.mul(0.5)).sub(abs(wallX.select(p.x, p.z)));
        const t2 = max(first, s.w.mul(0.02)).div(dn);
        const t = into.select(t1, t2).clamp(-1, s.w.mul(30)), y = p.y.add(r.y.mul(t));
        const soft = max(pixel, s.y.mul(0.03));
        const within = smoothstep(s.x.sub(soft), s.x.add(soft), y).mul(smoothstep(s.x.add(s.y).add(soft), s.x.add(s.y).sub(soft), y));
        const ok = into.select(there.select(1, 0), 1).mul(t.greaterThan(0).select(1, 0)).mul(within);
        const strength = ok.mul(exp(t.div(s.w.mul(-1.3)))).toVar();
        const better = strength.greaterThan(hidden).toVar();
        depth.assign(better.select(t, depth));
        towards.assign(better.select(into.select(wallX.select(vec3(0, 0, sign(du).negate()), vec3(sign(du).negate(), 0, 0)), normalize(n)), towards));
        hidden.assign(max(hidden, strength));
        light.addAssign(canyon.pulses.emission(into.select(entry.z, 0), entry.w.sub(t.mul(dn).mul(at.w)), strength.mul(0.07)));
      };
      look(size, place, layer);
      look(lower, lowPlace, layer.sub(1));
    });
    const amount = seenBelow.add(hidden).toVar();

    const at = p.add(r.mul(level.select(drop, depth))).toVar();
    const shine = canyon.ambient(p, n).mul(2.2).toVar();
    const { color } = canyon.rim(p, n);
    shine.addAssign(color.mul(0.05));
    canyon.lamps(at, (to, c) => shine.addAssign(c.mul(dot(to, towards).mul(0.5).add(0.5)).mul(0.32)));
    shine.addAssign(canyon.glow(p).color.mul(0.035));
    // The insulator swallows blue last, so what lies deeper looks colder.
    const path = level.select(drop.div(lower.w), depth.div(size.w)).clamp(0, 6);
    const copperLight = COPPER.mul(shine).mul(amount).mul(exp(path.mul(vec3(-1.5, -0.95, -0.7)))).mul(0.55);
    const body = GLASS.mul(shine.add(0.012)).mul(amount.mul(0.7).oneMinus());
    return light.add(copperLight).add(mix(body, FILM.mul(shine.add(0.02)), line.mul(0.5)));
  })();
  m.insideNode = inside.mul(dot(v, n).abs().oneMinus().pow(5).oneMinus());

  const facet = face.greaterThan(Face.edge - 0.5).and(face.lessThan(Face.edge + 0.5));
  // The slope down to the surface of the die is not glass but dull metal, or it would be a black band.
  const skirt = max(abs(p.x), abs(p.z)).greaterThan(PLATE - 1);
  m.colorNode = skirt.select(FILM.mul(0.12), mix(hex('#07090d'), FILM, line.mul(0.5)));
  m.metalnessNode = skirt.select(0.9, 0);
  m.roughnessNode = skirt.select(0.55, mix(facet.select(0.1, face.greaterThan(Face.plate - 0.5).select(0.3, 0.15)), float(0.4), line));
  return m;
}

const SILICON = hex('#5a6474'), OXIDE = hex('#0b1118'), HIGH_K = hex('#8a7a5a'), TIN = hex('#7d7370'), FILL = hex('#a9b1bc'), NITRIDE = hex('#232b36');
const EPI_N = hex('#46638c'), EPI_P = hex('#7f5f86'), CONTACT = hex('#8d949f');

/** Signed distance from the surface of one fin and the silicon below it. */
function finDistance(p: N, z: number): N {
  const h = DEVICE.finWidth / 2, r = FIN_ROUND;
  const spread = max(p.y.negate(), 0).mul(0.07);
  const x = abs(p.z.sub(z)).sub(float(h - r).add(spread)), y = p.y.sub(DEVICE.finHeight - r);
  return length(max(vec2(x, y), 0)).add(min(max(x, y), 0)).sub(r);
}

/** The transistors. Cut faces show the real order of layers, worked out from distances to the silicon. */
export function devices(canyon: Canyon): CanyonMaterial {
  const m = new CanyonMaterial(canyon), d = data(), k = kindOf(), p = positionLocal, n = normalLocal;
  const pixel = length(canyon.uCam.sub(p)).mul(canyon.uPixel).toVar();
  const is = (kind: Kind): N => k.x.greaterThan(kind - 0.5).and(k.x.lessThan(kind + 0.5));

  const toFin = FINS.map((z) => finDistance(p, z)).reduce((a, b) => min(a, b)).toVar();
  const nearest = (centre: number, half: number): N => abs(p.z.sub(centre)).sub(half);
  const pairs = min(nearest(DEVICE.finPitch / 2, 14), nearest(2 * CELL_Z - DEVICE.finPitch / 2, 14), nearest(105, 14));
  const bulkTop = pairs.greaterThan(0).select(-DEVICE.trenchWide, -DEVICE.trench);
  const soft = max(pixel.mul(0.6), 0.09).toVar();
  const edge = (distance: N, at: number): N => smoothstep(soft.negate(), soft, distance.sub(at));

  // Inside a gate: thin layers follow the fin, the floor and both spacers; metal fills what is left.
  const cell = p.x.div(DEVICE.gatePitch), offset = abs(cell.sub(floor(cell.add(0.5)))).mul(DEVICE.gatePitch);
  const toSpacer = float(DEVICE.gateLength / 2).sub(offset);
  const lining = min(toFin.sub(SHELLS.oxide), min(toSpacer, p.y)).toVar();
  const gate = mix(mix(HIGH_K, TIN, edge(lining, SHELLS.highK)), FILL, edge(lining, SHELLS.highK + SHELLS.workFunction));
  const filled = edge(lining, SHELLS.highK + SHELLS.workFunction).toVar();
  const metal = edge(lining, SHELLS.highK).toVar();
  const spacer = edge(toSpacer.negate(), 0).toVar();
  const buried = smoothstep(soft, soft.negate(), p.y).toVar();
  const oxide = edge(toFin, SHELLS.oxide).oneMinus().toVar();
  const silicon = max(edge(toFin, 0).oneMinus(), smoothstep(soft, soft.negate(), p.y.sub(bulkTop))).toVar();

  // Deposited metal is made of tiny crystals too; they keep a large cut face from looking painted.
  const close = smoothstep(1.6, 0.4, pixel), speck = grain(p.div(vec3(3.1, 4.3, 3.1))).sub(0.5).mul(close).toVar();
  const upper = mix(mix(gate, OXIDE.mul(3), oxide), NITRIDE, spacer);
  const section = mix(mix(upper, OXIDE, buried), SILICON, silicon.mul(spacer.mul(buried.oneMinus()).oneMinus())).toVar();
  const conducts = metal.mul(oxide.oneMinus()).mul(spacer.oneMinus()).mul(buried.oneMinus()).toVar();
  const crystal = silicon.mul(spacer.mul(buried.oneMinus()).oneMinus());

  const bend = speck.mul(conducts).mul(0.022).mul(is(Kind.section).select(1, 0));
  m.normalNode = normalize(transformNormalToView(normalize(n.add(bend.sub(n.mul(dot(bend, n)))))));

  const isSection = is(Kind.section), isFin = is(Kind.fin), isEpi = is(Kind.epi), isContact = is(Kind.contact), isTrench = is(Kind.trench), isBulk = is(Kind.bulk), isBack = is(Kind.back);
  const doped = mix(EPI_N, EPI_P, step(p.z, CELL_Z));
  m.colorNode = isSection.select(section.mul(speck.x.mul(conducts).mul(0.16).add(1)), isEpi.select(doped, isContact.select(CONTACT, isTrench.select(OXIDE, isBack.select(SILICON.mul(0.2), SILICON)))));
  m.metalnessNode = isSection.select(max(conducts, crystal.mul(0.55)), isTrench.select(0, isContact.select(1, isEpi.select(0.7, 0.55))));
  m.roughnessNode = isSection.select(mix(mix(float(0.24), float(0.3), conducts), float(0.2), crystal), isTrench.select(0.14, isBulk.select(0.16, isContact.select(0.32, isEpi.select(0.22, 0.24)))));

  // Oxide is clear: the feet of the fins can be followed down into it.
  const v = normalize(p.sub(canyon.uCam)).toVar();
  const feet: N = Fn(() => {
    const r = v.refract(vec3(0, 1, 0), 1 / 1.46).toVar(), q = p.toVar(), gone = float(0).toVar();
    for (let i = 0; i < 6; i++) {
      const near = FINS.map((z) => finDistance(q, z)).reduce((a, b) => min(a, b));
      const s = max(near, 0.02).toVar();
      q.addAssign(r.mul(s));
      gone.addAssign(s);
    }
    const hit = smoothstep(1.2, 0.2, FINS.map((z) => finDistance(q, z)).reduce((a, b) => min(a, b)));
    return SILICON.mul(hit).mul(exp(gone.div(-16))).mul(canyon.ambient(p, n).mul(3).add(canyon.glow(p).color.mul(0.05)));
  })();
  m.insideNode = isTrench.select(feet, vec3(0));

  m.emit(isSection.select(charge(canyon, filled.mul(conducts)), vec3(0))
    .add(isFin.select(sparks(canyon), vec3(0)))
    .add(isSection.select(arrivals(canyon).mul(crystal).mul(step(0, p.y)), vec3(0)))
    .add(canyon.pulses.emission(isContact.select(d.x, 0), d.y, float(0.5))));

  // Where the crystal takes over, the solid dissolves pixel by pixel and the temporal filter blends it.
  const face = isSection.and(n.x.greaterThan(0.5)).and(p.x.greaterThan(-0.05));
  const shell = finDistance(p, LATTICE.z).lessThan(LATTICE.shell).and(p.y.greaterThan(0));
  const roll = fract(interleavedGradientNoise(screenCoordinate.xy).add(canyon.shadow.uTurn.mul(0.618)));
  m.maskNode = face.and(shell).and(roll.lessThan(canyon.uAtoms)).not();
  return m;
}

/** The two gates that are wired up light from their contact outwards when a pulse arrives. */
function charge(canyon: Canyon, where: N): N {
  const p = positionLocal, away = abs(p.z.sub(CELL_Z)), pitch = DEVICE.gatePitch;
  const near = (x: number): N => step(abs(p.x.sub(x)), 8);
  const ours = step(p.z, CELL_Z + DEVICE.cellHeight / 2).mul(step(CELL_Z - DEVICE.cellHeight / 2, p.z));
  return canyon.pulses.wash(GATE_NETS.a, away).mul(near(0)).add(canyon.pulses.wash(GATE_NETS.b, away).mul(near(pitch))).mul(where).mul(ours);
}

/** Electrons: small quick sparks that run along a fin while its gate is open. */
function sparks(canyon: Canyon): N {
  const p = positionLocal, { pulses } = canyon, pitch = DEVICE.gatePitch;
  const lane = floor(p.y.div(2.6)), luck = hash(uint(int(lane).add(64)).add(uint(int(p.z.add(400))).mul(uint(131))));
  const run = p.x.sub(pulses.uTime.mul(luck.mul(46).add(62))).div(19).add(luck.mul(17));
  const dx = fract(run).sub(0.8).mul(19), dy = fract(p.y.div(2.6)).sub(0.5).mul(2.6);
  const alive = step(0.42, hash(uint(int(floor(run)).add(4096)).add(uint(int(lane).add(64)).mul(uint(977)))));
  const core = exp(dx.mul(dx).add(dy.mul(dy)).mul(-3.2));
  const trail = exp(dx.div(3.4)).mul(step(dx, 0)).mul(exp(dy.mul(dy).mul(-2.4))).mul(0.16);
  const open = pulses.open(GATE_NETS.a).mul(step(abs(p.x), pitch * 0.86)).add(pulses.open(GATE_NETS.b).mul(step(abs(p.x.sub(pitch)), pitch * 0.86))).clamp(0, 1);
  const ours = step(abs(p.z.sub(CELL_Z)), DEVICE.cellHeight / 2);
  return vec3(0.72, 0.95, 1).mul(core.mul(14).add(trail.mul(5))).mul(alive).mul(open).mul(ours).mul(smoothstep(4, 9, p.y));
}

/** The same electrons seen end-on, where they reach the cut face of the fin. */
function arrivals(canyon: Canyon): N {
  const p = positionLocal, { pulses } = canyon;
  const cell = floor(p.yz.div(2.3)), seed = uint(int(cell.x).add(64)).add(uint(int(cell.y).add(64)).mul(uint(977)));
  const luck = hash(seed), f = fract(p.yz.div(2.3)).sub(vec2(hash(seed.add(uint(31))), hash(seed.add(uint(57)))).mul(0.6).add(0.2)).mul(2.3);
  const beat = pulses.uTime.mul(luck.mul(2).add(2.6)).add(luck.mul(31)), age = fract(beat);
  const alive = step(0.6, hash(uint(int(floor(beat))).add(uint(int(luck.mul(4096))))));
  return vec3(0.72, 0.95, 1).mul(exp(dot(f, f).mul(-14))).mul(exp(age.mul(-7))).mul(alive).mul(9).mul(pulses.open(GATE_NETS.a)).mul(step(p.x, 0.5)).mul(canyon.uAtoms.oneMinus());
}
