import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle, safeNext, allowed } from '../lib/auth.js';
import { sign, verify, b64url, SESSION_COOKIE, SIGN_OUT_COOKIE, stateCookieName, sessionCookieName, SESSION_PURPOSE, SESSION_TTL_S } from '../lib/session.js';
import { gate } from '../lib/gate.js';

const ENV = {
  GOOGLE_CLIENT_ID: 'client-123.apps.googleusercontent.com',
  GOOGLE_CLIENT_SECRET: 'shh',
  SESSION_SECRET: 'x'.repeat(48),
  ALLOWED_DOMAINS: 'vpc.com.ng',
};
const ORIGIN = 'https://sign.vpc.com.ng';
const req = (path, cookie) => new Request(ORIGIN + path, { headers: cookie ? { cookie } : {} });
const cookieValue = (res, name) => {
  for (const c of res.headers.getSetCookie()) if (c.startsWith(name + '=')) return c.split(';')[0].slice(name.length + 1);
  return null;
};
const jwt = (claims) => ['e30', b64url(new TextEncoder().encode(JSON.stringify(claims))), 'sig'].join('.');

async function startLogin(next = '/', cookie) {
  const res = await handle(req('/auth/login?next=' + encodeURIComponent(next), cookie), ENV);
  assert.equal(res.status, 302);
  const google = new URL(res.headers.get('location'));
  return { google, stateCookie: cookieValue(res, stateCookieName(google.searchParams.get('state'))), res };
}

function googleReturns(claims, capture = {}) {
  return async (url, init) => {
    capture.url = url;
    capture.body = new URLSearchParams(init.body);
    return Response.json({ id_token: jwt(claims) });
  };
}

function goodClaims(google, extra = {}) {
  return {
    iss: 'https://accounts.google.com', aud: ENV.GOOGLE_CLIENT_ID, exp: Math.floor(Date.now() / 1000) + 300,
    nonce: google.searchParams.get('nonce'), email: 'ada@vpc.com.ng', email_verified: true, hd: 'vpc.com.ng', name: 'Ada Obi',
    ...extra,
  };
}

async function finish(google, stateCookie, claims, capture, browserCookies) {
  const cb = `/auth/callback?code=abc&state=${google.searchParams.get('state')}`;
  const state = `${stateCookieName(google.searchParams.get('state'))}=${stateCookie}`;
  return handle(req(cb, [state, browserCookies].filter(Boolean).join('; ')), ENV, googleReturns(claims, capture));
}

test('login sends the user to Google with PKCE, state, nonce and the vpc.com.ng hint', async () => {
  const { google, stateCookie, res } = await startLogin('/');
  assert.equal(google.origin + google.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(google.searchParams.get('hd'), 'vpc.com.ng');
  assert.equal(google.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(google.searchParams.get('redirect_uri'), ORIGIN + '/auth/callback');
  assert.ok(google.searchParams.get('state') && google.searchParams.get('nonce'));
  assert.ok(stateCookie);
  const set = res.headers.getSetCookie().join('\n');
  assert.match(set, /__Host-vpcsig-oauth-[A-Za-z0-9_-]{43}=.*HttpOnly; Secure; SameSite=Lax/);
});

test('a VPC Workspace account gets a session and lands on the studio', async () => {
  const { google, stateCookie } = await startLogin('/');
  const capture = {};
  const res = await finish(google, stateCookie, goodClaims(google), capture);
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), '/');
  assert.equal(capture.body.get('client_secret'), 'shh');
  assert.ok(capture.body.get('code_verifier'));
  const session = cookieValue(res, SESSION_COOKIE);
  const me = await handle(req('/auth/me', `${SESSION_COOKIE}=${session}`), ENV);
  assert.deepEqual(await me.json(), { email: 'ada@vpc.com.ng', name: 'Ada Obi' });
});

