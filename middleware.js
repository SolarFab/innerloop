// HTTP Basic Auth login wall for the Innerloop dashboard (Vercel Edge Middleware).
// Credentials live in the BASIC_AUTH_USER / BASIC_AUTH_PASS environment variables.
//
// The matcher deliberately covers every route including /api/query, so the SQL
// endpoint is behind the same wall as the page. Verify after deploying:
//   curl -s -o /dev/null -w '%{http_code}\n' -X POST https://YOUR-APP/api/query \
//     -H 'Content-Type: application/json' -d '{"query":"select 1"}'
// It must print 401.
export const config = { matcher: '/((?!favicon.ico).*)' };

const challenge = () =>
  new Response('Authentication required.', {
    status: 401,
    headers: { 'WWW-Authenticate': 'Basic realm="Innerloop", charset="UTF-8"' },
  });

// Constant-time comparison: always walks the full length, so how long the check
// takes doesn't reveal how many leading characters were correct.
function safeEqual(a, b) {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  const len = Math.max(x.length, y.length);
  for (let i = 0; i < len; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

export default function middleware(request) {
  const USER = process.env.BASIC_AUTH_USER;
  const PASS = process.env.BASIC_AUTH_PASS;

  // Fail closed: if the credentials aren't configured, nothing is reachable.
  if (!USER || !PASS) return challenge();

  const auth = request.headers.get('authorization') || '';
  const [scheme, encoded] = auth.split(' ');
  if (scheme !== 'Basic' || !encoded) return challenge();

  let decoded = '';
  try {
    decoded = atob(encoded);
  } catch {
    return challenge();
  }

  const i = decoded.indexOf(':');
  if (i < 0) return challenge();

  // Evaluate both halves before deciding, so a wrong username and a wrong password
  // cost the same.
  const userOk = safeEqual(decoded.slice(0, i), USER);
  const passOk = safeEqual(decoded.slice(i + 1), PASS);
  if (userOk && passOk) return; // authorized → continue to the requested resource

  return challenge();
}
