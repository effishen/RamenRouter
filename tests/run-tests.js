#!/usr/bin/env node
/* RamenRouter checks that run without a browser: node tests/run-tests.js
   Each test prints one line; the process exits with 1 if any test fails. GPL-3.0. */
'use strict';
const fs = require('fs'), path = require('path');
const scripts = path.join(__dirname, '..', 'scripts');
for (const name of ['geometry', 'dsn', 'optimizer', 'fanout', 'flexible-finisher', 'contact-normalizer', 'router', 'demo-data'])
  (0, eval)(fs.readFileSync(path.join(scripts, name + '.js'), 'utf8') + '\n//# sourceURL=' + name + '.js');

const yieldTask = () => new Promise(resolve => setImmediate(resolve));
const geometry = createRamenGeometry(), dsn = createRamenDSN();
const newRouter = () => createRamenRouter(geometry, createRamenOptimizer(geometry, yieldTask), createRamenFanout(geometry, yieldTask), yieldTask);
const demo = globalThis.RAMEN_DEMO_DSN;
let failed = 0;
async function test(name, fn) {
  const started = Date.now();
  try { await fn(); console.log(`ok    ${name} (${Date.now() - started} ms)`); }
  catch (error) { failed++; console.log(`FAIL  ${name}\n      ${error.stack || error}`); }
}
function assert(condition, message) { if (!condition) throw new Error(message); }
const edit = (text, from, to) => { assert(text.includes(from), 'demo board changed: ' + from); return text.replace(from, to); };

(async () => {
  await test('demo board loads with clean rules', () => {
    const board = dsn.parse(demo, 'demo.dsn');
    assert(board.nets.length === 8 && board.pads.length === 16, 'unexpected demo contents');
    assert(geometry.validate(board).totalViolations === 0, 'demo board has rule issues');
  });

  await test('KiCad pad-to-pad clearance and part numbers are accepted', () => {
    let text = edit(demo, '(rule (width 250) (clearance 200))', '(rule (width 250) (clearance 200) (clearance 50 (type smd_smd)))');
    text = edit(text, '(place U1 20000 -20000 front 0)', '(place U1 20000 -20000 front 0 (PN "LM358"))');
    const board = dsn.parse(text, 'kicad.dsn');
    assert(board.padPadClearance === 50, 'smd_smd clearance was not kept for pad checks');
  });

  await test('EasyEDA Pro quoted class members are accepted', () => {
    const board = dsn.parse(edit(demo, '(class default N1 N2', "(class default 'N1' N2"), 'easyeda-pro.dsn');
    assert(board.nets.find(net => net.name === 'N1'), 'quoted class member was not matched');
  });

  await test('zone outlines that cover other nets are pours, not copper', () => {
    // A plane over the whole board would short every pad if treated as copper.
    const text = edit(demo, '(layer B.Cu (type signal) (property (index 1)))', '(layer B.Cu (type signal) (property (index 1)))\n    (plane N1 (polygon F.Cu 0 0 0 100000 0 100000 -60000 0 -60000))');
    const board = dsn.parse(text, 'zone.dsn');
    assert(board.pourOutlines.length === 1 && !board.copperFills.some(fill => fill._dsnPlane), 'outline was kept as copper');
    assert(geometry.validate(board).totalViolations === 0, 'pour outline caused rule issues');
    const before = geometry.connectivity(board, { airwires: false }).unrouted;
    board.joinZonePads = true;
    const after = geometry.connectivity(board, { airwires: false }).unrouted;
    assert(after <= before, 'joining zone pads should never add connections');
  });

  await test('indexed board-outline checks match a full scan', () => {
    // A rounded outline: many short edges, the case the index speeds up.
    const board = dsn.parse(demo, 'demo.dsn'), b = board.bounds, cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2;
    const rx = (b.maxX - b.minX) / 2, ry = (b.maxY - b.minY) / 2;
    board.outlines = [Array.from({ length: 120 }, (_, i) => [cx + rx * Math.cos(i / 120 * Math.PI * 2), cy + ry * Math.sin(i / 120 * Math.PI * 2)])];
    const edges = geometry.boundaryEdges(board), locator = geometry.boardLocator(board, edges);
    let seed = 7; const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    for (let i = 0; i < 6000; i++) {
      const x = b.minX - rx * .1 + random() * rx * 2.2, y = b.minY - ry * .1 + random() * ry * 2.2, r = random() * rx * .05;
      assert(locator.inBoard(x, y) === geometry.pointInBoard(x, y, board), 'point test differs at ' + [x, y]);
      const shape = i % 2 ? { type: 'circle', cx: x, cy: y, r } : { type: 'capsule', a: [x, y], b: [x + r * 3, y - r], r };
      const scan = geometry.shapeInsideBoard(shape, board, geometry.boundaryEdges(board), 0);
      assert(geometry.shapeInsideBoard(shape, board, edges, 0) === scan, 'shape test differs at ' + JSON.stringify(shape));
    }
  });

  await test('demo board routes completely and cleanly', async () => {
    const board = dsn.parse(demo, 'demo.dsn');
    const out = await newRouter().route(board, { fanout: true, optimize: true, deepSearch: true, maxPasses: 4, timeoutMinutes: 5, benchmarkMode: true }, () => {}, () => false);
    const result = out.board, checks = geometry.validate(result), connection = geometry.connectivity(result, { airwires: false });
    assert(connection.unrouted === 0, connection.unrouted + ' connections left');
    assert(checks.totalViolations === 0, checks.totalViolations + ' rule issues');
    assert(result.vias.length <= 12, result.vias.length + ' vias (12 or fewer expected)');
    const ses = dsn.exportSes(result, 'demo.dsn'), routed = dsn.parse(dsn.exportRoutedDsn(result, 'demo.dsn'), 'demo.dsn');
    assert(/\(routes/.test(ses), 'session export is missing its routes');
    assert(geometry.connectivity(routed, { airwires: false }).unrouted === 0 && geometry.validate(routed).totalViolations === 0, 'routed DSN does not re-import cleanly');
  });

  if (failed) { console.log(`\n${failed} test${failed === 1 ? '' : 's'} failed.`); process.exit(1); }
  console.log('\nAll tests passed.');
})();
