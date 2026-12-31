import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import test from 'node:test';

const cli = fileURLToPath(new URL('../bin/website-launch.mjs', import.meta.url));
const run = (args, cwd) => spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8' });

test('broken and fixed fixture use the same gate', () => {
  const broken = run(['demo', '--case', 'broken', '--json']);
  assert.equal(broken.status, 3, broken.stderr);
  assert.deepEqual(JSON.parse(broken.stdout).checks.filter(check => check.required && check.verdict === 'fail')
    .map(check => check.id), ['navigation.once', 'quote.accepted', 'redirect.required']);
  const fixed = run(['demo', '--case', 'fixed', '--json']);
  assert.equal(fixed.status, 0, fixed.stderr);
  assert.equal(JSON.parse(fixed.stdout).scope, 'fixture');
});

test('local output, no overwrite, and incomplete migration', t => {
  const root = mkdtempSync(join(tmpdir(), 'launch test '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'dist'));
  writeFileSync(join(root, 'dist/index.html'), '<title>Demo</title><a href="/missing/?secret=1">Missing</a>');
  const success = run(['check', 'dist', '--json', '--out', 'report.json'], root);
  assert.equal(success.status, 0);
  assert.equal(success.stdout, readFileSync(join(root, 'report.json'), 'utf8'));
  assert.doesNotMatch(success.stdout, /secret=1/);
  assert.equal(run(['check', 'dist', '--out', 'report.json'], root).status, 2);
  assert.equal(run(['check', 'dist', '--out', 'dist/report.json'], root).status, 2);
  assert.equal(run(['check', 'dist', '--strict'], root).status, 3);
  assert.equal(run(['check', 'dist', '--profile', 'migration'], root).status, 5);
  writeFileSync(join(root, 'bad.json'), '{"schema":"ezstats.routes/2"}');
  assert.equal(run(['check', 'dist', '--profile', 'migration', '--routes', 'bad.json', '--json'], root).status, 2);
});

test('skill install is project-local, repeatable and preserves edited files', t => {
  const root = mkdtempSync(join(tmpdir(), 'launch skill '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const install = ['skill', 'install', '--client', 'codex', '--apply'];
  assert.equal(JSON.parse(execFileSync(process.execPath, [cli, ...install], { cwd: root })).files.length, 5);
  assert.equal(JSON.parse(run(install, root).stdout).files.length, 0);
  writeFileSync(join(root, '.agents/skills/website-launch/SKILL.md'), 'Owner edit');
  assert.equal(run(['skill', 'remove', '--client', 'codex', '--apply'], root).status, 2);
  assert.equal(readFileSync(join(root, '.agents/skills/website-launch/SKILL.md'), 'utf8'), 'Owner edit');
});
