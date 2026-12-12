import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  evaluateRoomErgonomics,
  checkRoomClearances,
  formatInches,
  roomOutline,
  corners,
  nearest,
  overlapping,
  gaps,
  pointInPolygon,
  THRESHOLDS,
  M_PER_IN,
  M_PER_FT,
} from '../src/index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CLI = path.join(ROOT, 'bin/cli.mjs');

const near = (a, b, eps = 1e-8) => assert.ok(Math.abs(a - b) < eps, `${a} differs from ${b}`);
const piece = (type, x, z, extra = {}) => ({
  id: extra.id || type,
  type,
  name: extra.name || type,
  x,
  z,
  width: 1,
  depth: 1,
  height: 1,
  rotation: 0,
  ...extra,
});
const rectRoom = (furniture, openings = [], extra = {}) => ({
  name: 'Test Room',
  width: 9,
  depth: 9,
  height: 3,
  openings,
  furniture,
  ...extra,
});

test('exports constants, alias, and formatInches accurately', () => {
  assert.equal(checkRoomClearances, evaluateRoomErgonomics);
  near(M_PER_IN, 0.0254);
  near(M_PER_FT, 0.3048);
  assert.equal(formatInches(0.9144), '36″');
  assert.equal(formatInches(1.0668), '42″');
  assert.equal(formatInches(0.762), '30″');
  assert.equal(THRESHOLDS.doorClearanceM, 0.914);
  assert.equal(THRESHOLDS.kitchenAisleM, 1.067);
});

test('door clearance checks the full opening width and ignores rugs and elevated items', () => {
  const door = { type: 'door', id: 'entry', wall: 0, offset: 2, width: 2, height: 2 };
  const report = evaluateRoomErgonomics(
    rectRoom(
      [
        piece('desk', 4.2, 0.7),
        piece('rug', 4.2, 0.7),
        piece('shelf', 4.2, 0.7, { elevation: 0.25 }),
      ],
      [door],
    ),
  );
  assert.equal(report.issueCount, 1);
  const [issue] = report.issues;
  assert.deepEqual(
    [issue.code, issue.fromId, issue.toId, issue.severity],
    ['door_clearance', 'entry', 'desk', 'error'],
  );
  near(issue.clearanceM, 0.2);
  near(issue.requiredM, 0.914);
  const [[x1, z1], [x2, z2]] = issue.segment;
  near(Math.hypot(x1 - x2, z1 - z2), 0.2);
  assert.equal(report.halos.length, 1);
  assert.equal(report.halos[0].ok, false);
  assert.equal(report.score, 88);
});

test('kitchen work aisle enforces 42 inches (1.067m) against every work surface', () => {
  for (const type of ['kitchen_counter', 'fridge', 'stove', 'kitchen_sink']) {
    const run = piece(type, 3, 1);
    const tight = evaluateRoomErgonomics(rectRoom([run, piece('kitchen_island', 3, 3)]));
    assert.equal(tight.issueCount, 1);
    assert.equal(tight.issues[0].code, 'kitchen_aisle');
    assert.equal(tight.issues[0].severity, 'error');
    near(tight.issues[0].clearanceM, 1.0);
    near(tight.issues[0].requiredM, 1.067);
    assert.equal(tight.score, 88);

    const exact = evaluateRoomErgonomics(rectRoom([run, piece('kitchen_island', 3, 3.067)]));
    assert.equal(exact.issueCount, 0);
    assert.equal(exact.score, 100);
  }
});

test('coffee table reach picks closest sofa and enforces 12-24 in bounds (ideal 14-18 in)', () => {
  for (const [gap, shouldFail] of [
    [0.25, true],
    [0.305, false],
    [0.40, false],
    [0.55, false],
    [0.610, false],
    [0.62, true],
  ]) {
    const report = evaluateRoomErgonomics(
      rectRoom([
        piece('sectional', 4, 2),
        piece('coffee_table', 4, 3 + gap),
        piece('sofa', 7, 7),
      ]),
    );
    assert.equal(report.issueCount, shouldFail ? 1 : 0);
    if (shouldFail) {
      const [issue] = report.issues;
      assert.equal(issue.code, 'coffee_reach');
      assert.equal(issue.severity, 'warn');
      assert.equal(issue.toId, 'sectional');
      near(issue.clearanceM, gap);
      near(issue.requiredM, gap < 0.305 ? 0.305 : 0.610);
      assert.equal(report.score, 95);
    }
  }
});

test('dining chair pull-out enforces 30 inches (0.762m) on table, round_table, and bar_table', () => {
  for (const type of ['table', 'round_table', 'bar_table']) {
    const tight = evaluateRoomErgonomics(rectRoom([piece(type, 4.5, 1.0)]));
    assert.equal(tight.issueCount, 1);
    assert.equal(tight.issues[0].code, 'dining_pullout');
    assert.equal(tight.issues[0].severity, 'warn');
    near(tight.issues[0].clearanceM, 0.5);
    near(tight.issues[0].requiredM, 0.762);

    const clear = evaluateRoomErgonomics(rectRoom([piece(type, 4.5, 1.262)]));
    assert.equal(clear.issueCount, 0);
  }
});

