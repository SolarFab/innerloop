export const config = { runtime: 'edge' };

// Read-only SQL-over-HTTP endpoint for the dashboard.
//
// Configuration comes from environment variables — nothing is hardcoded:
//   NEON_SQL_URL = the Neon "SQL over HTTP" endpoint
//   NEON_CONN    = connection string of the READ-ONLY role (dashboard_ro)
//
// Access is gated by HTTP Basic Auth in middleware.js, whose matcher covers this
// route too — the endpoint is not reachable without logging in.
//
// The dashboard is served from the same origin as this function, so requests are
// same-origin and need no CORS headers at all.

// Defence in depth. The read-only database role is the real guarantee: dashboard_ro
// holds SELECT on three tables and nothing else, so even a bypass here cannot write.
// This filter just makes the intent explicit and blocks the obvious attempts —
// notably a write smuggled through a CTE, which the old `startsWith('with')` check
// let through:  WITH x AS (DELETE FROM mahlzeiten RETURNING *) SELECT * FROM x
const WRITE_KEYWORDS =
  /\b(insert|update|delete|drop|alter|create|truncate|grant|revoke|copy|vacuum|merge|reindex)\b/i;

function fail(error, status) {
  return new Response(JSON.stringify({ error, rows: [] }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export default async function handler(req) {
  if (req.method !== 'POST') return fail('method not allowed', 405);

  let query;
  try {
    ({ query } = await req.json());
  } catch {
    return fail('invalid JSON body', 400);
  }
  if (typeof query !== 'string' || !query.trim()) return fail('missing query', 400);

  const q = query.trim();

  // One statement only. A single trailing semicolon is fine; a second statement is not.
  if (q.slice(0, -1).includes(';')) return fail('single statement only', 403);

  // Must read...
  if (!/^(select|with)\b/i.test(q)) return fail('read-only endpoint', 403);

  // ...and must not contain a write anywhere in it.
  if (WRITE_KEYWORDS.test(q)) return fail('read-only endpoint', 403);

  const endpoint = process.env.NEON_SQL_URL;
  const connection = process.env.NEON_CONN;
  if (!endpoint || !connection) {
    // Fail loudly rather than fetch(undefined) — this is the single most common
    // setup mistake, so say exactly which variable is missing.
    return fail('server misconfigured: set NEON_SQL_URL and NEON_CONN', 500);
  }

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Neon-Connection-String': connection,
      },
      body: JSON.stringify({ query: q }),
    });
    const data = await res.json();
    return new Response(JSON.stringify(data), {
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (e) {
    // Keep internals (hostnames, driver errors) out of the response body.
    console.error('query failed:', e);
    return fail('query failed', 502);
  }
}
