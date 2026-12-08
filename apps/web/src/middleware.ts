import { NextResponse, type NextRequest } from 'next/server';

/**
 * Fast redirect for signed-out visitors. This only checks that a session cookie exists;
 * the API validates the session on every request.
 */
const SESSION_COOKIES = ['fm_session', '__Host-fm_session'];
const PUBLIC_PREFIXES = ['/login', '/forgot-password', '/reset-password', '/invite'];

export function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  if (PUBLIC_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`))) {
    return NextResponse.next();
  }
  const hasSession = SESSION_COOKIES.some((c) => req.cookies.has(c));
  if (!hasSession) {
    const url = req.nextUrl.clone();
    url.pathname = '/login';
    url.search = pathname === '/' ? '' : `?next=${encodeURIComponent(pathname + search)}`;
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  // Skip API proxy, Next internals and static files. The service worker loads without a session.
  matcher: ['/((?!api|_next/static|_next/image|favicon.ico|sw\\.js$|.*\\.(?:svg|png|jpg|ico|webmanifest)$).*)'],
};
