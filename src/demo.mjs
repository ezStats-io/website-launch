export function demoEvidence(broken) {
  const origin = 'https://example.com';
  return {
    origin,
    routes: { schema: 'ezstats.routes/1', origin, routes: [
      { from: '/services/bookkeeping/', to: '/bookkeeping/', status: 301, required: true },
      { from: '/quote/', to: '/quote/', status: 200, required: true },
    ] },
    redirects: { schema: 'ezstats.redirects/1', origin, scope: 'fixture', results: [
      { from: '/services/bookkeeping/', to: broken ? null : '/bookkeeping/', status: broken ? 404 : 301 },
      { from: '/quote/', to: '/quote/', status: 200 },
    ] },
    journey: {
      schema: 'ezstats.journey/1', run: 'accounting-demo', environment: 'fixture',
      navigation_ids: ['n1', 'n2', 'n3'],
      pageview_navigation_ids: broken ? ['n1', 'n2', 'n2', 'n3'] : ['n1', 'n2', 'n3'],
      submissions: [{ id: 'q1', accepted: false }, { id: 'q2', accepted: true }],
      quote_event_ids: broken ? ['q1', 'q2'] : ['q2'],
    },
  };
}