for (const [label, extra, status] of [
  ['personal Gmail', { email: 'ada@gmail.com', hd: undefined }, 403],
  ['other Workspace domain', { email: 'ada@evil.ng', hd: 'evil.ng' }, 403],
  ['vpc address without Workspace hd claim', { hd: undefined }, 403],
  ['unverified email', { email_verified: false }, 403],
  ['token for another app', { aud: 'other-client' }, 401],
  ['wrong issuer', { iss: 'https://evil.example' }, 401],
  ['expired token', { exp: 1 }, 401],
  ['wrong nonce', { nonce: 'replayed' }, 401],
]) {
  test(`rejects ${label}`, async () => {
    const { google, stateCookie } = await startLogin();
    const res = await finish(google, stateCookie, goodClaims(google, extra));
    assert.equal(res.status, status);
    assert.equal(cookieValue(res, SESSION_COOKIE), null);
  });
}

test('rejects a callback whose state does not match the browser cookie', async () => {
  const { google, stateCookie } = await startLogin();
  const res = await handle(req('/auth/callback?code=abc&state=forged', `${stateCookieName(google.searchParams.get('state'))}=${stateCookie}`), ENV, googleReturns(goodClaims(google)));
  assert.equal(res.status, 400);
});

test('rejects a callback with no state cookie (login CSRF)', async () => {
  const { google } = await startLogin();
  const res = await handle(req(`/auth/callback?code=abc&state=${google.searchParams.get('state')}`), ENV, googleReturns(goodClaims(google)));
  assert.equal(res.status, 400);
});

test('post-login destination stays on this site', () => {
  assert.equal(safeNext('/'), '/');
  assert.equal(safeNext('/?x=1'), '/?x=1');
  assert.equal(safeNext('//evil.com'), '/');
  assert.equal(safeNext('/\\evil.com'), '/');
  assert.equal(safeNext('https://evil.com'), '/');
  assert.equal(safeNext(null), '/');
});

test('me is 401 without a session, and with a tampered one', async () => {
  assert.equal((await handle(req('/auth/me'), ENV)).status, 401);
  const good = await sign({ purpose: SESSION_PURPOSE, generation: '', email: 'ada@vpc.com.ng' }, ENV.SESSION_SECRET, 60);
  const [body, sig] = good.split('.');
  const forgedBody = b64url(new TextEncoder().encode(JSON.stringify({ email: 'boss@vpc.com.ng', exp: 9e9 })));
  assert.equal((await handle(req('/auth/me', `${SESSION_COOKIE}=${forgedBody}.${sig}`), ENV)).status, 401);
  assert.equal((await handle(req('/auth/me', `${SESSION_COOKIE}=${body}.${sig}`), ENV)).status, 200);
});

test('sessions expire', async () => {
  const t = await sign({ purpose: SESSION_PURPOSE, generation: '', email: 'a@vpc.com.ng' }, ENV.SESSION_SECRET, 60, Date.now() - 120_000);
  assert.equal(await verify(t, ENV.SESSION_SECRET), null);
});

test('logout clears the session cookie', async () => {
  assert.equal((await handle(req('/auth/logout'), ENV)).status, 405);
  const res = await handle(new Request(ORIGIN + '/auth/logout', {
    method: 'POST', headers: { Origin: ORIGIN },
  }), ENV);
  assert.equal(res.status, 303);
  assert.match(res.headers.getSetCookie().join('\n'), /__Host-vpcsig=; .*Max-Age=0/);
});

test('missing configuration fails closed', async () => {
  const res = await handle(req('/auth/login'), { SESSION_SECRET: ENV.SESSION_SECRET });
  assert.equal(res.status, 500);
  const g = await gate(req('/'), '');
  assert.equal(g.status, 500);
});

test('gate redirects signed-out visitors to login and lets sessions through', async () => {
  const out = await gate(req('/?brand=haulage'), ENV.SESSION_SECRET);
  assert.equal(out.status, 302);
  const loc = new URL(out.headers.get('location'));
  assert.equal(loc.pathname, '/auth/login');
  assert.equal(loc.searchParams.get('next'), '/?brand=haulage');
  const s = await sign({ purpose: SESSION_PURPOSE, generation: '', email: 'ada@vpc.com.ng' }, ENV.SESSION_SECRET, 60);
  assert.equal(await gate(req('/', `${SESSION_COOKIE}=${s}`), ENV.SESSION_SECRET), null);
});

