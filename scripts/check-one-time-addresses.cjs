// Browser test: pages opened from a one-time address load no third-party
// scripts, and nothing on them or on the next page tells another site the address.
// Pages opened from an email link do load them, and don't tell who it was sent to.
//
// Start the site, with any made-up value for each of these:
//   NEXT_PUBLIC_POSTHOG_KEY NEXT_PUBLIC_CUSTOMER_IO_SITE_ID NEXT_PUBLIC_STRIPE_PUBLIC_KEY
// Then, with Playwright installed in a scratch directory:
//   NODE_PATH=/path/to/scratch/node_modules node scripts/check-one-time-addresses.cjs http://localhost:3000
//
// Nothing leaves this machine: the browser's requests to other hosts are
// answered here, and the trackers' scripts are replaced by ones that report
// the address and the referrer they see.
const {gunzipSync} = require('node:zlib')
const {chromium} = require('playwright')

const site = new URL(process.argv[2] || 'http://localhost:3000').origin
const secret = 'madeuponetimevalue'
const viewedAs = 'viewed-as@example.com'
// Rails is ours, and signing in tells it the token.
const ours = [new URL(site).hostname, 'app.egghead.io', 'app.egghead.af']

// Pro, so that every tracker starts.
const member = {
  id: 42,
  contact_id: 'made-up-contact',
  email: 'member@example.com',
  name: 'Member',
  is_pro: true,
  opted_out: false,
}

const reporter = (host) => `(() => {
  let last
  const tell = () => {
    const seen = location.href + ' ' + document.referrer + ' ' + JSON.stringify(history.state)
    if (seen !== last) navigator.sendBeacon('https://${host}/seen', (last = seen))
  }
  tell()
  setInterval(tell, 20)
})()`

function readable(request) {
  const body = request.postDataBuffer()
  let text = request.url() + ' ' + JSON.stringify(request.headers())
  if (body) {
    try {
      text += gunzipSync(body).toString()
    } catch {
      text += body.toString()
    }
  }
  for (let i = 0; i < 3; i++) {
    try {
      text += ' ' + decodeURIComponent(text.replace(/\+/g, ' '))
    } catch {
      break
    }
  }
  for (const [encoded] of text.matchAll(/[A-Za-z0-9+/]{40,}={0,2}/g)) {
    text += ' ' + Buffer.from(encoded, 'base64').toString()
  }
  return text
}

// Names of what the browser still holds with one of the values in it, apart from
// the sign-in we keep on purpose. Tries again if the page is moving on.
async function savedWith(page, values, tries = 5) {
  try {
    return await page.evaluate(
      (values) =>
        [
          ...Object.entries(localStorage),
          ...Object.entries(sessionStorage),
          ...document.cookie.split('; ').map((cookie) => cookie.split('=')),
        ]
          .filter(([key]) => !key.startsWith('eh_'))
          .filter(([, text]) =>
            values.some((value) =>
              decodeURIComponent(`${text}`).includes(value),
            ),
          )
          .map(([key]) => key),
      values,
    )
  } catch (error) {
    if (!tries) throw error
    await page.waitForTimeout(1000)
    return savedWith(page, values, tries - 1)
  }
}

