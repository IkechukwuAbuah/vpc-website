// Signed, expiring tokens for the session and OAuth-state cookies.
// Format: base64url(JSON payload) + "." + base64url(HMAC-SHA256(payload)).
// Web Crypto only, so the same code runs in Routing Middleware and in Functions.

export const SESSION_COOKIE = '__Host-vpcsig';
export const SIGN_OUT_COOKIE = '__Host-vpcsig-sign-out';
const STATE_COOKIE_PREFIX = '__Host-vpcsig-oauth-';
const RANDOM_TOKEN = /^[A-Za-z0-9_-]{43}$/;

export function stateCookieName(state) {
  return RANDOM_TOKEN.test(state ?? '') ? STATE_COOKIE_PREFIX + state : null;
}

export function pendingStateCookies(request) {
  return cookieNames(request)
    .filter((name) => name.startsWith(STATE_COOKIE_PREFIX) && RANDOM_TOKEN.test(name.slice(STATE_COOKIE_PREFIX.length)));
}

export function sessionCookies(request) {
  const prefix = `${SESSION_COOKIE}-`;
  return cookieNames(request)
    .filter((name) => name === SESSION_COOKIE || (name.startsWith(prefix) && RANDOM_TOKEN.test(name.slice(prefix.length))));
}

function cookieNames(request) {
  return (request.headers.get('cookie') || '').split(';')
    .map((part) => part.split('=', 1)[0].trim());
}

export function signOutGeneration(request) {
  return readCookie(request, SIGN_OUT_COOKIE) ?? '';
}

export function sessionCookieName(generation) {
  if (!generation) return SESSION_COOKIE;
  return RANDOM_TOKEN.test(generation) ? `${SESSION_COOKIE}-${generation}` : null;
}

export const SESSION_TTL_S = 8 * 60 * 60; // one working day
export const STATE_TTL_S = 10 * 60;
export const SESSION_PURPOSE = 'studio-session';
export const STATE_PURPOSE = 'google-oauth-state';

const enc = new TextEncoder();
const dec = new TextDecoder();

export function b64url(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromB64url(str) {
  const s = str.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '='.repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function hmacKey(secret) {
  if (!secret || secret.length < 32) throw new Error('SESSION_SECRET must be at least 32 characters');
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

export async function sign(payload, secret, ttlSeconds, now = Date.now()) {
  const body = b64url(enc.encode(JSON.stringify({ ...payload, exp: Math.floor(now / 1000) + ttlSeconds })));
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(body)));
  return body + '.' + b64url(sig);
}

// Returns the payload, or null if the token is missing, tampered with or expired.
export async function verify(token, secret, now = Date.now()) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  let ok = false;
  try {
    ok = await crypto.subtle.verify('HMAC', await hmacKey(secret), fromB64url(parts[1]), enc.encode(parts[0]));
  } catch {
    return null;
  }
  if (!ok) return null;
  let payload;
  try {
    payload = JSON.parse(dec.decode(fromB64url(parts[0])));
  } catch {
    return null;
  }
  if (!payload || typeof payload.exp !== 'number' || payload.exp <= Math.floor(now / 1000)) return null;
  return payload;
}

export async function readSession(request, secret) {
  const generation = signOutGeneration(request);
  const name = sessionCookieName(generation);
  if (!name) return null;
  const session = await verify(readCookie(request, name), secret);
  if (session?.purpose !== SESSION_PURPOSE || typeof session.email !== 'string' || !session.email
    || session.generation !== generation) return null;
  return session;
}

export function readCookie(request, name) {
  const header = request.headers.get('cookie') || '';
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > -1 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

export function setCookie(name, value, maxAgeSeconds) {
  const expiry = maxAgeSeconds === undefined ? '' : `; Max-Age=${maxAgeSeconds}`;
  return `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax${expiry}`;
}

export function clearCookie(name) {
  return setCookie(name, '', 0);
}

export function randomToken(bytes = 32) {
  return b64url(crypto.getRandomValues(new Uint8Array(bytes)));
}
