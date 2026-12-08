// Returns null when the request carries a valid session, otherwise the response to send.
import { readSession } from './session.js';

export async function gate(request, secret) {
  if (!secret || secret.length < 32) {
    return new Response('Signature Studio is not configured.', { status: 500, headers: { 'Cache-Control': 'no-store' } });
  }
  if (await readSession(request, secret)) return null;
  const url = new URL(request.url);
  const login = new URL('/auth/login', url.origin);
  login.searchParams.set('next', url.pathname + url.search);
  return new Response(null, { status: 302, headers: { Location: login.toString(), 'Cache-Control': 'no-store' } });
}
