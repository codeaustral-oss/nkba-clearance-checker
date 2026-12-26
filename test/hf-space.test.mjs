import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = file => readFileSync(root + file, 'utf8');
const pkg = JSON.parse(read('package.json'));
const home = 'https://roomrenovation.ai/tools/nkba-clearance-checker/';
const standards = 'https://roomrenovation.ai/standards/';
const repo = 'https://github.com/codeaustral-oss/nkba-clearance-checker';
const examples = ['kitchen-island', 'living-room', 'bedroom'].map(name => 'examples/' + name + '.json');

test('citation identifies the author, release, keywords and canonical links', () => {
  const lines = read('CITATION.cff').split(/\r?\n/);
  for (const line of [
    'cff-version: 1.2.0', 'type: software', 'authors:', '  - family-names: Salazar',
    '    given-names: Gerardo', '    affiliation: CodeAustral LLC',
    'title: "nkba-clearance-checker: Zero-dependency 2D convex-footprint NKBA/AIA room clearance and spatial ergonomics engine"',
    'version: "' + pkg.version + '"', 'date-released: "2026-12-26"', 'license: MIT',
    'url: ' + home, 'repository-code: ' + repo, 'keywords:',
    ...['NKBA', 'AIA', 'interior design', 'floor plan', 'spatial geometry', 'ergonomics', 'CAD', 'RoomPlan'].map(k => '  - ' + k),
  ]) assert.ok(lines.includes(line), line);
  assert.ok(lines.some(line => /^message: .+/.test(line)));
});

test('static Space has flat YAML metadata, local module, attribution and exact presets', () => {
  const [,header] = read('hf-space/README.md').match(/^---\r?\n([\s\S]+?)\r?\n---\r?\n/);
  const fields = {};
  for (const line of header.split(/\r?\n/)) {
    const [,key,value] = line.match(/^(\w+): ([^:#]+)$/);
    assert.ok(!Object.hasOwn(fields,key));
    fields[key] = value;
  }
  assert.equal(fields.sdk, 'static');
  assert.equal(fields.app_file, 'index.html');
  assert.equal(fields.license, 'mit');
  assert.equal(fields.pinned, 'false');
  assert.ok(fields.short_description.length <= 60);
  const html = read('hf-space/' + fields.app_file);
  assert.match(html, /from ['"]\.\/nkba-engine\.mjs['"]/);
  for (const url of [home, standards, repo]) assert.ok(html.includes('href="' + url + '"'));
  const [,rooms] = html.match(/<script type="application\/json" id="rooms">([\s\S]+?)<\/script>/);
  assert.deepEqual(JSON.parse(rooms), examples.map(file => JSON.parse(read(file))));
});

test('standalone engine and MIT notice match the originals byte for byte', () => {
  for (const [copy,source] of [['nkba-engine.mjs','src/index.mjs'], ['LICENSE','LICENSE']]) {
    assert.deepEqual(readFileSync(root + 'hf-space/' + copy), readFileSync(root + source));
  }
});

test('npm metadata, CLI help and dry-run package contents are release ready', () => {
  assert.equal(pkg.version, '1.0.0');
  assert.equal(pkg.homepage, home);
  assert.deepEqual(pkg.repository, { type: 'git', url: 'git+' + repo + '.git' });
  assert.deepEqual(pkg.publishConfig, { access: 'public' });
  assert.deepEqual(pkg.files, ['src/', 'types/', 'bin/', 'examples/', 'README.md', 'LICENSE', 'CITATION.cff']);
  assert.deepEqual(Object.keys(pkg.dependencies ?? {}), []);
  for (const k of ['spatial-computing','3d-room-planner','home-renovation','cad','cli','javascript','roomrenovation'])
    assert.ok(pkg.keywords.includes(k), k);
  const opts = { cwd: root, encoding: 'utf8' };
  const help = execFileSync(process.execPath, [pkg.bin[pkg.name], '--help'], opts);
  for (const url of [home, standards]) assert.ok(help.includes(url));
  const [pack] = JSON.parse(execFileSync('npm', ['pack', '--dry-run', '--json'], opts));
  assert.equal(pack.id, pkg.name + '@' + pkg.version);
  assert.deepEqual(pack.files.map(f => f.path).sort(), [
    'src/index.mjs', 'types/index.d.ts', 'bin/cli.mjs', ...examples,
    'package.json', 'README.md', 'LICENSE', 'CITATION.cff',
  ].sort());
});