test('sign-in state and session tokens have distinct purposes', async () => {
  const { stateCookie } = await startLogin();
  assert.equal((await verify(stateCookie, ENV.SESSION_SECRET)).purpose, 'google-oauth-state');
  const { google, stateCookie: state } = await startLogin();
  const res = await finish(google, state, goodClaims(google));
  const session = await verify(cookieValue(res, SESSION_COOKIE), ENV.SESSION_SECRET);
  assert.equal(session.purpose, SESSION_PURPOSE);
  assert.equal(session.email, 'ada@vpc.com.ng');
});

test('outside origins cannot sign out a session', async () => {
  const res = await handle(new Request(ORIGIN + '/auth/logout', {
    method: 'POST', headers: { Origin: 'https://other.example' },
  }), ENV);
  assert.equal(res.status, 403);
  assert.equal(res.headers.getSetCookie().length, 0);
});

test('two simultaneous sign-ins started with identical cookies complete independently', async () => {
  const [first, second] = await Promise.all([startLogin(), startLogin()]);
  const incomingCookies = [first, second].map(({ google, stateCookie }) =>
    stateCookieName(google.searchParams.get('state')) + '=' + stateCookie).join('; ');
  for (const { google } of [first, second]) {
    const state = google.searchParams.get('state');
    const response = await handle(req('/auth/callback?code=abc&state=' + state, incomingCookies), ENV, googleReturns(goodClaims(google)));
    assert.equal(response.status, 302);
    assert.ok(cookieValue(response, SESSION_COOKIE));
    const cleared = response.headers.getSetCookie().find((cookie) => cookie.startsWith(stateCookieName(state) + '=;'));
    assert.match(cleared, /Max-Age=0/);
  }
});


test('logout clears the session and pending Google sign-ins', async () => {
  const first = await startLogin();
  const second = await startLogin('/', stateCookieName(first.google.searchParams.get('state')) + '=' + first.stateCookie);
  const names = [first, second].map(({ google }) => stateCookieName(google.searchParams.get('state')));
  const cookie = names.map((name, i) => name + '=' + [first, second][i].stateCookie).join('; ');
  const response = await handle(new Request(ORIGIN + '/auth/logout', {
    method: 'POST', headers: { Origin: ORIGIN, Cookie: cookie },
  }), ENV);
  for (const name of [SESSION_COOKIE, ...names]) assert.equal(cookieValue(response, name), '');
});

test('a browser with four pending sign-ins cannot start another', async () => {
  const cookies = new Map();
  for (let index = 0; index < 4; index++) {
    const flow = await startLogin('/', [...cookies.entries()].map((pair) => pair.join('=')).join('; '));
    cookies.set(stateCookieName(flow.google.searchParams.get('state')), flow.stateCookie);
  }
  assert.equal(cookies.size, 4);
  const header = [...cookies.entries()].map((pair) => pair.join('=')).join('; ');
  const response = await handle(req('/auth/login', header), ENV);
  assert.equal(response.status, 429);
  assert.deepEqual(response.headers.getSetCookie(), []);
});

test('late OAuth cookies from before logout do not block a fresh sign-in', async () => {
  const pending = await Promise.all(Array.from({ length: 4 }, () => startLogin()));
  const logout = await handle(new Request(ORIGIN + '/auth/logout', {
    method: 'POST', headers: { Origin: ORIGIN },
  }), ENV);
  const generation = cookieValue(logout, SIGN_OUT_COOKIE);
  const names = pending.map((flow) => stateCookieName(flow.google.searchParams.get('state')));
  const cookies = pending.map((flow, i) => `${names[i]}=${flow.stateCookie}`);
  cookies.push(`${SIGN_OUT_COOKIE}=${generation}`);
  const fresh = await startLogin('/', cookies.join('; '));
  for (const name of names) assert.equal(cookieValue(fresh.res, name), '');
});