test('curved walls report only the single tightest dining pull-out span per wall', () => {
  const curvedWall = {
    id: 'bay-wall',
    start: [0, 0],
    end: [6, 0],
    height: 3,
    assembly: { sweep: -45 },
  };
  const room = {
    name: 'Curved Bay',
    plan: {
      walls: [
        curvedWall,
        { id: 'w1', start: [6, 0], end: [6, 6], height: 3 },
        { id: 'w2', start: [6, 6], end: [0, 6], height: 3 },
        { id: 'w3', start: [0, 6], end: [0, 0], height: 3 },
      ],
      openings: [],
    },
    furniture: [piece('round_table', 3, 1.5, { width: 1.0, depth: 1.0 })],
  };
  const report = evaluateRoomErgonomics(room);
  const diningIssues = report.issues.filter((i) => i.code === 'dining_pullout');
  assert.equal(diningIssues.length, 1);
  assert.equal(diningIssues[0].toId, 'bay-wall');
  assert.ok(diningIssues[0].clearanceM < 0.762);
});

test('primary walkways exempt a flush headboard or sofa back (<= 10 cm) but check freestanding backs', () => {
  // Back against wall (gap = 0.05 m <= 0.10 m) -> exempt
  const flush = evaluateRoomErgonomics(rectRoom([piece('sofa', 4.5, 0.55)]));
  assert.equal(flush.issueCount, 0);

  // Freestanding sofa (gap = 0.60 m > 0.10 m and < 0.914 m) -> warns on back side
  const freestanding = evaluateRoomErgonomics(rectRoom([piece('sofa', 4.5, 1.1)]));
  assert.equal(freestanding.issueCount, 1);
  assert.equal(freestanding.issues[0].code, 'primary_walkway');
  assert.equal(freestanding.issues[0].severity, 'warn');
  near(freestanding.issues[0].clearanceM, 0.6);
  assert.match(freestanding.issues[0].detail, /back side\./);

  // Bed with tight nightstand obstacle on right side
  const bedTight = evaluateRoomErgonomics(
    rectRoom([
      piece('bed', 4.5, 1.05, { width: 1.6, depth: 2.0 }),
      piece('dresser', 6.1, 1.05, { width: 0.6, depth: 1.0 }),
    ]),
  );
  assert.equal(bedTight.issueCount, 1);
  assert.equal(bedTight.issues[0].code, 'primary_walkway');
  near(bedTight.issues[0].clearanceM, 0.5);
});

test('furniture overlap detects rotated polygon intersections and ignores flush contact', () => {
  // Exact edge contact (distance 0, penetration 0) -> NOT an overlap
  const touching = evaluateRoomErgonomics(
    rectRoom([
      piece('desk', 3.0, 3.0, { id: 'a' }),
      piece('cabinet', 4.0, 3.0, { id: 'b' }),
    ]),
  );
  assert.equal(touching.issueCount, 0);

  // Rotated overlap
  const rotatedHit = evaluateRoomErgonomics(
    rectRoom([
      piece('desk', 3.0, 3.0, { id: 'a', width: 1.4, depth: 0.8, rotation: 30 }),
      piece('cabinet', 3.8, 3.3, { id: 'b', width: 1.0, depth: 0.8, rotation: -15 }),
    ]),
  );
  assert.equal(rotatedHit.issueCount, 1);
  assert.equal(rotatedHit.issues[0].code, 'overlap');
  assert.equal(rotatedHit.issues[0].severity, 'error');
  assert.equal(rotatedHit.issues[0].clearanceM, 0);
  assert.equal(rotatedHit.score, 88);
});

test('scanned diagonal polygon walls and opening offsets compute exact nearest clearance', () => {
  const floor = [
    [-3, 0],
    [0, 3],
    [-3, 6],
    [-6, 3],
  ];
  const walls = floor.map((start, i) => ({
    id: 'diagonal-' + i,
    start,
    end: floor[(i + 1) % floor.length],
    height: 3,
  }));
  const room = {
    name: 'LiDAR Scanned Room',
    plan: {
      floor,
      walls,
      openings: [{ id: 'entry', type: 'door', wallId: walls[0].id, offset: 1, width: 1, height: 2 }],
    },
    furniture: [piece('cabinet', -2, 1.5, { rotation: -45, width: 0.4, depth: 0.3 })],
  };
  const report = evaluateRoomErgonomics(room);
  assert.equal(report.issueCount, 1);
  assert.equal(report.issues[0].code, 'door_clearance');
  near(report.issues[0].clearanceM, 0.5 / Math.sqrt(2) - 0.15);
});

