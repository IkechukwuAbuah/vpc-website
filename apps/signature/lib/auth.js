// Google sign-in for Signature Studio, limited to VPC Google Workspace accounts.
// Authorization-code flow with PKCE, state and nonce. The ID token comes straight from
// Google's token endpoint over TLS, so its claims are checked but its signature is not
// re-verified (Google's guidance for tokens received this way).

import {
  SIGN_OUT_COOKIE, stateCookieName, pendingStateCookies, sessionCookieName, sessionCookies, signOutGeneration,
  SESSION_TTL_S, STATE_TTL_S, SESSION_PURPOSE, STATE_PURPOSE,
  sign, verify, readCookie, readSession, setCookie, clearCookie, randomToken, b64url, fromB64url,
} from './session.js';

const STUDIO_ORIGIN = 'https://sign.vpc.com.ng';
const GOOGLE_AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';
const GOOGLE_ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com']);

export function config(env = process.env) {
  const list = (v) => String(v || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  const cfg = {
    clientId: env.GOOGLE_CLIENT_ID || '',
    clientSecret: env.GOOGLE_CLIENT_SECRET || '',
    secret: env.SESSION_SECRET || '',
    domains: list(env.ALLOWED_DOMAINS || 'vpc.com.ng'),
  };
  const missing = ['clientId', 'clientSecret', 'secret'].filter((k) => !cfg[k]);
  if (missing.length) throw new Error('Missing configuration: ' + missing.join(', '));
  if (cfg.secret.length < 32) throw new Error('SESSION_SECRET must be at least 32 characters');
  if (!cfg.domains.length) throw new Error('ALLOWED_DOMAINS must contain a Workspace domain');
  return cfg;
}

// Only same-site paths may be used as the post-login destination.
export function safeNext(value) {
  if (typeof value !== 'string' || !value.startsWith('/') || value.length > 1024) return '/';
  let url;
  try { url = new URL(value, STUDIO_ORIGIN); } catch { return '/'; }
  if (url.origin !== STUDIO_ORIGIN || url.pathname.startsWith('//')) return '/';
  const path = url.pathname + url.search + url.hash;
  return path.length <= 1024 ? path : '/';
}

export function allowed(claims, cfg) {
  const email = String(claims.email || '').toLowerCase();
  if (claims.email_verified !== true || !email.includes('@')) return false;
  const domain = email.split('@').pop();
  // Workspace accounts carry hd; personal Gmail accounts do not.
  return cfg.domains.includes(domain) && String(claims.hd || '').toLowerCase() === domain;
}

function decodeJwtPayload(jwt) {
  const parts = String(jwt || '').split('.');
  if (parts.length !== 3) throw new Error('malformed id_token');
  return JSON.parse(new TextDecoder().decode(fromB64url(parts[1])));
}

async function pkceChallenge(verifier) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return b64url(new Uint8Array(digest));
}

const noStore = { 'Cache-Control': 'no-store' };

