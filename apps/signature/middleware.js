// Every page needs a signed-in VPC session, except the sign-in routes themselves.
import { next } from '@vercel/functions';
import { gate } from './lib/gate.js';

export const config = {
  matcher: ['/((?!auth/|api/|favicon).*)'],
};

export default async function middleware(request) {
  return (await gate(request, process.env.SESSION_SECRET)) || next();
}
