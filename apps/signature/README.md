# Signature Studio (sign.vpc.com.ng)

The staff email-signature maker, behind **Sign in with Google**. Only verified Google Workspace
accounts on `@vpc.com.ng` get in. The signed-in
address fills and locks the email field, so people make signatures with their own address.

The signature logos stay public on `https://vpc.com.ng/brand/email/`, because recipients' mail
apps load them without signing in.

## Files

```
public/index.html, studio.js   the Studio (from site/signature.html; script moved out for the CSP)
middleware.js                  every page needs a session; signed-out visitors go to /auth/login
api/auth.js                    one function for /auth/login, /auth/callback, /auth/me, /auth/logout
lib/session.js                 HMAC-signed, expiring cookie tokens (Web Crypto)
lib/auth.js                    Google OAuth (code flow + PKCE, state, nonce) and the domain check
lib/gate.js                    the session check the middleware runs
vercel.json                    rewrites /auth/* to the function; security headers on every response
test/auth.test.js              node --test, no network
```

Sign-in lasts up to eight hours within the browser session. Cookies are `__Host-` prefixed,
HttpOnly, Secure and SameSite=Lax. Browsers configured to restore sessions may retain them on restart.

## Test

```bash
cd apps/signature && npm test
```

## Set up (one time)

1. **Google OAuth client** (a VPC Google Workspace admin): Google Cloud console → APIs & Services →
   OAuth consent screen, user type **Internal**. Then Credentials → Create OAuth client ID → Web
   application. Authorised redirect URI: `https://sign.vpc.com.ng/auth/callback`.
2. **Vercel project**: new project in the VPC team, linked to this repo, **Root Directory
   `apps/signature`**, framework Other. Environment variables (Production):
   - `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` from step 1
   - `SESSION_SECRET`: a random string of at least 32 characters (`openssl rand -base64 48`)
   - `ALLOWED_DOMAINS`: `vpc.com.ng` (comma-separated if Haulage gets its own domain)
3. **Domain**: add `sign.vpc.com.ng` to the project and create the DNS record Vercel shows.
4. **Check**: open `https://sign.vpc.com.ng` signed out (goes to Google), sign in with a
   `@vpc.com.ng` account (Studio opens, email locked), then try a personal Gmail (refused). Confirm staff in both VPC Capital and Haulage can sign in
   with their eligible Workspace accounts before redirecting the old Studio.
5. **Cut over**: after step 4 passes, make a separate main-site release. Remove
   `site/signature.html` and add temporary redirects for both `/signature` and
   `/signature.html` to `https://sign.vpc.com.ng/`. Verify the redirects and both public
   email logo URLs. For rollback, restore the previous `vpc-ng` production deployment.

Until the cutover, the existing Studio at `https://vpc.com.ng/signature` remains available.

Rotating `SESSION_SECRET` signs everyone out, which is the way to force a fresh sign-in.
