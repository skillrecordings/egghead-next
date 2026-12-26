import {NextRequest, NextResponse} from 'next/server'
import {getMiddlewareResponse} from '@/server/get-middleware-response'
import {getCanonicalContentQueryRedirect} from '@/server/content-query-canonicalization'
import {getCanonicalSearchQueryRedirect} from '@/server/search-query-canonicalization'

const PUBLIC_FILE = /\.(.*)$/

// The allow-list of paths where this middleware executes (perf).
// `has` clauses on /courses/* and /lessons/* mean middleware only fires when
// a strip-worthy query key is present, letting clean URLs serve directly
// from the static ISR cache. Keys must stay in sync with SHARED_STRIP_KEYS /
// LESSON_CONTEXT_STRIP_KEYS in content-query-canonicalization.ts. Listed
// inline because Next.js statically analyzes this export — helpers/spreads
// would fail the build with "Invalid segment configuration export".
export const config = {
  matcher: [
    {
      source: '/:path*',
      has: [{type: 'host', value: 'beta\\.egghead\\.io'}],
    },
    '/pricing',
    '/pricing/:path*',
    '/q',
    '/q/:path*',
    {
      source: '/courses/:path*',
      has: [
        {type: 'query', key: 'utm_source'},
        {type: 'query', key: 'utm_medium'},
        {type: 'query', key: 'utm_campaign'},
        {type: 'query', key: 'utm_content'},
        {type: 'query', key: 'utm_term'},
        {type: 'query', key: 'af'},
        {type: 'query', key: 'rc'},
        {type: 'query', key: 'ref'},
        {type: 'query', key: '_cio_id'},
        {type: 'query', key: 'cio_id'},
      ],
    },
    {
      source: '/lessons/:path*',
      has: [
        {type: 'query', key: 'utm_source'},
        {type: 'query', key: 'utm_medium'},
        {type: 'query', key: 'utm_campaign'},
        {type: 'query', key: 'utm_content'},
        {type: 'query', key: 'utm_term'},
        {type: 'query', key: 'af'},
        {type: 'query', key: 'rc'},
        {type: 'query', key: 'ref'},
        {type: 'query', key: '_cio_id'},
        {type: 'query', key: 'cio_id'},
        {type: 'query', key: 'course'},
        {type: 'query', key: 'pl'},
      ],
    },
  ],
}

const BETA_API = /^\/(?:api|graphql|\.well-known\/vercel\/flags)(?:\/|$)/i

// Inspect nested escapes without changing the URL we send for ordinary pages.
function isBetaPage(pathname: string) {
  try {
    for (let depth = 0; depth < 4; depth++) {
      const decoded = decodeURIComponent(pathname)
      // A literal percent from %25 (e.g. 100%-css) isn't another escape.
      if (!/%[0-9a-f]{2}/i.test(decoded)) {
        return !BETA_API.test(decoded.replace(/[\\/]+/g, '/'))
      }
      pathname = decoded
    }
  } catch {
    return false
  }
  return false
}

export async function middleware(req: NextRequest) {
  // Match the Host header Next uses for routing, not the internal server URL.
  const host = req.headers.get('host') ?? req.nextUrl.host
  if (/^beta\.egghead\.io(?::\d+)?$/i.test(host)) {
    const headers = {'Cache-Control': 'no-store'}
    const {pathname, search} = req.nextUrl
    if (!['GET', 'HEAD'].includes(req.method) || !isBetaPage(pathname)) {
      return new NextResponse(null, {status: 410, headers})
    }

    // Assign the path, never resolve it as a URL that could change the host.
    const destination = new URL('https://egghead.io')
    destination.pathname = pathname
    destination.search = search
    return NextResponse.redirect(destination, {status: 307, headers})
  }

  // think favicon etc as PUBLIC_FILE
  if (PUBLIC_FILE.test(req.nextUrl.pathname)) return NextResponse.next()

  const canonicalRedirect = getCanonicalContentQueryRedirect(req)
  if (canonicalRedirect) return canonicalRedirect

  const canonicalSearchRedirect = getCanonicalSearchQueryRedirect(req)
  if (canonicalSearchRedirect) return canonicalSearchRedirect

  if (
    req.nextUrl.pathname.startsWith('/pricing') ||
    req.nextUrl.pathname === '/q' ||
    req.nextUrl.pathname.startsWith('/q/')
  ) {
    return getMiddlewareResponse(req)
  }

  return NextResponse.next()
}
