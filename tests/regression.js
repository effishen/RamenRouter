#!/usr/bin/env node
/* Route a fixed set of public boards and compare with tests/regression-baseline.json.
   Usage: node tests/regression.js <PCBench folder> [--update]
   Fails (exit 1) when a board leaves more connections, has more rule issues, or
   uses clearly more vias than its baseline. Writes a Markdown table to
   $GITHUB_STEP_SUMMARY when it is set. GPL-3.0. */
'use strict';
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const config = JSON.parse(fs.readFileSync(path.join(__dirname, 'regression-boards.json'), 'utf8'));
const baselinePath = path.join(__dirname, 'regression-baseline.json');
const folder = process.argv[2], update = process.argv.includes('--update');
if (!folder) { console.error('Give the PCBench folder, e.g. node tests/regression.js ../freerouting/' + config.folder); process.exit(2); }
const baseline = fs.existsSync(baselinePath) ? JSON.parse(fs.readFileSync(baselinePath, 'utf8')) : {};
const results = {}, rows = [], problems = [];
for (const name of config.boards) {
  const file = path.join(folder, name, 'unrouted.dsn');
  const output = execFileSync(process.execPath, [path.join(__dirname, '..', 'tools', 'route-headless.js'), file, JSON.stringify(config.options)], { encoding: 'utf8', maxBuffer: 1 << 26 });
  const result = JSON.parse(output.trim().split('\n').pop()); results[name] = result;
  const base = baseline[name], notes = [];
  if (base) {
    if (result.unrouted > base.unrouted) notes.push(`connections left ${base.unrouted} → ${result.unrouted}`);
    if (result.ruleIssues > base.ruleIssues) notes.push(`rule issues ${base.ruleIssues} → ${result.ruleIssues}`);
    if (result.vias > Math.ceil(base.vias * 1.1) + 2) notes.push(`vias ${base.vias} → ${result.vias}`);
  }
  if (notes.length) problems.push(`${name}: ${notes.join(', ')}`);
  const delta = (value, old) => old === undefined || value === old ? String(value) : `${value} (${value > old ? '+' : ''}${Number((value - old).toFixed(2))})`;
  rows.push(`| ${name} | ${delta(result.unrouted, base?.unrouted)} | ${delta(result.ruleIssues, base?.ruleIssues)} | ${delta(result.vias, base?.vias)} | ${delta(Math.round(result.lengthMm), base && Math.round(base.lengthMm))} | ${result.seconds} | ${notes.length ? '⚠ ' + notes.join('; ') : 'ok'} |`);
  console.log(`${name}: ${result.unrouted} left, ${result.ruleIssues} rule issues, ${result.vias} vias, ${result.lengthMm} mm, ${result.seconds} s${notes.length ? '  <-- ' + notes.join(', ') : ''}`);
}
const table = ['| Board | Connections left | Rule issues | Vias | Length mm | Seconds | Check |', '|---|---|---|---|---|---|---|', ...rows].join('\n');
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Routing regression\n\n${table}\n\n${problems.length ? '**Worse than the baseline:**\n\n' + problems.map(p => '- ' + p).join('\n') : 'No board got worse than its baseline.'}\n`);
if (update) {
  fs.writeFileSync(baselinePath, JSON.stringify(Object.fromEntries(Object.entries(results).map(([name, r]) => [name, { unrouted: r.unrouted, ruleIssues: r.ruleIssues, vias: r.vias, lengthMm: r.lengthMm }])), null, 2) + '\n');
  console.log('Baseline updated.');
} else if (problems.length) { console.log('\nWorse than the baseline:\n' + problems.join('\n')); process.exit(1); }