test('cancelling a matching Google attempt clears its cookie', async () => {
  const { google, stateCookie } = await startLogin();
  const state = google.searchParams.get('state');
  const key = stateCookieName(state);
  const response = await handle(req('/auth/callback?error=access_denied&state=' + state, key + '=' + stateCookie), ENV);
  assert.equal(response.status, 401);
  assert.equal(cookieValue(response, key), '');
});

test('a session issued by a callback that began before sign-out stays signed out', async () => {
  const { google, stateCookie } = await startLogin();
  const logout = await handle(new Request(ORIGIN + '/auth/logout', {
    method: 'POST', headers: { Origin: ORIGIN },
  }), ENV);
  const generation = cookieValue(logout, SIGN_OUT_COOKIE);
  assert.ok(generation);
  const login = await finish(google, stateCookie, goodClaims(google));
  const session = cookieValue(login, SESSION_COOKIE);
  assert.ok(session);
  const cookie = SESSION_COOKIE + '=' + session + '; ' + SIGN_OUT_COOKIE + '=' + generation;
  assert.equal((await handle(req('/auth/me', cookie), ENV)).status, 401);
});

test('a callback from before sign-out cannot replace a new session', async () => {
  const old = await startLogin();
  const logout = await handle(new Request(ORIGIN + '/auth/logout', {
    method: 'POST', headers: { Origin: ORIGIN },
  }), ENV);
  const marker = logout.headers.getSetCookie().find((c) => c.startsWith(SIGN_OUT_COOKIE + '='));
  assert.doesNotMatch(marker, /Max-Age|Expires/i);
  const generation = cookieValue(logout, SIGN_OUT_COOKIE);
  const markerPair = `${SIGN_OUT_COOKIE}=${generation}`;
  const fresh = await startLogin('/', markerPair);
  const freshResponse = await finish(fresh.google, fresh.stateCookie, goodClaims(fresh.google), {}, markerPair);
  const lateResponse = await finish(old.google, old.stateCookie, goodClaims(old.google, { email: 'old@vpc.com.ng' }));
  const freshName = sessionCookieName(generation);
  const freshCookie = freshResponse.headers.getSetCookie().find((c) => c.startsWith(freshName + '='));
  assert.doesNotMatch(freshCookie, /Max-Age|Expires/i);
  assert.equal(cookieValue(lateResponse, freshName), null);

  const active = cookieValue(freshResponse, freshName);
  const late = cookieValue(lateResponse, SESSION_COOKIE);
  const browserCookies = `${markerPair}; ${freshName}=${active}; ${SESSION_COOKIE}=${late}`;
  const me = await handle(req('/auth/me', browserCookies), ENV);
  assert.deepEqual(await me.json(), { email: 'ada@vpc.com.ng', name: 'Ada Obi' });
  assert.ok(await verify(active, ENV.SESSION_SECRET, Date.now() + (SESSION_TTL_S - 2) * 1000));
  assert.equal(await verify(active, ENV.SESSION_SECRET, Date.now() + SESSION_TTL_S * 1000), null);
  const signOut = await handle(new Request(ORIGIN + '/auth/logout', {
    method: 'POST', headers: { Origin: ORIGIN, Cookie: browserCookies },
  }), ENV);
  assert.equal(cookieValue(signOut, SESSION_COOKIE), '');
  assert.equal(cookieValue(signOut, freshName), '');
});

test('alias sign-in moves to the registered Studio origin before starting Google sign-in', async () => {
  const result = await handle(new Request('https://vpc-signature.vercel.app/auth/login?next=%2F%3Fbrand%3Dvpc'), ENV);
  assert.equal(result.status, 302);
  assert.equal(result.headers.get('location'), ORIGIN + '/auth/login?next=%2F%3Fbrand%3Dvpc');
  assert.equal(result.headers.getSetCookie().length, 0);
});

test('return paths are serialized for the Location header', () => {
  assert.equal(safeNext('/?name=Òbí'), '/?name=%C3%92b%C3%AD');
  assert.equal(safeNext('/draft/..//other.example'), '/');
  assert.equal(safeNext('//['), '/');
  assert.equal(safeNext('/?name=' + 'Ò'.repeat(600)), '/');
});