async function visit(browser, address, {then = '/privacy', saved, back} = {}) {
  const context = await browser.newContext({serviceWorkers: 'block'})
  await context.addCookies([
    {
      name: 'last-resource',
      value: encodeURIComponent(JSON.stringify({path: '/privacy'})),
      url: site,
    },
  ])
  if (saved) {
    await context.addInitScript((entries) => {
      if (sessionStorage.getItem('fixture')) return
      sessionStorage.setItem('fixture', 'saved')
      for (const [key, value] of entries) localStorage.setItem(key, value)
    }, saved)
  }
  const page = await context.newPage()
  const requests = []
  await context.route('**/*', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin === site) {
      // Where the click goes. It needs the search service, so stay here.
      if (url.pathname === '/') return route.fulfill({status: 204})
      if (url.pathname === '/api/users/current')
        return route.fulfill({json: member})
      if (
        url.pathname === '/api/cio-subscriber' ||
        url.pathname === '/api/discord'
      )
        return route.fulfill({status: 404, json: {}})
      return route.continue()
    }
    const sent = readable(request)
    if (!ours.includes(url.hostname))
      requests.push({
        host: url.hostname,
        script: request.resourceType() === 'script',
        leaked: [secret, viewedAs].some((value) => sent.includes(value)),
        firstPage: !movedOn,
      })
    if (request.resourceType() === 'script')
      return route.fulfill({
        contentType: 'application/javascript',
        headers: {'access-control-allow-origin': '*'},
        body: reporter(url.hostname),
      })
    return route.fulfill({
      status: 200,
      headers: {'access-control-allow-origin': '*'},
      json: {},
    })
  })
  let movedOn = false
  let backAt
  // Signing in moves on by itself.
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame() && address.startsWith('/redirect')) {
      movedOn = new URL(frame.url()).pathname !== '/redirect'
    }
  })
  await page.goto(site + address, {waitUntil: 'load'})
  await page.waitForTimeout(2500)
  if (back) {
    // On inside the app, then a reload, which starts the trackers, then back.
    await page.evaluate((next) => window.next.router.push(next), then)
    await page.waitForURL(site + then)
    movedOn = true
    await page.reload({waitUntil: 'load'})
    await page.waitForTimeout(1500)
    await page.goBack({waitUntil: 'load'}).catch(() => {})
    await page.waitForTimeout(1500)
    backAt = new URL(page.url()).pathname
  } else if (then && !movedOn) {
    movedOn = true
    await page
      .evaluate((next) => window.location.assign(next), then)
      .catch(() => {})
    await page.waitForLoadState('load')
  }
  // A click the site itself reports to its trackers.
  await page.waitForTimeout(1500)
  await page
    .locator('header a, nav a')
    .first()
    .click({timeout: 3000, noWaitAfter: true})
    .catch(() => {})
  await page.waitForTimeout(2500)
  const kept = await savedWith(page, [secret, viewedAs])
  const landed = page.url()
  await context.close()
  return {requests, kept, landed, backAt}
}

const signIn = `#access_token=${secret}&token_type=Bearer&expires_in=5184000`
const oneTime = [
  `/redirect${signIn}`,
  `/privacy${signIn}`,
  `/redirect?show-as-user=${viewedAs}${signIn}`,
  `/privacy?show-as-user=${viewedAs}${signIn}`,
  `/privacy?show-as-user=${viewedAs}`,
  `/blocked${signIn}`,
  `/redirect#error=x&state=${secret}`,
  `/discord/callback?code=${secret}`,
  `/team-invite/${secret}`,
  `/gifts/claim/${secret}`,
  `/editor_invites/${secret}`,
  `/account-ownership-transfer/${secret}`,
  `/email-change-request/${secret}`,
  `/confirm/membership?session_id=cs_test_${secret}`,
  `/confirm/forever?session_id=cs_test_${secret}`,
  `/confirm?email=${viewedAs}`,
  `/workshop/invoice/ch_${secret}`,
  `/workshop/cursor/invoice/ch_${secret}`,
  `/workshop/claude-code/invoice/ch_${secret}`,
  `/invoices/txn_${secret}`,
]

