/**
 * nkba-clearance-checker
 * Zero-dependency 2D convex-footprint spatial clearance geometry engine
 * implementing NKBA & AIA residential circulation and appliance standards.
 *
 * Extracted from RoomRenovation.ai (https://roomrenovation.ai/3d-room-planner/)
 * Licensed under the MIT License — CodeAustral LLC.
 */

export const M_PER_IN = 0.0254;
export const M_PER_FT = 0.3048;

export const THRESHOLDS = Object.freeze({
  doorClearanceM: 0.914,       // 36 in — entry door swing & approach clearance
  kitchenAisleM: 1.067,        // 42 in — NKBA single-cook kitchen work aisle
  diningPulloutM: 0.762,       // 30 in — dining chair pull-out from wall
  primaryWalkwayM: 0.914,      // 36 in — primary circulation walkway
  coffeeReachMinM: 0.305,      // 12 in — minimum acceptable coffee table gap (ideal 14–18 in)
  coffeeReachMaxM: 0.610,      // 24 in — maximum acceptable coffee table gap (ideal 14–18 in)
  coffeeReachIdealMinM: 0.356, // 14 in — ideal reach lower bound
  coffeeReachIdealMaxM: 0.457, // 18 in — ideal reach upper bound
  wallTrimToleranceM: 0.10,    // 10 cm — headboard / sofa back flush-to-wall tolerance
  elevationCutoffM: 0.25,      // 25 cm — wall-mounted / elevated fixtures ignored
});

const EPS = 1e-9;
const RAD = Math.PI / 180;
const SOFAS = new Set(['sofa', 'sectional']);
const BEDS = new Set(['bed', 'bunk_bed']);
const KITCHEN_RUNS = new Set(['kitchen_counter', 'kitchen_sink', 'stove', 'fridge']);
const DINING_TABLES = new Set(['table', 'round_table', 'bar_table']);
const SIDES = [
  ['right', 'u', 1],
  ['left', 'u', -1],
  ['front', 'v', 1],
  ['back', 'v', -1],
];

const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const chord = ({ start, end }) => Math.hypot(end[0] - start[0], end[1] - start[1]);

/**
 * Formats a distance in metres as rounded whole inches (e.g. 0.9144 -> "36″").
 * @param {number} metres
 * @returns {string}
 */
export const formatInches = (metres) => Math.round(metres / M_PER_IN) + '″';

/**
 * Local orthonormal plan axes for a piece rotated by `rotation` degrees about +Y.
 * Width runs along `u = [cos r, -sin r]`; depth runs along `v = [sin r, cos r]`.
 */
export function axes(rotation = 0) {
  const r = rotation * RAD;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return { u: [c, -s], v: [s, c] };
}

/**
 * Four oriented 2D footprint corners `[x, z]` in plan metres.
 */
export function corners({ x, z, width, depth, rotation = 0 }) {
  const { u, v } = axes(rotation);
  const w = width / 2;
  const d = depth / 2;
  return [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([i, j]) => [
    x + u[0] * w * i + v[0] * d * j,
    z + u[1] * w * i + v[1] * d * j,
  ]);
}

// --- Wall path & curved wall helpers ---

export const wallSweep = (wall) => (wall.assembly?.sweep || 0) * RAD;

export const wallRadius = (wall) =>
  chord(wall) / (2 * Math.sin(Math.abs(wallSweep(wall)) / 2));

export const wallPathLength = (wall) =>
  wallSweep(wall) ? wallRadius(wall) * Math.abs(wallSweep(wall)) : chord(wall);

/**
 * Evaluates a point along a straight or curved wall at `offset` metres from `wall.start`.
 */
export function wallPoint(wall, offset, normal = 0) {
  const len = chord(wall);
  const dx = (wall.end[0] - wall.start[0]) / (len || 1);
  const dz = (wall.end[1] - wall.start[1]) / (len || 1);
  const sweep = wallSweep(wall);
  if (!sweep || !len) {
    return [
      wall.start[0] + dx * offset - dz * normal,
      wall.start[1] + dz * offset + dx * normal,
    ];
  }
  const radius = wallRadius(wall) * Math.sign(sweep);
  const angle = offset / radius - sweep / 2;
  const x = radius * (Math.sin(angle) + Math.sin(sweep / 2)) - normal * Math.sin(angle);
  const z = radius * (Math.cos(sweep / 2) - Math.cos(angle)) + normal * Math.cos(angle);
  return [wall.start[0] + dx * x - dz * z, wall.start[1] + dz * x + dx * z];
}

