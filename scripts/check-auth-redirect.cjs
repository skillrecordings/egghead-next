// Offline regression test. From the repo root, with Playwright and esbuild
// installed in a scratch directory and the Firefox and WebKit browsers installed:
// NODE_PATH=/path/to/scratch/node_modules node scripts/check-auth-redirect.cjs
// Optional: WEBKIT_PATH overrides the installed WebKit executable.
const assert = require('node:assert/strict')
const {execFileSync} = require('node:child_process')
const fs = require('node:fs')
const http = require('node:http')
const https = require('node:https')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
const {setTimeout: delay} = require('node:timers/promises')
const {build} = require('esbuild')
const {firefox, webkit} = require('playwright')

const egghead = 'https://egghead.io'
const rails = 'https://app.egghead.io'
const token = 'synthetic-fixture-token'
const sessionCookie = 'eh_token_2020_11_22'
const shims = {
  // Baseline Pages Router -> App Router navigation is a full page load.
  'next/router': `export const useRouter = () => ({replace: path => window.location.replace(path)})`,
  '@/utils/analytics': 'export default { identify() {} }',
  '../hooks/use-affiliate-assigner': 'export default function noop() {}',
  '../hooks/use-token-signer': 'export default function noop() {}',
  '@/server/ability':
    'export const canDoNothingAbility = {}; export const getAbilityFromToken = async () => canDoNothingAbility',
}

async function bundle() {
  const root = process.cwd()
  const result = await build({
    stdin: {
      resolveDir: root,
      loader: 'tsx',
      contents: `
        import * as React from 'react';
        import {createRoot} from 'react-dom/client';
        import Redirect from '@/pages/redirect';
        import {ViewerProvider} from '@/context/viewer-context';
        import Auth from '@/utils/auth';
        if (window.location.pathname === '/refresh-fixture') {
          const auth = new Auth();
          window.refreshFixture = () => auth.refreshUser();
        } else {
          createRoot(document.getElementById('root')).render(<ViewerProvider><Redirect /></ViewerProvider>);
        }
      `,
    },
    bundle: true,
    write: false,
    define: {
      'process.env.NODE_ENV': '"production"',
      'process.env.EGGHEAD_LOG_SAMPLE_RATE': 'undefined',
      'process.env.NEXT_PUBLIC_AUTH_DOMAIN': JSON.stringify(rails),
      'process.env.NEXT_PUBLIC_AUTH_COOKIE_DOMAIN': '".egghead.io"',
      'process.env.NEXT_PUBLIC_REDIRECT_URI': JSON.stringify(
        `${egghead}/redirect`,
      ),
      'process.env.NEXT_PUBLIC_CLIENT_ID': '"fixture-app"',
    },
    plugins: [
      {
        name: 'fixture-shims',
        setup(builder) {
          builder.onResolve({filter: /.*/}, ({path: name}) => {
            if (Object.hasOwn(shims, name))
              return {path: name, namespace: 'fixture'}
            if (name.startsWith('@/')) {
              return builder.resolve(path.resolve(root, 'src', name.slice(2)), {
                kind: 'import-statement',
                resolveDir: root,
              })
            }
          })
          builder.onLoad(
            {filter: /.*/, namespace: 'fixture'},
            ({path: name}) => ({contents: shims[name]}),
          )
        },
      },
    ],
  })
  return result.outputFiles[0].text
}

async function serveLocally(credentials, handler) {
  const tls = https.createServer(credentials, handler)
  const proxy = http.createServer((_req, res) => res.writeHead(403).end())
  const connections = new Set()
  proxy.on('connection', (socket) => {
    connections.add(socket)
    socket.on('close', () => connections.delete(socket))
  })
  for (const server of [tls, proxy]) {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  }
  // Keep real cookie origins, but never let a fixture request hit any live host.
  proxy.on('connect', (req, socket, head) => {
    if (
      ![new URL(egghead).hostname, new URL(rails).hostname].some(
        (host) => `${host}:443` === req.url,
      )
    ) {
      return socket.end('HTTP/1.1 403 Forbidden\r\n\r\n')
    }
    const upstream = net.connect(tls.address().port, '127.0.0.1', () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      if (head.length) upstream.write(head)
      upstream.pipe(socket).pipe(upstream)
    })
    socket.on('error', () => upstream.destroy())
    socket.on('close', () => upstream.destroy())
    upstream.on('error', () => socket.destroy())
    upstream.on('close', () => socket.destroy())
  })
  return {
    url: `http://127.0.0.1:${proxy.address().port}`,
    close() {
      for (const socket of connections) socket.destroy()
      proxy.close()
      tls.close()
    },
  }
}

