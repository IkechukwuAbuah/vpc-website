// Returns null when the request carries a valid session, otherwise the response to send.
import { SESSION_COOKIE, verify, readCookie } from './session.js';

export async function gate(request, secret) {
  if (!secret) {
    return new Response('Signature Studio is not configured.', { status: 500, headers: { 'Cache-Control': 'no-store' } });
  }
  if (await verify(readCookie(request, SESSION_COOKIE), secret)) return null;
  const url = new URL(request.url);
  const login = new URL('/auth/login', url.origin);
  login.searchParams.set('next', url.pathname + url.search);
  return new Response(null, { status: 302, headers: { Location: login.toString(), 'Cache-Control': 'no-store' } });
}