export function wallPath(wall, from = 0, to = wallPathLength(wall), normal = 0) {
  const sweep = wallSweep(wall);
  const steps = sweep
    ? Math.max(1, Math.ceil((Math.abs(sweep) * (to - from)) / wallPathLength(wall) / 0.1))
    : 1;
  return Array.from({ length: steps + 1 }, (_, i) =>
    wallPoint(wall, from + ((to - from) * i) / steps, normal),
  );
}

/**
 * Tessellates a curved wall into straight line spans; straight walls return `[wall]`.
 */
export function wallSpans(wall) {
  if (!wallSweep(wall)) return [wall];
  const path = wallPath(wall);
  return path.slice(1).map((end, i) => ({
    ...wall,
    assembly: undefined,
    start: path[i],
    end,
  }));
}

// --- Room outline & polygon helpers ---

function convexHull(points) {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o, a, b) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  const upper = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) {
      lower.pop();
    }
    lower.push(q);
  }
  for (const q of p.reverse()) {
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) {
      upper.pop();
    }
    upper.push(q);
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

function outlineFromWalls(walls) {
  const near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.25;
  const left = walls.slice(1).map((w) => wallPath(w));
  const chain = wallPath(walls[0]);
  while (left.length) {
    const tail = chain[chain.length - 1];
    const i = left.findIndex((path) => near(path[0], tail) || near(path[path.length - 1], tail));
    if (i < 0) return convexHull(walls.flatMap((w) => wallPath(w)));
    const [path] = left.splice(i, 1);
    const ordered = near(path[0], tail) ? path : [...path].reverse();
    chain.push(...ordered.slice(1));
  }
  if (!near(chain[0], chain[chain.length - 1])) {
    return convexHull(walls.flatMap((w) => wallPath(w)));
  }
  chain.pop();
  return chain;
}

/**
 * Generates the 4 standard rectangular walls:
 * 0 back (z=0), 1 right (x=width), 2 front (z=depth), 3 left (x=0).
 */
export function rectangleWalls(room) {
  const height = room.height ?? 2.7432;
  return [
    { id: 'wall-0', start: [0, 0], end: [room.width, 0] },
    { id: 'wall-1', start: [room.width, 0], end: [room.width, room.depth] },
    { id: 'wall-2', start: [0, room.depth], end: [room.width, room.depth] },
    { id: 'wall-3', start: [0, 0], end: [0, room.depth] },
  ].map((w) => ({ ...w, height, thickness: 0.12 }));
}

/**
 * Normalizes either a rectangular room (`width` x `depth`) or a scanned/arbitrary
 * polygon room (`room.plan.walls`) into `{ walls, openings, floor, floors, zones, scanned }`.
 */
export function roomOutline(room) {
  if (!room || typeof room !== 'object') {
    throw new TypeError('room must be an object');
  }
  if (room.plan?.walls?.length >= 3) {
    const zones = (room.plan.zones || []).filter((z) => z.floor?.length >= 3);
    const floor =
      room.plan.floor?.length >= 3
        ? room.plan.floor
        : zones.length
          ? convexHull(zones.flatMap((z) => z.floor))
          : outlineFromWalls(room.plan.walls);
    const defaultHeight = room.height ?? 2.7432;
    return {
      walls: room.plan.walls.map((w) => ({
        ...w,
        height: w.height || defaultHeight,
        thickness: w.thickness || 0.12,
      })),
      openings: room.plan.openings || [],
      floor,
      floors: zones.length ? zones.map((z) => z.floor) : [floor],
      zones,
      scanned: true,
    };
  }
  if (!(Number.isFinite(room.width) && room.width > 0 && Number.isFinite(room.depth) && room.depth > 0)) {
    throw new RangeError('room must define positive numeric width and depth, or plan.walls with at least 3 walls');
  }
  const floor = [
    [0, 0],
    [room.width, 0],
    [room.width, room.depth],
    [0, room.depth],
  ];
  return {
    walls: rectangleWalls(room),
    openings: (room.openings || []).map((o) => ({
      ...o,
      wallId: o.wallId ?? 'wall-' + o.wall,
    })),
    floor,
    floors: [floor],
    zones: [],
    scanned: false,
  };
}

/**
 * Even-odd ray casting point-in-polygon test.
 */