async function check({engine, executablePath, script, credentials}) {
  let requestsWithToken = 0
  let currentRequests = 0
  let viewerResponseSent = false
  let profileBeforeViewer = false
  const hasTokenCookie = (request) =>
    request.headers.cookie?.split('; ').includes(`${sessionCookie}=${token}`)
  const fixture = await serveLocally(credentials, async (req, res) => {
    const url = new URL(req.url, `https://${req.headers.host}`)
    if (url.origin === rails && url.pathname === '/token/fixture') {
      return res
        .writeHead(302, {
          location: `${egghead}/redirect#access_token=${token}&token_type=bearer&expires_in=5184000`,
        })
        .end()
    }
    if (url.origin !== egghead) return res.writeHead(400).end()
    if (url.pathname === '/redirect' || url.pathname === '/refresh-fixture') {
      return res
        .writeHead(200, {'content-type': 'text/html'})
        .end(
          '<!doctype html><div id="root"></div><script src="/fixture.js"></script>',
        )
    }
    if (url.pathname === '/fixture.js')
      return res
        .writeHead(200, {'content-type': 'application/javascript'})
        .end(script)
    if (url.pathname === '/api/auth-readback') return res.writeHead(204).end()
    if (url.pathname === '/api/users/current') {
      currentRequests++
      const valid =
        hasTokenCookie(req) && req.headers.authorization === `Bearer ${token}`
      if (valid) requestsWithToken++
      await delay(400)
      viewerResponseSent = true
      return res
        .writeHead(200, {
          'content-type': 'application/json',
          'cache-control': 'no-store',
        })
        .end(JSON.stringify(valid ? {id: 42} : null))
    }
    if (url.pathname === '/user/profile') {
      profileBeforeViewer = !viewerResponseSent
      const signedIn = hasTokenCookie(req) && viewerResponseSent
      return res
        .writeHead(200, {'content-type': 'text/html'})
        .end(signedIn ? 'Signed in' : 'Signed out')
    }
    res.writeHead(404).end()
  })
  let browser
  try {
    browser = await engine.launch({
      executablePath,
      proxy: {server: fixture.url},
    })
    const context = await browser.newContext({
      ignoreHTTPSErrors: true,
      serviceWorkers: 'block',
    })
    await context.addCookies([
      {
        name: 'last-resource',
        value: encodeURIComponent(JSON.stringify({path: '/user/profile'})),
        domain: '.egghead.io',
        path: '/',
        secure: true,
        sameSite: 'Lax',
      },
    ])
    const page = await context.newPage()
    page.on('pageerror', (error) => console.error(error))
    await page.goto(`${rails}/token/fixture`)
    await page.waitForURL(`${egghead}/user/profile`, {timeout: 5000})
    const cookie = (await context.cookies(egghead)).find(
      (entry) => entry.name === sessionCookie,
    )
    assert.equal(
      profileBeforeViewer,
      false,
      `${engine.name()}: navigated before current-user response`,
    )
    assert.equal(await page.textContent('body'), 'Signed in')
    assert.equal(currentRequests, 1)
    assert.equal(requestsWithToken, 1)
    assert.deepEqual(
      [
        cookie?.domain,
        cookie?.path,
        cookie?.secure,
        cookie?.sameSite,
        cookie?.partitionKey,
      ],
      ['.egghead.io', '/', true, 'Lax', undefined],
    )
    console.log(
      `${engine.name()} ${browser.version()}: callback waited and profile received the session cookie`,
    )

    if (engine.name() === 'firefox') {
      await page.goto(`${egghead}/refresh-fixture`)
      const inFlight = page.waitForRequest('**/api/users/current?minimal=true')
      const refresh = page.evaluate(() => {
        const send = XMLHttpRequest.prototype.send
        XMLHttpRequest.prototype.send = function (...args) {
          window.fixtureRequest = this
          this.addEventListener('loadend', () => {
            window.fixtureStatus = this.status
          })
          return send.apply(this, args)
        }
        return window.refreshFixture()
      })
      await inFlight
      await page.evaluate(() => window.fixtureRequest.abort())
      assert.equal(await refresh, null)
      assert.equal(await page.evaluate(() => window.fixtureStatus), 0)
      assert.equal(
        (await context.cookies(egghead)).find(
          ({name}) => name === sessionCookie,
        )?.value,
        token,
      )
      assert.deepEqual(await page.evaluate(() => window.refreshFixture()), {
        id: 42,
      })
      console.log('firefox: native XHR abort preserved the session on retry')
    }
  } finally {
    await browser?.close()
    fixture.close()
  }
}

async function main() {
  const scratch = fs.mkdtempSync(
    path.join(process.env.TMPDIR ?? os.homedir() + '/.cache', 'egghead-auth-'),
  )
  const key = path.join(scratch, 'fixture.key')
  const cert = path.join(scratch, 'fixture.crt')
  try {
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-days',
        '1',
        '-subj',
        '/CN=egghead.io',
        '-addext',
        'subjectAltName=DNS:egghead.io,DNS:app.egghead.io',
        '-keyout',
        key,
        '-out',
        cert,
      ],
      {stdio: 'ignore'},
    )
    const credentials = {key: fs.readFileSync(key), cert: fs.readFileSync(cert)}
    const script = await bundle()
    const results = await Promise.allSettled([
      check({engine: firefox, script, credentials}),
      check({
        engine: webkit,
        script,
        credentials,
        executablePath: process.env.WEBKIT_PATH,
      }),
    ])
    for (const result of results)
      if (result.status === 'rejected') {
        console.error(result.reason)
        process.exitCode = 1
      }
  } finally {
    for (const file of [key, cert]) if (fs.existsSync(file)) fs.unlinkSync(file)
    fs.rmdirSync(scratch)
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