async function main() {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
  })
  let failed = 0
  const check = (name, problems) => {
    const wrong = problems.filter(Boolean)
    if (wrong.length) failed++
    console.log(`${wrong.length ? 'FAIL' : 'ok  '} ${name}`)
    for (const problem of wrong) console.log(`       ${problem}`)
  }
  const names = (list) => [...new Set(list.map(({host}) => host))].join(', ')
  try {
    // Without this, a site with no trackers at all would pass.
    const ordinary = await visit(browser, '/privacy', {then: null})
    const scripts = names(ordinary.requests.filter(({script}) => script))
    check(
      `an ordinary page still loads its scripts (${scripts})`,
      ['www.googletagmanager.com', 'assets.customer.io', 'js.stripe.com'].map(
        (host) => !scripts.includes(host) && `no ${host}`,
      ),
    )

    for (const address of oneTime) {
      const {requests, kept, landed} = await visit(browser, address)
      const leaked = requests.filter((request) => request.leaked)
      const loaded = requests.filter(
        ({script, firstPage}) => script && firstPage,
      )
      check(
        `${address.replace(secret, '...').slice(0, 60)} -> ${
          new URL(landed).pathname
        }`,
        [
          leaked.length && `the value went to ${names(leaked)}`,
          loaded.length && `scripts from ${names(loaded)}`,
          kept.length && `kept in ${kept.join(', ')}`,
          !requests.some(({firstPage}) => !firstPage) &&
            'the next page loaded nothing, so this proves nothing',
        ],
      )
    }

    // One page of each router.
    for (const path of ['/privacy', '/blocked']) {
      const {requests, kept, landed} = await visit(
        browser,
        `${path}?a=1&cio_id=${secret}&b=2#c`,
        {then: null},
      )
      const leaked = requests.filter((request) => request.leaked)
      check(`an email link to ${path}`, [
        leaked.length && `the id went to ${names(leaked)}`,
        kept.join() !== 'cio_id' && `kept in ${kept.join(', ') || 'nothing'}`,
        !landed.endsWith(`${path}?a=1&b=2#c`) && `the address is ${landed}`,
        path === '/privacy' &&
          !requests.some(({host}) => /google/.test(host)) &&
          'no trackers, so this proves nothing',
      ])
    }

    for (const address of [
      `/gifts/claim/${secret}`,
      `/confirm/forever?session_id=cs_test_${secret}`,
      `/confirm?email=${viewedAs}`,
      `/privacy?show-as-user=${viewedAs}${signIn}`,
    ]) {
      const {requests, kept, backAt} = await visit(browser, address, {
        then: '/login',
        back: true,
      })
      const leaked = requests.filter((request) => request.leaked)
      check(`back to ${address.replace(secret, '...').slice(0, 60)}`, [
        leaked.length && `the value went to ${names(leaked)}`,
        kept.length && `kept in ${kept.join(', ')}`,
        backAt !== address.split(/[?#]/)[0] && `ended up on ${backAt}`,
        !requests.some(
          ({host, firstPage}) => !firstPage && /google/.test(host),
        ) && 'no trackers after the reload, so this proves nothing',
      ])
    }

    // Only the ending of the address changes, so the browser loads nothing itself.
    for (const from of ['/privacy', '/']) {
      const page = await browser.newPage()
      await page.addInitScript(() => {
        window.moves = 0
        addEventListener('popstate', () => window.moves++, true)
      })
      await page.route('**/*', (route) =>
        new URL(route.request().url()).origin === site
          ? route.continue()
          : route.abort(),
      )
      await page.goto(site + from, {waitUntil: 'load'})
      await page.evaluate((ending) => {
        setTimeout(() => (window.location.hash = ending))
      }, signIn)
      await page.waitForTimeout(2500)
      const {opened, moves} = await page.evaluate(() => ({
        opened: window.__oneTimeAddress,
        moves: window.moves,
      }))
      check(`a sign-in added to ${from}`, [
        !opened && 'the page never loaded anew',
        moves && `${moves} moves since it loaded`,
      ])
      await page.close()
    }

    // A saved first address.
    const key = `ph_${
      process.env.NEXT_PUBLIC_POSTHOG_KEY || 'phc_test'
    }_posthog`
    const info = {r: '$direct', u: `https://egghead.io/redirect${signIn}`}
    const session = [
      Date.now(),
      '01890000-0000-7000-8000-000000000000',
      Date.now(),
    ]
    const old = await visit(browser, '/privacy', {
      then: null,
      saved: [
        [
          key,
          JSON.stringify({
            distinct_id: 'someone',
            $sesid: session,
            $initial_person_info: info,
            $client_session_props: {sessionId: session[1], props: info},
          }),
        ],
      ],
    })
    const leaked = old.requests.filter((request) => request.leaked)
    check('an address saved by an earlier visit', [
      leaked.length && `the value went to ${names(leaked)}`,
      old.kept.length && `kept in ${old.kept.join(', ')}`,
      !old.requests.some(({host}) => /posthog/.test(host)) &&
        'PostHog sent nothing, so this proves nothing',
    ])
  } finally {
    await browser.close()
  }
  if (failed) process.exitCode = 1
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
