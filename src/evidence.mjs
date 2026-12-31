const scopeValues = ['fixture', 'preview', 'production'];
const opaque = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value);
const pathOnly = value => typeof value === 'string' &&
  /^\/(?!\/)[^?#\\\s\u0000-\u001f]*$/.test(value) &&
  !value.split('/').some(part => /^(?:\.|%2e){1,2}$/i.test(part));

function requireValid(condition, message) {
  if (!condition) throw new TypeError(message);
}

function version(input, name) {
  requireValid(input?.schema === `ezstats.${name}/1`, `Expected ezstats.${name}/1 evidence`);
}

export function readOrigin(value) {
  const url = new URL(value);
  requireValid(url.protocol === 'https:' && url.origin === value, 'Use a bare HTTPS origin');
  return url.origin;
}

export function routeMap(input) {
  version(input, 'routes');
  readOrigin(input.origin);
  requireValid(Array.isArray(input.routes) && input.routes.length > 0, 'Expected a nonempty routes array');
  const sources = new Set();
  for (const route of input.routes) {
    requireValid(pathOnly(route?.from) && pathOnly(route.to) && [200, 301, 302, 307, 308].includes(route.status) &&
      (route.status === 200) === (route.from === route.to) && typeof route.required === 'boolean' &&
      !sources.has(route.from), 'Invalid or duplicate route');
    sources.add(route.from);
  }
  return input;
}

function redirectResults(input, origin) {
  version(input, 'redirects');
  requireValid(origin === input.origin && scopeValues.includes(input.scope) &&
    Array.isArray(input.results), 'Redirect evidence must match the origin and declare its scope');
  const observed = new Map();
  for (const item of input.results) {
    requireValid(pathOnly(item?.from) && (item.to === null || pathOnly(item.to)) &&
      Number.isInteger(item.status) && item.status >= 100 && item.status <= 599 &&
      !observed.has(item.from), 'Invalid or duplicate redirect observation');
    observed.set(item.from, item);
  }
  return observed;
}

function journeyRecords(input) {
  version(input, 'journey');
  requireValid(opaque(input.run) && scopeValues.includes(input.environment) &&
    ['navigation_ids', 'pageview_navigation_ids', 'submissions', 'quote_event_ids']
      .every(key => Array.isArray(input[key])), 'Invalid journey envelope');
  const navigation = new Set(input.navigation_ids);
  const submissions = new Map();
  requireValid(navigation.size === input.navigation_ids.length &&
    input.navigation_ids.every(opaque), 'Invalid or duplicate navigation ID');
  for (const item of input.submissions) {
    requireValid(opaque(item?.id) && typeof item.accepted === 'boolean' &&
      !submissions.has(item.id), 'Invalid or duplicate submission ID');
    submissions.set(item.id, item.accepted);
  }
  return {
    navigation, submissions,
    pageviews: countEvents(input.pageview_navigation_ids, navigation),
    quotes: countEvents(input.quote_event_ids, submissions),
  };
}

function countEvents(events, ids) {
  const counts = new Map();
  for (const id of events) {
    requireValid(ids.has(id), 'Observed event refers to an unknown ID');
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return counts;
}

export function finding(id, target, required, verdict, expected, observed, fix) {
  return { id, target, required, verdict, expected, observed, fix };
}

export function checkEvidence({ routes, redirects, journey, origin }) {
  const map = routes && routeMap(routes);
  requireValid(!map || !origin || map.origin === origin, 'Route map origin does not match the configured origin');
  const observations = redirects && redirectResults(redirects, map?.origin ?? origin);
  const events = journey && journeyRecords(journey);
  requireValid(!redirects || !journey || redirects.scope === journey.environment, 'Evidence scopes do not match');
  // Version 1 only correlates fixture artifacts. Preview and production need a shared deployment identity.
  const useFixture = redirects?.scope === 'fixture' && journey?.environment === 'fixture';
  const unknown = (id, expected) => finding(id, '/', true, 'unknown', expected, null, 'Supply matching fixture evidence.');
  const checks = [];
  if (map) {
    for (const route of map.routes) {
      const actual = useFixture && observations.get(route.from);
      const matched = actual && actual.status === route.status && actual.to === route.to;
      checks.push(finding('redirect.required', route.from, route.required,
        actual ? (matched ? 'pass' : 'fail') : 'unknown',
        `${route.status} ${route.to}`, actual ? [actual.status, actual.to].filter(Boolean).join(' ') : null,
        'Verify the redirect status and destination.'));
    }
  } else {
    checks.push(unknown('redirect.required', 'A route map and redirect observations'));
  }
  const rules = [
    ['navigation.once', events?.navigation, events?.pageviews, () => 1, 'Keep one pageview per completed navigation.'],
    ['quote.accepted', events?.submissions, events?.quotes, id => Number(events.submissions.get(id)), 'Emit one conversion only after confirmed acceptance.'],
  ];
  for (const [id, subjects, counts, expected, fix] of rules) {
    if (!useFixture || !subjects?.size) {
      checks.push(unknown(id, 'Observed test events'));
      continue;
    }
    for (const key of subjects.keys()) {
      const actual = counts.get(key) ?? 0;
      checks.push(finding(id, key, true, actual === expected(key) ? 'pass' : 'fail',
        expected(key), actual, fix));
    }
  }
  return { checks, scope: useFixture ? 'fixture' : 'static' };
}
