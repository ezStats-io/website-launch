import { checkEvidence } from './evidence.mjs';
import { checkStatic } from './static.mjs';

export function runChecks(build, options) {
  const { profile, critical, strict, origin } = options;
  const evidence = profile === 'migration' ? checkEvidence(options) : { checks: [], scope: 'static' };
  const requiredRoutes = options.routes?.routes.filter(route => route.required).map(route => route.to) ?? [];
  const local = checkStatic(build, {
    critical: [...new Set([...critical, ...requiredRoutes])],
    strict,
    origin: origin ?? options.routes?.origin,
  });
  const checks = [...local, ...evidence.checks].sort((a, b) =>
    a.id.localeCompare(b.id, 'en') || a.target.localeCompare(b.target, 'en'));
  const failed = checks.some(check => check.required && check.verdict === 'fail');
  const incomplete = checks.some(check => check.required && check.verdict !== 'pass');
  return { schema: 'ezstats.launch/1', scope: evidence.scope,
    status: failed ? 'failed' : incomplete ? 'incomplete' : 'passed', checks };
}

export function render(report, format) {
  if (format === 'json') return JSON.stringify(report, null, 2) + '\n';
  const text = [`Website Launch: ${report.status} (${report.scope})`];
  for (const check of report.checks.filter(item => item.verdict !== 'pass')) {
    text.push(`${check.id} ${check.target}: ${check.verdict}. ${check.fix}`);
  }
  return (format === 'markdown' ? '# ' + text[0] + '\n\n' +
    text.slice(1).map(line => '- ' + line.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))
      .replace(/[\\`*_\[\]]/g, '\\$&')).join('\n') : text.join('\n')) + '\n';
}