export function pointInPolygon([x, z], poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i];
    const [xj, zj] = poly[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

// --- SAT sweep, overlap, gaps & nearest witness segment ---

function project(poly, n) {
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of poly) {
    const k = dot(p, n);
    if (k < lo) lo = k;
    if (k > hi) hi = k;
  }
  return [lo, hi];
}

function normals(poly) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const [ax, az] = poly[i];
    const [bx, bz] = poly[(i + 1) % poly.length];
    const len = Math.hypot(bx - ax, bz - az);
    if (len > EPS) out.push([-(bz - az) / len, (bx - ax) / len]);
  }
  return out;
}

/**
 * Swept-SAT distance convex polygon `a` can translate along unit vector `dir`
 * before contacting convex polygon or line segment `b`. Returns `Infinity` if
 * the sweep never intersects `b`.
 */
export function sweepDistance(a, b, dir) {
  let enter = -Infinity;
  let exit = Infinity;
  for (const n of [...normals(a), ...normals(b)]) {
    const [a0, a1] = project(a, n);
    const [b0, b1] = project(b, n);
    const speed = dot(dir, n);
    if (Math.abs(speed) < 1e-9) {
      if (a1 <= b0 + 1e-6 || b1 <= a0 + 1e-6) return Infinity;
      continue;
    }
    const t0 = (b0 - a1) / speed;
    const t1 = (b1 - a0) / speed;
    enter = Math.max(enter, Math.min(t0, t1));
    exit = Math.min(exit, Math.max(t0, t1));
    if (enter > exit) return Infinity;
  }
  if (exit <= 1e-7) return Infinity;
  return Math.max(0, enter);
}

/**
 * Clear swept distance from each of `piece`'s 4 local sides (`right`, `left`, `front`, `back`)
 * to the nearest obstacle in `obs` within `reach` metres.
 */
export function gaps(piece, obs, { reach = 8 } = {}) {
  const { u, v } = axes(piece.rotation);
  const poly = corners(piece);
  return SIDES.map(([side, axis, sign]) => {
    const dir = (axis === 'u' ? u : v).map((c) => c * sign);
    let best = null;
    for (const o of obs) {
      const d = sweepDistance(poly, o.poly, dir);
      if (d <= reach && (!best || d < best.distance)) best = { distance: d, o };
    }
    if (!best) return { side, axis, dir, distance: Infinity, obstacle: null };
    const across = axis === 'u' ? v : u;
    const half = (axis === 'u' ? piece.depth : piece.width) / 2;
    const reachOut = (axis === 'u' ? piece.width : piece.depth) / 2;
    const centre = dot([piece.x, piece.z], across);
    const [o0, o1] = project(best.o.poly, across);
    const lo = Math.max(-half, o0 - centre);
    const hi = Math.min(half, o1 - centre);
    const s =
      lo <= hi
        ? (lo + hi) / 2
        : Math.max(-half, Math.min(half, (o0 + o1) / 2 - centre));
    const from = [
      piece.x + dir[0] * reachOut + across[0] * s,
      piece.z + dir[1] * reachOut + across[1] * s,
    ];
    return {
      side,
      axis,
      dir,
      distance: best.distance,
      obstacle: { kind: best.o.kind, id: best.o.id, name: best.o.name },
      from,
      to: [from[0] + dir[0] * best.distance, from[1] + dir[1] * best.distance],
    };
  });
}

/**
 * Returns IDs of floor pieces in `obs` whose 2D footprint penetrates `piece`
 * by strictly more than `depth` metres (edge-touching is not an overlap).
 */
export function overlapping(piece, obs, depth = 0.005) {
  const a = corners(piece);
  const ids = new Set();
  for (const o of obs) {
    if (o.kind !== 'piece' || ids.has(o.id)) continue;
    let least = Infinity;
    for (const n of [...normals(a), ...normals(o.poly)]) {
      const [a0, a1] = project(a, n);
      const [b0, b1] = project(o.poly, n);
      least = Math.min(least, Math.min(a1, b1) - Math.max(a0, b0));
      if (least <= depth) break;
    }
    if (least > depth) ids.add(o.id);
  }
  return [...ids];
}

function projection(p, a, b) {
  const x = b[0] - a[0];
  const z = b[1] - a[1];
  const t = Math.max(
    0,
    Math.min(1, ((p[0] - a[0]) * x + (p[1] - a[1]) * z) / (x * x + z * z || 1)),
  );
  return [a[0] + t * x, a[1] + t * z];
}

