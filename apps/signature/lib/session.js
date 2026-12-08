// Signed, expiring tokens for the session and OAuth-state cookies.
// Format: base64url(JSON payload) + "." + base64url(HMAC-SHA256(payload)).
// Web Crypto only, so the same code runs in Routing Middleware and in Functions.

export const SESSION_COOKIE = '__Host-vpcsig';
export const SIGN_OUT_COOKIE = '__Host-vpcsig-sign-out';
const STATE_COOKIE_PREFIX = '__Host-vpcsig-oauth-';
const STATE_SLOTS = ['0', '1', '2', '3'];

export function stateCookieName(state) {
  return typeof state === 'string' && /^[0-3]\.[A-Za-z0-9_-]{43}$/.test(state)
    ? STATE_COOKIE_PREFIX + state[0] : null;
}

export function pendingStateCookies(request) {
  return STATE_SLOTS.map((slot) => STATE_COOKIE_PREFIX + slot)
    .filter((name) => readCookie(request, name) !== null);
}

export function newOAuthState(request) {
  const pending = new Set(pendingStateCookies(request));
  const vacant = STATE_SLOTS.filter((slot) => !pending.has(STATE_COOKIE_PREFIX + slot));
  const slots = vacant.length ? vacant : STATE_SLOTS;
  const slot = slots[crypto.getRandomValues(new Uint8Array(1))[0] % slots.length];
  return slot + '.' + randomToken();
}

export function signOutGeneration(request) {
  return readCookie(request, SIGN_OUT_COOKIE) ?? '';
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
  const session = await verify(readCookie(request, SESSION_COOKIE), secret);
  if (session?.purpose !== SESSION_PURPOSE || typeof session.email !== 'string' || !session.email
    || session.generation !== signOutGeneration(request)) return null;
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
  return `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
}

export function clearCookie(name) {
  return `${name}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

export function randomToken(bytes = 32) {
  return b64url(crypto.getRandomValues(new Uint8Array(bytes)));
}
