#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluateRoomErgonomics, formatInches, M_PER_FT } from '../src/index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXAMPLES_DIR = path.resolve(__dirname, '../examples');
const PKG = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../package.json'), 'utf8'));

const EXAMPLE_MAP = {
  kitchen: 'kitchen-island.json',
  living: 'living-room.json',
  bedroom: 'bedroom.json',
};

function printHelp() {
  console.log(`nkba-clearance-checker v${PKG.version}
Zero-dependency NKBA/AIA 2D spatial clearance checker.

Usage:
  nkba-clearance-checker <room.json> [options]
  nkba-clearance-checker --example <kitchen|living|bedroom> [options]
  cat room.json | nkba-clearance-checker - [options]

Options:
  --example <name>   Run a built-in example (kitchen, living, bedroom)
  --json             Output full machine-readable JSON report
  --strict           Exit with code 1 if any error or warning is found
  --fail-on-error    Exit with code 1 if any error-severity issue is found
  -v, --version      Print package version
  -h, --help         Show this help message

Examples:
  nkba-clearance-checker --example kitchen
  nkba-clearance-checker --example living --json
  nkba-clearance-checker ./examples/kitchen-island.json --fail-on-error

Interactive checker: https://roomrenovation.ai/tools/nkba-clearance-checker/
Spatial standards: https://roomrenovation.ai/standards/`);
}

function parseArgs(argv) {
  const opts = { file: null, example: null, json: false, strict: false, failOnError: false, help: false, version: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') opts.help = true;
    else if (arg === '-v' || arg === '--version') opts.version = true;
    else if (arg === '--json') opts.json = true;
    else if (arg === '--strict') opts.strict = true;
    else if (arg === '--fail-on-error') opts.failOnError = true;
    else if (arg === '--example') {
      opts.example = argv[++i];
      if (!opts.example) throw new Error('Missing value for --example (expected kitchen, living, or bedroom)');
    } else if (arg.startsWith('--example=')) {
      opts.example = arg.slice('--example='.length);
    } else if (arg.startsWith('-') && arg !== '-') {
      throw new Error(`Unknown option: ${arg}`);
    } else if (!opts.file) {
      opts.file = arg;
    } else {
      throw new Error(`Unexpected extra argument: ${arg}`);
    }
  }
  return opts;
}

function pad(str, width) {
  const s = String(str);
  return s.length >= width ? s : s + ' '.repeat(width - s.length);
}

function formatSegment(seg) {
  if (!seg || seg.length !== 2) return '-';
  const [[x1, z1], [x2, z2]] = seg;
  return `(${x1.toFixed(2)},${z1.toFixed(2)})->(${x2.toFixed(2)},${z2.toFixed(2)})`;
}

function formatTable(room, report) {
  const errors = report.issues.filter((i) => i.severity === 'error').length;
  const warnings = report.issues.filter((i) => i.severity === 'warn').length;
  const status = errors > 0 ? 'FAIL' : warnings > 0 ? 'WARN' : 'PASS';
  const name = room.name || 'Unnamed Room';
  const dims =
    Number.isFinite(room.width) && Number.isFinite(room.depth)
      ? `${room.width.toFixed(2)}m × ${room.depth.toFixed(2)}m (${(room.width / M_PER_FT).toFixed(1)}′ × ${(room.depth / M_PER_FT).toFixed(1)}′)`
      : `Scanned plan (${room.plan?.walls?.length || 0} walls)`;

  const lines = [
    `NKBA/AIA Clearance Report — ${name}`,
    `Dimensions : ${dims}`,
    `Score      : ${report.score}/100 [${status}]  (passed: ${report.passedCount}, errors: ${errors}, warnings: ${warnings})`,
    '',
  ];

  if (report.issues.length === 0) {
    lines.push('STATUS  RULE                  RESULT');
    lines.push('------  --------------------  ---------------------------------------------');
    lines.push(`PASS    all_checks            All ${report.passedCount} spatial clearance checks passed.`);
    lines.push('');
    return lines.join('\n');
  }

  const rows = report.issues.map((i) => ({
    status: i.severity === 'error' ? 'FAIL' : 'WARN',
    code: i.code,
    pair: `${i.fromId} -> ${i.toId}`,
    measured: `${formatInches(i.clearanceM)} (${i.clearanceM.toFixed(2)}m)`,
    required: i.requiredM > 0 ? `${formatInches(i.requiredM)} (${i.requiredM.toFixed(2)}m)` : '0″ (no overlap)',
    witness: formatSegment(i.segment),
  }));

  const cols = [
    ['STATUS', 'status'],
    ['RULE', 'code'],
    ['PAIR', 'pair'],
    ['MEASURED', 'measured'],
    ['REQUIRED', 'required'],
    ['WITNESS (m)', 'witness'],
  ];

  const widths = cols.map(([header, key]) =>
    Math.max(header.length, ...rows.map((r) => String(r[key]).length)),
  );

  lines.push(cols.map(([h], idx) => pad(h, widths[idx])).join('  '));
  lines.push(widths.map((w) => '-'.repeat(w)).join('  '));
  for (const row of rows) {
    lines.push(cols.map(([, key], idx) => pad(row[key], widths[idx])).join('  '));
  }
  lines.push('');
  return lines.join('\n');
}

function loadRoom(opts) {
  if (opts.example) {
    const filename = EXAMPLE_MAP[opts.example.toLowerCase()];
    if (!filename) {
      throw new Error(
        `Unknown example "${opts.example}". Available examples: ${Object.keys(EXAMPLE_MAP).join(', ')}`,
      );
    }
    return JSON.parse(fs.readFileSync(path.join(EXAMPLES_DIR, filename), 'utf8'));
  }
  if (!opts.file) {
    throw new Error('Provide a JSON room file path, "-" for stdin, or --example <kitchen|living|bedroom>. Run --help for usage.');
  }
  const raw =
    opts.file === '-'
      ? fs.readFileSync(0, 'utf8')
      : fs.readFileSync(path.resolve(process.cwd(), opts.file), 'utf8');
  return JSON.parse(raw);
}

try {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    process.exit(0);
  }
  if (opts.version) {
    console.log(PKG.version);
    process.exit(0);
  }
  const room = loadRoom(opts);
  const report = evaluateRoomErgonomics(room);

  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    process.stdout.write(formatTable(room, report));
  }

  const hasErrors = report.issues.some((i) => i.severity === 'error');
  if ((opts.strict && report.issueCount > 0) || (opts.failOnError && hasErrors)) {
    process.exit(1);
  }
} catch (err) {
  console.error(`Error: ${err.message}`);
  process.exit(2);
}