/**
 * Shortest witness segment between two closed convex footprints or line segments.
 * Returns `{ distance, segment: [[x1, z1], [x2, z2]] }`.
 */
export function nearest(a, b) {
  let distance = Infinity;
  let segment;
  for (const p of a) if (pointInPolygon(p, b)) return { distance: 0, segment: [p, p] };
  for (const p of b) if (pointInPolygon(p, a)) return { distance: 0, segment: [p, p] };
  function consider(p, q) {
    const d = Math.hypot(p[0] - q[0], p[1] - q[1]);
    if (d < distance) {
      distance = d;
      segment = [p, q];
    }
  }
  for (let i = 0; i < a.length; i++) {
    const p = a[i];
    const q = a[(i + 1) % a.length];
    const dx = q[0] - p[0];
    const dz = q[1] - p[1];
    for (let j = 0; j < b.length; j++) {
      const r = b[j];
      const s = b[(j + 1) % b.length];
      const ex = s[0] - r[0];
      const ez = s[1] - r[1];
      const det = dx * ez - dz * ex;
      const rx = r[0] - p[0];
      const rz = r[1] - p[1];
      if (Math.abs(det) > EPS) {
        const t = (rx * ez - rz * ex) / det;
        const u = (rx * dz - rz * dx) / det;
        if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
          const hit = [p[0] + t * dx, p[1] + t * dz];
          return { distance: 0, segment: [hit, hit] };
        }
      }
      consider(p, projection(p, r, s));
      consider(projection(r, p, q), r);
    }
  }
  return { distance, segment };
}

/**
 * Evaluates a room layout against NKBA & AIA spatial clearance rules.
 *
 * Rules checked:
 * - `door_clearance` (error, -12): >= 36″ (0.914 m) from full entry door opening to any floor item
 * - `overlap` (error, -12): zero 2D convex footprint intersection between floor items
 * - `kitchen_aisle` (error, -12): >= 42″ (1.067 m) between kitchen islands and counters/appliances
 * - `dining_pullout` (warn, -5): >= 30″ (0.762 m) between dining/bar tables and every wall
 * - `coffee_reach` (warn, -5): 12″–24″ (0.305–0.610 m) between coffee table and nearest sofa (ideal 14–18″)
 * - `primary_walkway` (warn, -5): >= 36″ (0.914 m) around sofas and beds (back flush <= 10 cm exempt)
 *
 * @param {object} room
 * @returns {{ score: number, passedCount: number, issueCount: number, issues: Array<object>, halos: Array<object> }}
 */
