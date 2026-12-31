import { lstat, readFile, opendir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { parse } from 'parse5';
import { SaxesParser } from 'saxes';
import { finding } from './evidence.mjs';

const maxFileBytes = 2_097_152;
const maxEntries = 2000;
const maxTotalBytes = 32 * 1024 * 1024;

export async function inspectBuild(directory) {
  const stat = await lstat(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new TypeError('Supply a real build directory');
  const root = await realpath(directory);
  const files = new Set();
  const pages = [];
  const pending = [root];
  let sitemap;
  let robots;
  let visited = 0;
  let totalBytes = 0;
  let incomplete = false;
  while (pending.length && !incomplete) {
    const dir = pending.pop();
    const entries = await opendir(dir);
    for await (const entry of entries) {
      if (++visited > maxEntries) {
        incomplete = true;
        break;
      }
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) pending.push(full);
      if (!entry.isFile()) continue;
      const relative = path.relative(root, full).split(path.sep).join('/');
      files.add(relative);
      if (!relative.endsWith('.html') && relative !== 'sitemap.xml' && relative !== 'robots.txt') continue;
      const size = (await lstat(full)).size;
      totalBytes += size;
      if (size > maxFileBytes || totalBytes > maxTotalBytes) {
        incomplete = true;
        break;
      }
      const content = await readFile(full, 'utf8');
      if (relative === 'sitemap.xml') sitemap = content;
      else if (relative === 'robots.txt') robots = content;
      else pages.push({ relative, content });
    }
  }
  return { root, files, pages, sitemap, robots, incomplete };
}

function documentNodes(html) {
  const pending = [parse(html)];
  const nodes = [];
  while (pending.length) {
    const node = pending.pop();
    nodes.push(node);
    pending.push(...(node.childNodes ?? []));
  }
  return nodes;
}

function attr(node, name) {
  return node.attrs?.find(item => item.name === name)?.value ?? '';
}

function internal(href, page, origin) {
  if (!href || href.startsWith('#')) return;
  let url;
  try { url = new URL(href, page); } catch { return; }
  if (url.origin === origin) return url.pathname;
}

function rendered(files, pathname) {
  let decoded;
  try { decoded = decodeURIComponent(pathname); } catch { return false; }
  const relative = decoded.replace(/^\//, '');
  const index = relative ? relative.replace(/\/?$/, '/index.html') : 'index.html';
  return files.has(relative) || files.has(index) ||
    (!relative.endsWith('/') && files.has(`${relative}.html`));
}

function sitemapPaths(xml, origin) {
  const sitemap = new Set();
  let location = null;
  const parser = new SaxesParser();
  parser.on('doctype', () => { throw new Error('DOCTYPE is unsupported'); });
  parser.on('opentag', tag => { if (tag.name === 'loc') location = ''; });
  parser.on('text', value => { if (location !== null) location += value; });
  parser.on('closetag', tag => {
    if (tag.name !== 'loc' || location === null) return;
    const target = internal(location.trim(), origin, origin);
    if (target) sitemap.add(target);
    location = null;
  });
  parser.write(xml).close();
  return sitemap;
}

export function checkStatic(build, { origin, critical, strict }) {
  const { files, pages, incomplete } = build;
  const site = origin ?? 'https://example.invalid';
  const hasEntry = pages.some(page => page.relative === 'index.html');
  const entryVerdict = hasEntry ? 'pass' : incomplete || !pages.length ? 'unknown' : 'fail';
  const checks = [finding('build.entry', '/', true, entryVerdict,
    'Rendered index.html', hasEntry ? 'Present' : null, 'Supply rendered HTML for the site entry.')];
  if (incomplete) checks.push(finding('build.coverage', '/', true, 'unknown', 'Complete traversal', null,
    'Check a smaller build or remove oversized HTML files.'));
  const links = new Map(critical.map(target => [target, true]));
  for (const { relative, content } of pages) {
    const target = '/' + relative.split('/').map(encodeURIComponent).join('/').replace(/(^|\/)index\.html$/, '$1');
    const nodes = documentNodes(content);
    const base = nodes.find(node => node.tagName === 'base' && attr(node, 'href'));
    let page = new URL(target, site);
    if (base) {
      try { page = new URL(attr(base, 'href'), page); } catch { /* Keep the document URL. */ }
    }
    for (const node of nodes.filter(item => ['a', 'area'].includes(item.tagName))) {
      const destination = internal(attr(node, 'href'), page, site);
      if (destination && !links.has(destination)) links.set(destination, false);
    }
    const titles = nodes.filter(node => node.tagName === 'title');
    const canonical = nodes.filter(node => node.tagName === 'link' && attr(node, 'rel').toLowerCase().split(/\s+/).includes('canonical'));
    const desc = nodes.filter(node => node.tagName === 'meta' && attr(node, 'name').toLowerCase() === 'description');
    const jsonLd = nodes.filter(node => node.tagName === 'script' && attr(node, 'type') === 'application/ld+json');
    const issues = [];
    if (titles.length !== 1 || !titles[0]?.childNodes?.some(node => node.value?.trim())) issues.push('Expected one nonempty title');
    if (desc.length !== 1 || !attr(desc[0], 'content').trim()) issues.push('Expected one description');
    if (canonical.length > 1) issues.push('Multiple canonical declarations');
    for (const node of jsonLd) {
      try { JSON.parse(node.childNodes?.map(child => child.value).join('') ?? ''); }
      catch { issues.push('Invalid JSON-LD'); }
    }
    const canonicalMismatch = Boolean(origin && canonical.some(node =>
      !internal(attr(node, 'href'), new URL(target, site), site)));
    if (canonicalMismatch) issues.push('Canonical outside the configured origin or invalid');
    checks.push(finding('seo.head', target, strict || (canonicalMismatch && critical.includes(target)), issues.length ? 'fail' : 'pass',
      'Consistent page metadata', issues.join(', ') || 'Metadata checked', 'Review the page head.'));
    const noindex = nodes.some(node => node.tagName === 'meta' &&
      ['robots', 'googlebot'].includes(attr(node, 'name').toLowerCase()) &&
      /(?:^|[\s,])(?:noindex|none)(?:$|[\s,])/i.test(attr(node, 'content')));
    if (noindex) checks.push(finding('seo.indexability', target, false, 'skipped', 'Intentional index policy',
      'HTML declares noindex', 'Confirm indexing policy for the intended environment.'));
    const tags = nodes.filter(node => node.tagName === 'script').map(node =>
      `${attr(node, 'src')} ${node.childNodes?.map(child => child.value).join('') ?? ''}`);
    const providers = [['GA4', /googletagmanager\.com\/gtag|\bgtag\s*\(/i],
      ['GTM', /googletagmanager\.com\/gtm/i], ['ezStats', /ezstats\.io|ezStatsAstroConsent/i]];
    for (const [name, marker] of providers) {
      const count = tags.filter(tag => marker.test(tag)).length;
      if (count) checks.push(finding('tracking.signals', target, false, 'unknown', 'Runtime collection evidence',
        `${name}: ${count} script signal(s)`, 'Confirm event counts with a controlled diagnostic.'));
    }
  }
  for (const [target, required] of links) {
    const exists = rendered(files, target);
    checks.push(finding('links.internal', target, required || strict, exists ? 'pass' : incomplete ? 'unknown' : 'fail',
      'Rendered destination or local asset', exists ? 'Present' : null, 'Fix the local link or render its destination.'));
  }
  let discovery = 'No sitemap.xml';
  if (build.sitemap !== undefined) {
    try {
      const sitemap = sitemapPaths(build.sitemap, site);
      discovery = `${critical.filter(target => sitemap.has(target)).length}/${critical.length} critical paths in sitemap`;
    }
    catch { discovery = 'Invalid or unsupported sitemap.xml'; }
  }
  checks.push(finding('seo.discovery', '/', false, 'unknown', 'Reviewed sitemap and robots policy',
    `${discovery}; robots.txt ${build.robots === undefined ? 'absent' : 'present'}`, 'Verify discovery against deployment policy.'));
  return checks;
}