test('score clamps cleanly at 0 under stacked errors and validates invalid room specs', () => {
  // 10 overlapping items in the exact same spot -> C(10,2)=45 overlaps -> score clamps at 0
  const stacked = Array.from({ length: 10 }, (_, i) =>
    piece('chair', 4.5, 4.5, { id: 'c-' + i }),
  );
  const report = evaluateRoomErgonomics(rectRoom(stacked));
  assert.equal(report.score, 0);
  assert.equal(report.issueCount, 45);

  assert.throws(() => evaluateRoomErgonomics(null), TypeError);
  assert.throws(() => evaluateRoomErgonomics({ width: -1, depth: 4 }), RangeError);
  assert.throws(() => evaluateRoomErgonomics({ width: 0, depth: 4 }), RangeError);
});

test('geometry helpers (roomOutline, corners, pointInPolygon, nearest, overlapping, gaps)', () => {
  const outline = roomOutline({ width: 4, depth: 3 });
  assert.equal(outline.walls.length, 4);
  assert.equal(outline.scanned, false);
  assert.equal(pointInPolygon([2, 1.5], outline.floor), true);
  assert.equal(pointInPolygon([5, 1.5], outline.floor), false);

  const boxA = corners({ x: 0, z: 0, width: 2, depth: 2, rotation: 0 });
  const boxB = corners({ x: 3, z: 0, width: 2, depth: 2, rotation: 0 });
  near(nearest(boxA, boxB).distance, 1.0);

  const hits = overlapping(
    { x: 0, z: 0, width: 2, depth: 2, rotation: 0 },
    [{ id: 'b', kind: 'piece', poly: corners({ x: 1.5, z: 0, width: 2, depth: 2, rotation: 0 }) }],
  );
  assert.deepEqual(hits, ['b']);

  const sideGaps = gaps(
    { x: 2, z: 2, width: 1, depth: 1, rotation: 0 },
    [{ id: 'wall-1', kind: 'wall', poly: [[4, 0], [4, 4]] }],
  );
  const rightGap = sideGaps.find((g) => g.side === 'right');
  near(rightGap.distance, 1.5);
});

test('bundled example JSON files evaluate deterministically with expected verdicts', () => {
  const kitchen = JSON.parse(fs.readFileSync(path.join(ROOT, 'examples/kitchen-island.json'), 'utf8'));
  const living = JSON.parse(fs.readFileSync(path.join(ROOT, 'examples/living-room.json'), 'utf8'));
  const bedroom = JSON.parse(fs.readFileSync(path.join(ROOT, 'examples/bedroom.json'), 'utf8'));

  const kReport = evaluateRoomErgonomics(kitchen);
  assert.equal(kReport.score, 52);
  assert.equal(kReport.issueCount, 4);
  assert.ok(kReport.issues.every((i) => i.code === 'kitchen_aisle' && i.severity === 'error'));

  const lReport = evaluateRoomErgonomics(living);
  assert.equal(lReport.score, 100);
  assert.equal(lReport.issueCount, 0);
  assert.ok(lReport.passedCount > 0);

  const bReport = evaluateRoomErgonomics(bedroom);
  assert.equal(bReport.score, 95);
  assert.equal(bReport.issueCount, 1);
  assert.equal(bReport.issues[0].code, 'primary_walkway');
  assert.equal(bReport.issues[0].severity, 'warn');
});

test('CLI supports --example, --json, stdin, and --strict exit codes', () => {
  const livingJson = JSON.parse(
    execFileSync(process.execPath, [CLI, '--example', 'living', '--json'], { encoding: 'utf8' }),
  );
  assert.equal(livingJson.score, 100);
  assert.equal(livingJson.issueCount, 0);

  const kitchenTable = execFileSync(process.execPath, [CLI, '--example', 'kitchen'], {
    encoding: 'utf8',
  });
  assert.match(kitchenTable, /kitchen_aisle/);
  assert.match(kitchenTable, /\[FAIL\]/);

  const bedroomTable = execFileSync(process.execPath, [CLI, '--example', 'bedroom'], {
    encoding: 'utf8',
  });
  assert.match(bedroomTable, /primary_walkway/);
  assert.match(bedroomTable, /\[WARN\]/);

  // Stdin mode
  const rawLiving = fs.readFileSync(path.join(ROOT, 'examples/living-room.json'), 'utf8');
  const stdinJson = JSON.parse(
    execFileSync(process.execPath, [CLI, '-', '--json'], { input: rawLiving, encoding: 'utf8' }),
  );
  assert.equal(stdinJson.score, 100);

  // --strict exits 1 when warnings or errors exist
  assert.throws(
    () => execFileSync(process.execPath, [CLI, '--example', 'bedroom', '--strict'], { stdio: 'pipe' }),
    (err) => err.status === 1,
  );
});
