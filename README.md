# nkba-clearance-checker

Zero-dependency 2D convex-footprint spatial clearance engine and CLI for validating residential floor plans against **NKBA** (National Kitchen & Bath Association) and **AIA** residential circulation guidelines.

Extracted directly from the measured 3D geometry engine powering the [RoomRenovation.ai 3D Room Planner](https://roomrenovation.ai/3d-room-planner/).

- **Zero runtime dependencies** — pure ESM JavaScript (`>= Node 18`), runs in Node, browsers, Edge workers, and AI agent toolchains.
- **Exact convex geometry** — oriented 2D footprint polygons, Separating Axis Theorem (SAT) swept gap queries, and exact shortest-witness line segments (`[[x1, z1], [x2, z2]]`) for CAD/Three.js overlay rendering.
- **Rectangular, diagonal & curved walls** — supports standard rectangular rooms, arbitrary polygon / Apple RoomPlan LiDAR scans (`room.plan.walls`), and curved bay walls (`assembly.sweep`).
- **Deterministic `0–100` scoring** — reproducible JSON report with issue codes, measured vs. required clearances in metres and inches, and per-item halo states.

---

## NKBA / AIA Clearance Thresholds

| Rule Code | Standard | Threshold | Severity | Penalty | Applies To |
|---|---|---:|---|---:|---|
| `door_clearance` | Entry door swing & approach | **36″** (`0.914 m`) | `error` | `-12` | Full opening span of every `door` to every floor item |
| `kitchen_aisle` | NKBA single-cook work aisle | **42″** (`1.067 m`) | `error` | `-12` | `kitchen_island` to `kitchen_counter`, `kitchen_sink`, `stove`, `fridge` |
| `overlap` | Non-intersecting floor footprints | **> 0″** (`0.000 m`) | `error` | `-12` | Any two floor items (edge contact is allowed) |
| `dining_pullout` | Dining chair pull-out clearance | **30″** (`0.762 m`) | `warn` | `-5` | `table`, `round_table`, `bar_table` to every wall span |
| `primary_walkway` | Primary circulation walkway | **36″** (`0.914 m`) | `warn` | `-5` | All 4 sides of `sofa`, `sectional`, `bed`, `bunk_bed` (back flush to wall `≤ 10 cm` exempt) |
| `coffee_reach` | Coffee table ergonomic reach | **12″–24″** (`0.305–0.610 m`, ideal **14″–18″**) | `warn` | `-5` | `coffee_table` to nearest `sofa` or `sectional` |

> Rugs (`type: "rug"`) and elevated/wall-mounted fixtures (`elevation >= 0.25 m`, such as pendant lights, wall shelves, upper cabinets, and mounted TVs) are automatically excluded from floor clearance collisions.

---

## Quickstart (JavaScript / TypeScript)

```bash
npm install nkba-clearance-checker
```

```js
import { evaluateRoomErgonomics, formatInches } from 'nkba-clearance-checker';

const room = {
  name: 'Island Kitchen (14x13 ft)',
  width: 4.2672,
  depth: 3.9624,
  openings: [
    { id: 'entry-door', type: 'door', wall: 2, offset: 0.15, width: 0.9144 },
  ],
  furniture: [
    { id: 'sink-1', type: 'kitchen_sink', name: 'Sink Base', x: 1.46, z: 0.34, width: 1.20, depth: 0.62 },
    { id: 'island-1', type: 'kitchen_island', name: 'Center Island', x: 2.22, z: 2.00, width: 1.90, depth: 0.95 },
  ],
};

const report = evaluateRoomErgonomics(room);

console.log(`Score: ${report.score}/100 (${report.issueCount} issues)`);
for (const issue of report.issues) {
  console.log(
    `[${issue.severity.toUpperCase()}] ${issue.code}: ${issue.detail} ` +
    `(measured ${formatInches(issue.clearanceM)}, required ${formatInches(issue.requiredM)})`
  );
}
```

---

## CLI Usage

Run directly against a JSON room specification, stdin, or the bundled architectural examples (`kitchen`, `living`, `bedroom`):

```bash
# Built-in examples
npx nkba-clearance-checker --example kitchen
npx nkba-clearance-checker --example living
npx nkba-clearance-checker --example bedroom

# Validate your own JSON file (exit 1 on any error in CI)
npx nkba-clearance-checker ./examples/kitchen-island.json --fail-on-error

# Machine-readable JSON output
npx nkba-clearance-checker --example kitchen --json

# Pipe from stdin
cat ./examples/living-room.json | npx nkba-clearance-checker - --strict
```

### Sample CLI Output (`--example kitchen`)

```text
NKBA/AIA Clearance Report — Kitchen with Tight Island Work Aisle (14' x 13')
Dimensions : 4.27m × 3.96m (14.0′ × 13.0′)
Score      : 52/100 [FAIL]  (passed: 15, errors: 4, warnings: 0)

STATUS  RULE           PAIR                   MEASURED     REQUIRED     WITNESS (m)
------  -------------  ---------------------  -----------  -----------  ------------------------
FAIL    kitchen_aisle  island-1 -> fridge-1   37″ (0.94m)  42″ (1.07m)  (1.28,1.52)->(0.80,0.72)
FAIL    kitchen_aisle  island-1 -> sink-1     35″ (0.88m)  42″ (1.07m)  (1.28,1.52)->(1.28,0.65)
FAIL    kitchen_aisle  island-1 -> counter-1  35″ (0.88m)  42″ (1.07m)  (2.10,1.52)->(2.10,0.65)
FAIL    kitchen_aisle  island-1 -> stove-1    35″ (0.90m)  42″ (1.07m)  (3.17,1.52)->(3.40,0.66)
```

### Sample JSON Output (`--json`)

```json
{
  "score": 95,
  "passedCount": 5,
  "issueCount": 1,
  "issues": [
    {
      "id": "[\"primary_walkway\",\"bed-1\",\"dresser-1\",\"front side.\"]",
      "severity": "warn",
      "code": "primary_walkway",
      "title": "36-inch primary walkway",
      "detail": "Queen Bed to Dresser 32″. front side.",
      "clearanceM": 0.805,
      "requiredM": 0.914,
      "fromId": "bed-1",
      "toId": "dresser-1",
      "segment": [
        [2.6418, 2.105],
        [2.6418, 2.91]
      ]
    }
  ],
  "halos": [
    {
      "id": "bed-1",
      "x": 2.1336,
      "z": 1.08,
      "width": 1.6,
      "depth": 2.05,
      "rotation": 0,
      "clearanceM": 0.914,
      "ok": false
    }
  ]
}
```

---

## Coordinate System & Arbitrary / LiDAR Floor Plans

All linear dimensions are stored in **metres** on the horizontal `X/Z` plan (`+X` right, `+Z` front, `+Y` up). Furniture `rotation` is in **degrees counter-clockwise about `+Y`**: local width runs along `(cos r, -sin r)` and local depth runs along `(sin r, cos r)`.

For rectangular rooms, openings reference walls by index (`0` = back `z=0`, `1` = right `x=width`, `2` = front `z=depth`, `3` = left `x=0`).

For diagonal, L-shaped, curved, or **Apple RoomPlan LiDAR** scans, pass `room.plan`:

```js
const scannedRoom = {
  name: 'Diagonal Loft Scan',
  plan: {
    walls: [
      { id: 'w0', start: [-3, 0], end: [0, 3], height: 3 },
      { id: 'w1', start: [0, 3], end: [-3, 6], height: 3 },
      { id: 'w2', start: [-3, 6], end: [-6, 3], height: 3 },
      { id: 'w3', start: [-6, 3], end: [-3, 0], height: 3 },
    ],
    openings: [
      { id: 'entry', type: 'door', wallId: 'w0', offset: 1.0, width: 1.0 },
    ],
  },
  furniture: [
    { id: 'cab-1', type: 'cabinet', x: -2, z: 1.5, width: 0.4, depth: 0.3, rotation: -45 },
  ],
};
```

---

## Related Tools & Resources

- **Interactive 3D Room Planner:** Visualize these exact NKBA clearance halos in real-time 3D with LiDAR import and `GLB`/`USDZ`/`DXF`/`IFC` export at [roomrenovation.ai/3d-room-planner/](https://roomrenovation.ai/3d-room-planner/).
- **2027 AI Room Design Benchmark:** Empirical comparison of geometry lock, editable layers, and CAD accuracy across AI interior design tools at [roomrenovation.ai/2027-ai-room-design-benchmark/](https://roomrenovation.ai/2027-ai-room-design-benchmark/).
- **Remote MCP Server:** Connect AI coding and design agents to RoomRenovation Studio's OAuth 2.1 Streamable HTTP MCP server (including deterministic IFC/DXF/JSON/CSV 3D building blueprint parsing) via [roomrenovation.ai/mcp/docs](https://roomrenovation.ai/mcp/docs).

## License

MIT © [CodeAustral LLC](https://roomrenovation.ai)