export function evaluateRoomErgonomics(room) {
  const outline = roomOutline(room);
  const walls = outline.walls.flatMap((w) =>
    wallSpans(w).map((s) => ({ id: w.id, kind: 'wall', poly: [s.start, s.end] })),
  );
  const items = (room.furniture || [])
    .filter((f) => f.type !== 'rug' && (f.elevation ?? 0) < THRESHOLDS.elevationCutoffM)
    .map((f) => ({ ...f, kind: 'piece', poly: corners(f) }));

  const issues = [];
  const haloMap = new Map();
  let passedCount = 0;

  for (const { id, x, z, width, depth, rotation = 0 } of items) {
    haloMap.set(id, { id, x, z, width, depth, rotation, clearanceM: 0, ok: true });
  }

  function check(code, title, from, to, measure, requiredM, ok, severity = 'warn', hint = '') {
    const halo = haloMap.get(from.id);
    if (halo) halo.clearanceM = Math.max(halo.clearanceM, requiredM);
    if (ok) {
      passedCount++;
      return;
    }
    for (const obj of [from, to]) {
      if (haloMap.has(obj.id)) haloMap.get(obj.id).ok = false;
    }
    const { distance: clearanceM, segment } = measure;
    issues.push({
      id: JSON.stringify([code, from.id, to.id, hint]),
      severity,
      code,
      title,
      detail: [from.name || from.id, 'to', to.name || to.id, formatInches(clearanceM) + '.', hint]
        .join(' ')
        .trim(),
      clearanceM,
      requiredM,
      fromId: from.id,
      toId: to.id,
      segment,
    });
  }

  function minimum(code, title, a, b, threshold, severity) {
    const m = nearest(a.poly, b.poly);
    check(code, title, a, b, m, threshold, m.distance + EPS >= threshold, severity);
  }

  // 1. 36″ entry door swing & approach clearance
  for (const door of outline.openings.filter((o) => o.type === 'door')) {
    const wall = outline.walls.find((w) => w.id === door.wallId);
    if (!wall) continue;
    const entry = {
      ...door,
      poly: [wallPoint(wall, door.offset), wallPoint(wall, door.offset + door.width)],
    };
    for (const item of items) {
      minimum(
        'door_clearance',
        '36-inch entry clearance',
        entry,
        item,
        THRESHOLDS.doorClearanceM,
        'error',
      );
    }
  }

  // 2. Furniture-to-furniture 2D footprint overlap
  for (let i = 0; i < items.length; i++) {
    const a = items[i];
    const rest = items.slice(i + 1);
    const hits = new Set(overlapping(a, rest, EPS));
    for (const b of rest) {
      if (!hits.has(b.id)) {
        passedCount++;
        continue;
      }
      check('overlap', 'Floor items overlap', a, b, nearest(a.poly, b.poly), 0, false, 'error');
    }
  }

  // 3. Coffee table reach to closest sofa/sectional (ideal 14–18″, acceptable 12–24″)
  const paired = new Map();
  for (const table of items.filter((f) => f.type === 'coffee_table')) {
    let best;
    let sofa;
    for (const seat of items.filter((f) => SOFAS.has(f.type))) {
      const m = nearest(table.poly, seat.poly);
      if (!best || m.distance < best.distance) {
        best = m;
        sofa = seat;
      }
    }
    if (!best) continue;
    paired.set(table.id, sofa.id);
    const far = best.distance > THRESHOLDS.coffeeReachMaxM + EPS;
    check(
      'coffee_reach',
      far ? 'Coffee table too far' : 'Coffee table too close',
      table,
      sofa,
      best,
      far ? THRESHOLDS.coffeeReachMaxM : THRESHOLDS.coffeeReachMinM,
      !far && best.distance + EPS >= THRESHOLDS.coffeeReachMinM,
      'warn',
      'Aim for 14–18 inches.',
    );
  }

  // 4. Kitchen work aisles (42″), dining chair pull-out (30″), and primary walkways (36″)
  for (const f of items) {
    if (f.type === 'kitchen_island') {
      for (const run of items.filter((o) => KITCHEN_RUNS.has(o.type))) {
        minimum(
          'kitchen_aisle',
          '42-inch kitchen work aisle',
          f,
          run,
          THRESHOLDS.kitchenAisleM,
          'error',
        );
      }
    }
    if (DINING_TABLES.has(f.type)) {
      // Curved walls can have multiple spans; report only their tightest point per wall.
      for (const wall of outline.walls) {
        const closest = walls
          .filter((w) => w.id === wall.id)
          .map((w) => nearest(f.poly, w.poly))
          .sort((a, b) => a.distance - b.distance)[0];
        if (!closest) continue;
        check(
          'dining_pullout',
          '30-inch dining chair pull-out',
          f,
          wall,
          closest,
          THRESHOLDS.diningPulloutM,
          closest.distance + EPS >= THRESHOLDS.diningPulloutM,
        );
      }
    }
    if (BEDS.has(f.type) || SOFAS.has(f.type)) {
      const obstacles = [
        ...walls,
        ...items.filter((o) => o.id !== f.id && paired.get(o.id) !== f.id),
      ];
      // Allow a headboard or sofa back to sit flush against a wall (up to 10 cm for trim/baseboard).
      for (const g of gaps(f, obstacles, { reach: 1000 })) {
        if (!g.obstacle) continue;
        if (
          g.side === 'back' &&
          g.obstacle.kind === 'wall' &&
          g.distance <= THRESHOLDS.wallTrimToleranceM
        ) {
          continue;
        }
        check(
          'primary_walkway',
          '36-inch primary walkway',
          f,
          g.obstacle,
          { distance: g.distance, segment: [g.from, g.to] },
          THRESHOLDS.primaryWalkwayM,
          g.distance + EPS >= THRESHOLDS.primaryWalkwayM,
          'warn',
          g.side + ' side.',
        );
      }
    }
  }

  const penalty = issues.reduce((sum, issue) => sum + (issue.severity === 'error' ? 12 : 5), 0);
  return {
    score: Math.max(0, 100 - penalty),
    passedCount,
    issueCount: issues.length,
    issues,
    halos: [...haloMap.values()],
  };
}

/** Alias for `evaluateRoomErgonomics`. */
export const checkRoomClearances = evaluateRoomErgonomics;
