#!/usr/bin/env node
import { lstat, readFile, realpath, link, unlink, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { demoEvidence } from '../src/demo.mjs';
import { readOrigin } from '../src/evidence.mjs';
import { render, runChecks } from '../src/report.mjs';
import { skill } from '../src/skill.mjs';
import { inspectBuild } from '../src/static.mjs';

const help = `website-launch check DIR [--config FILE] [--origin HTTPS_ORIGIN] [--profile static|migration]
  [--routes FILE] [--redirects FILE] [--journey FILE] [--format text|json|markdown]
  [--json] [--out FILE] [--strict]
website-launch demo --case broken|fixed [--json]
website-launch explain CHECK_ID
website-launch skill install|remove --client codex|claude [--dry-run|--apply]
website-launch --version`;

async function json(file) {
  const stat = await lstat(file);
  if (!stat.isFile() || stat.size > 2_097_152) throw new TypeError('Evidence and configuration must be regular JSON files under 2 MiB.');
  try { return JSON.parse(await readFile(file, 'utf8')); }
  catch (error) { if (error instanceof SyntaxError) throw new TypeError('Invalid JSON input.'); throw error; }
}

async function writeReport(file, root, content) {
  const parent = await realpath(path.dirname(file));
  const relative = path.relative(root, parent);
  if (relative === '' || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative))) {
    throw new TypeError('Write reports outside the build directory.');
  }
  const temporary = path.join(parent, `.website-launch-${randomUUID()}.tmp`);
  await writeFile(temporary, content, { flag: 'wx', mode: 0o600 });
  try { await link(temporary, path.join(parent, path.basename(file))); }
  finally { await unlink(temporary); }
}

async function main(argv) {
  const [command, ...args] = argv;
  if (!command || ['help', '--help', '-h'].includes(command)) { console.log(help); return; }
  if (command === '--version') {
    console.log(JSON.parse(await readFile(new URL('../package.json', import.meta.url))).version);
    return;
  }
  if (command === 'explain') {
    const rules = {
      'build.entry': 'Render an index.html entry. Supply rendered evidence when using a server-only build.',
      'build.coverage': 'Keep the build within the file count and byte limits.',
      'links.internal': 'Render the destination or correct the local link.',
      'seo.head': 'Review title, description, canonical and JSON-LD in the rendered head.',
      'seo.indexability': 'Compare HTML directives and deployed response headers with the intended indexing policy.',
      'seo.discovery': 'Verify the local sitemap and robots directives against the deployment policy.',
      'tracking.signals': 'Confirm suspected tracking behavior with observed events.',
      'redirect.required': 'Gather the observed response status and final path for the required route.',
      'navigation.once': 'Observe one pageview for each completed eligible navigation.',
      'quote.accepted': 'Observe one conversion for an accepted quote and zero for a rejection.',
    };
    if (args.length !== 1 || !Object.hasOwn(rules, args[0])) throw new TypeError('Unknown check ID.');
    console.log(rules[args[0]]);
    return;
  }
  const optionNames = {
    check: ['config', 'origin', 'profile', 'routes', 'redirects', 'journey', 'format', 'out', 'json', 'strict'],
    demo: ['case', 'json'],
    skill: ['client', 'dry-run', 'apply'],
  };
  if (!Object.hasOwn(optionNames, command)) throw new TypeError('Unknown command. See --help.');
  const booleans = new Set(['json', 'strict', 'dry-run', 'apply']);
  const { values, positionals } = parseArgs({ args, allowPositionals: true,
    options: Object.fromEntries(optionNames[command].map(name => [name, { type: booleans.has(name) ? 'boolean' : 'string' }])) });
  if (command === 'skill') {
    if (positionals.length !== 1 || (values.apply && values['dry-run'])) throw new TypeError('Use exactly one skill action and mode.');
    console.log(JSON.stringify(await skill(positionals[0], values), null, 2));
    return;
  }
  let report;
  let build;
  const format = values.json ? 'json' : values.format ?? 'text';
  if (!['text', 'json', 'markdown'].includes(format)) throw new TypeError('Choose text, json or markdown output.');
  if (command === 'demo') {
    if (positionals.length || !['broken', 'fixed'].includes(values.case)) throw new TypeError('Choose --case broken or fixed.');
    const pages = ['index.html', 'bookkeeping/index.html', 'quote/index.html'].map(relative => ({
      relative, content: '<title>Accounting demo</title><meta name="description" content="Synthetic launch fixture">',
    }));
    build = { pages, files: new Set(pages.map(page => page.relative)), incomplete: false };
    report = runChecks(build, { profile: 'migration', critical: ['/bookkeeping/', '/quote/'], ...demoEvidence(values.case === 'broken') });
  } else {
    if (positionals.length !== 1) throw new TypeError('Supply exactly one build directory.');
    const config = values.config ? await json(values.config) : { schema: 'ezstats.config/1' };
    if (!config || config.schema !== 'ezstats.config/1' ||
      Object.keys(config).some(key => !['schema', 'origin', 'profile', 'critical'].includes(key))) {
      throw new TypeError('Expected ezstats.config/1 with supported fields.');
    }
    const origin = values.origin ?? config.origin;
    if (origin !== undefined) readOrigin(origin);
    const profile = values.profile ?? config.profile ?? 'static';
    if (!['static', 'migration'].includes(profile)) throw new TypeError('Choose the static or migration profile.');
    if (profile !== 'migration' && (values.routes || values.redirects || values.journey)) throw new TypeError('Evidence requires --profile migration.');
    const critical = config.critical ?? [];
    if (!Array.isArray(critical) || critical.some(item => typeof item !== 'string' ||
      !/^\/(?!\/)[^?#\\\s\u0000-\u001f]*$/.test(item) || new URL(item, 'https://example.invalid').pathname !== item)) {
      throw new TypeError('Critical routes must be local paths without a query or fragment.');
    }
    build = await inspectBuild(positionals[0]);
    const [routes, redirects, journey] = await Promise.all(['routes', 'redirects', 'journey'].map(key => values[key] ? json(values[key]) : null));
    report = runChecks(build, { profile, origin, critical, strict: values.strict, routes, redirects, journey });
  }
  const content = render(report, format);
  if (values.out) await writeReport(values.out, build.root, content);
  process.stdout.write(content);
  process.exitCode = { passed: 0, failed: 3, incomplete: 5 }[report.status];
}

main(process.argv.slice(2)).catch(error => {
  const inputError = error instanceof TypeError || /^(ERR_PARSE_ARGS_|ENOENT|EEXIST|EACCES|EPERM|ENOTDIR)/.test(error.code ?? '');
  process.exitCode = inputError ? 2 : 1;
  const message = error instanceof TypeError && !error.code && error.message !== 'Invalid URL'
    ? error.message : inputError ? 'Invalid arguments or inaccessible input/output path.' : 'Unexpected local error.';
  if (process.argv.includes('--json') || process.argv.includes('--format=json') ||
    process.argv[process.argv.indexOf('--format') + 1] === 'json') {
    console.log(JSON.stringify({ error: { code: process.exitCode, message, next: 'Review --help and the supplied inputs.' } }));
  } else console.error(message);
});