function page(status, title, message, cookie) {
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const body = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title>`
    + `<body style="font-family:Arial,sans-serif;color:#0C1931;max-width:520px;margin:15vh auto;padding:0 20px">`
    + `<h1 style="font-size:22px">${esc(title)}</h1><p>${esc(message)}</p><p><a href="/auth/login">Try again with your VPC account</a></p></body>`;
  const headers = new Headers({ ...noStore, 'Content-Type': 'text/html; charset=utf-8' });
  for (const value of Array.isArray(cookie) ? cookie : [cookie]) {
    if (value) headers.append('Set-Cookie', value);
  }
  return new Response(body, { status, headers });
}

function redirect(location, cookies = [], status = 302) {
  const headers = new Headers({ ...noStore, Location: location });
  for (const c of cookies) headers.append('Set-Cookie', c);
  return new Response(null, { status, headers });
}

export async function login(request, cfg) {
  const url = new URL(request.url);
  if (url.origin !== STUDIO_ORIGIN) {
    const canonical = new URL('/auth/login', STUDIO_ORIGIN);
    canonical.searchParams.set('next', safeNext(url.searchParams.get('next')));
    return redirect(canonical.toString());
  }
  const generation = signOutGeneration(request);
  const activeSession = sessionCookieName(generation);
  if (!activeSession) return page(400, 'Sign-in could not be completed', 'Clear the Studio cookies and try again.');
  const staleCookies = sessionCookies(request).filter((name) => name !== activeSession).map(clearCookie);
  let pending = 0;
  for (const name of pendingStateCookies(request)) {
    const saved = await verify(readCookie(request, name), cfg.secret);
    if (saved?.purpose === STATE_PURPOSE && saved.generation === generation && stateCookieName(saved.state) === name) {
      pending++;
    } else {
      staleCookies.push(clearCookie(name));
    }
  }
  if (pending >= 4) {
    return page(429, 'Too many sign-ins', 'Finish an open Google sign-in or wait ten minutes, then try again.', staleCookies);
  }
  const state = randomToken();
  const nonce = randomToken();
  const verifier = randomToken(48);
  const cookie = await sign({ purpose: STATE_PURPOSE, generation, state, nonce, verifier, next: safeNext(url.searchParams.get('next')) }, cfg.secret, STATE_TTL_S);
  const auth = new URL(GOOGLE_AUTH);
  auth.search = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: `${STUDIO_ORIGIN}/auth/callback`,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    nonce,
    code_challenge: await pkceChallenge(verifier),
    code_challenge_method: 'S256',
    prompt: 'select_account',
    ...(cfg.domains.length === 1 ? { hd: cfg.domains[0] } : {}),
  }).toString();
  return redirect(auth.toString(), [...staleCookies, setCookie(stateCookieName(state), cookie, STATE_TTL_S)]);
}

export async function callback(request, cfg, fetchImpl = fetch) {
  const url = new URL(request.url);
  if (url.origin !== STUDIO_ORIGIN) return page(400, 'Sign-in could not be completed', 'Start again at sign.vpc.com.ng.');
  const state = url.searchParams.get('state');
  const stateCookie = stateCookieName(state);
  const saved = stateCookie ? await verify(readCookie(request, stateCookie), cfg.secret) : null;
  const code = url.searchParams.get('code');
  const sessionCookie = saved && sessionCookieName(saved.generation);
  const validState = sessionCookie && saved.purpose === STATE_PURPOSE && state === saved.state
    && saved.generation === signOutGeneration(request);
  if (url.searchParams.get('error')) {
    return page(401, 'Sign-in cancelled', 'Google did not complete the sign-in.', validState ? clearCookie(stateCookie) : null);
  }
  if (!validState || !code) {
    return page(400, 'Sign-in expired', 'Your sign-in link expired or was opened in another browser. Start again.');
  }
  const finishedState = clearCookie(stateCookie);
  const res = await fetchImpl(GOOGLE_TOKEN, {
    method: 'POST',
    redirect: 'error',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      redirect_uri: `${STUDIO_ORIGIN}/auth/callback`,
      grant_type: 'authorization_code',
      code_verifier: saved.verifier,
    }).toString(),
  }).catch(() => null);
  if (!res?.ok) return page(502, 'Sign-in failed', 'Google did not complete the sign-in. Start again.', finishedState);
  let claims;
  try {
    claims = decodeJwtPayload((await res.json()).id_token);
  } catch {
    return page(502, 'Sign-in failed', 'Google sent an unreadable response. Start again.', finishedState);
  }
  const now = Math.floor(Date.now() / 1000);
  const genuine = GOOGLE_ISSUERS.has(claims?.iss) && claims.aud === cfg.clientId
    && Number.isFinite(claims.exp) && claims.exp > now && claims.nonce === saved.nonce;
  if (!genuine) return page(401, 'Sign-in failed', 'The sign-in could not be verified. Start again.', finishedState);
  if (!allowed(claims, cfg)) {
    return page(403, 'VPC accounts only', 'Signature Studio is for VirgoPoint staff. Sign in with your @vpc.com.ng Google account.', finishedState);
  }
  const session = await sign({ purpose: SESSION_PURPOSE, generation: saved.generation, email: String(claims.email).toLowerCase(), name: String(claims.name || '') }, cfg.secret, SESSION_TTL_S);
  // A callback finishing after sign-out can only write its old generation's cookie.
  return redirect(safeNext(saved.next), [setCookie(sessionCookie, session), finishedState]);
}

export async function me(request, cfg) {
  const s = await readSession(request, cfg.secret);
  if (!s) return Response.json({ error: 'signed_out' }, { status: 401, headers: noStore });
  return Response.json({ email: s.email, name: s.name }, { headers: noStore });
}

export function logout(request) {
  if (request.headers.get('Origin') !== new URL(request.url).origin) {
    return new Response('Forbidden', { status: 403, headers: noStore });
  }
  const generation = setCookie(SIGN_OUT_COOKIE, randomToken());
  const sessionCookie = sessionCookieName(signOutGeneration(request));
  const cookiesToClear = new Set([...sessionCookies(request), ...pendingStateCookies(request)]);
  if (sessionCookie) cookiesToClear.add(sessionCookie);
  const cookies = [generation, ...Array.from(cookiesToClear, clearCookie)];
  return redirect('/auth/signed-out', cookies, 303);
}

export async function handle(request, env = process.env, fetchImpl = fetch) {
  const path = new URL(request.url).pathname.replace(/\/+$/, '');
  if (path === '/auth/signed-out') return page(200, 'Signed out', 'You have signed out of Signature Studio.');
  let cfg;
  try {
    cfg = config(env);
  } catch (e) {
    console.error(e.message);
    return page(500, 'Not configured', 'Sign-in is not set up yet. Tell the VPC tech team.');
  }
  const method = path === '/auth/logout' ? 'POST' : 'GET';
  if (request.method !== method) return new Response('Method not allowed', { status: 405, headers: { ...noStore, Allow: method } });
  switch (path) {
    case '/auth/login': return login(request, cfg);
    case '/auth/callback': return callback(request, cfg, fetchImpl);
    case '/auth/me': return me(request, cfg);
    case '/auth/logout': return logout(request);
    default: return new Response('Not found', { status: 404, headers: noStore });
  }
}
