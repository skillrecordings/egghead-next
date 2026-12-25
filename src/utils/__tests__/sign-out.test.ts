/**
 * @jest-environment jsdom
 */
export {}

const RAILS = 'https://rails.example'
const authDomain = process.env.NEXT_PUBLIC_AUTH_DOMAIN
const realFetch = global.fetch

function load(domain = RAILS) {
  jest.resetModules()
  process.env.NEXT_PUBLIC_AUTH_DOMAIN = domain
  jest.doMock('@/utils/analytics', () => ({
    __esModule: true,
    default: {identify: jest.fn()},
  }))
  // Rails' answer to "view as", the only request these tests make through axios.
  const axios = require('axios')
  ;(axios.default ?? axios).defaults.adapter = async (config: any) => ({
    config,
    status: 200,
    headers: {},
    data: {
      access_token: {token: 'borrowed', expires_in: 1800},
      user: {id: 2, email: 'member@example.com'},
    },
  })
  const auth = require('../auth')
  const cookies = require('js-cookie').default ?? require('js-cookie')
  return {Auth: auth.default, KEY: auth.ACCESS_TOKEN_KEY as string, cookies}
}

function signIn({KEY, cookies}: ReturnType<typeof load>, token: string) {
  cookies.set(KEY, token)
  localStorage.setItem(KEY, token)
}

function signedIn({KEY, cookies}: ReturnType<typeof load>) {
  return Boolean(cookies.get(KEY) || localStorage.getItem(KEY))
}

let sent: jest.Mock
const sentBodies = () =>
  sent.mock.calls.map(([, {body}]: any[]) => body.toString())

beforeEach(() => {
  localStorage.clear()
  delete process.env.NEXT_PUBLIC_AUTH_COOKIE_DOMAIN
  sent = jest.fn().mockResolvedValue({ok: true, status: 204})
  global.fetch = sent as any
})

afterEach(() => {
  jest.useRealTimers()
  global.fetch = realFetch
  if (authDomain === undefined) delete process.env.NEXT_PUBLIC_AUTH_DOMAIN
  else process.env.NEXT_PUBLIC_AUTH_DOMAIN = authDomain
})

describe('signing out', () => {
  test('sends the token once, to Rails only, as a plain form that outlives the page', async () => {
    const site = load()
    signIn(site, 'the-token')
    await new site.Auth().signOut()

    expect(sent).toHaveBeenCalledTimes(1)
    const [url, options] = sent.mock.calls[0]
    expect(url).toBe(`${RAILS}/api/v1/sign_out`)
    expect(url).not.toContain('the-token')
    expect(options).toMatchObject({
      method: 'POST',
      keepalive: true,
      credentials: 'omit',
      redirect: 'error',
    })
    expect(options.body).toBeInstanceOf(URLSearchParams)
    expect(options.body.toString()).toBe('token=the-token')
    // Any of our own headers would make the browser ask first.
    expect(options.headers).toBeUndefined()
    expect(signedIn(site)).toBe(false)
  })

  test.each([
    ['refused', () => Promise.resolve({ok: false, status: 404})],
    ['cut off', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['never answered', () => new Promise(() => {})],
    [
      'not possible',
      () => {
        throw new Error('no fetch here')
      },
    ],
  ])('works the same when the call is %s', async (_how, answer) => {
    sent.mockImplementation(answer as any)
    const site = load()
    signIn(site, 'the-token')
    await new site.Auth().signOut()

    expect(sent).toHaveBeenCalledTimes(1)
    expect(signedIn(site)).toBe(false)
  })

  test('works the same in a browser without fetch', async () => {
    const site = load()
    signIn(site, 'the-token')
    global.fetch = undefined as any
    await new site.Auth().signOut()

    expect(signedIn(site)).toBe(false)
  })

  test('sends the saved token when the cookie has gone', async () => {
    const site = load()
    localStorage.setItem(site.KEY, 'only-saved')
    await new site.Auth().signOut()

    expect(sentBodies()).toEqual(['token=only-saved'])
    expect(signedIn(site)).toBe(false)
  })

  test('gives up on a slow call after five seconds', async () => {
    jest.useFakeTimers()
    sent.mockImplementation(() => new Promise(() => {}))
    const site = load()
    signIn(site, 'the-token')
    await new site.Auth().signOut()

    const {signal} = sent.mock.calls[0][1]
    jest.advanceTimersByTime(4999)
    expect(signal.aborted).toBe(false)
    jest.advanceTimersByTime(1)
    expect(signal.aborted).toBe(true)
  })

  test('sends nothing without a token, or without a Rails address', async () => {
    await new (load().Auth)().signOut()

    const site = load('')
    signIn(site, 'the-token')
    await new site.Auth().signOut()

    expect(sent).not.toHaveBeenCalled()
    expect(signedIn(site)).toBe(false)
  })

  // Viewing as a member swaps the token in this browser for a borrowed one that lasts 30 minutes.
  test('ends the borrowed session when staff sign out while viewing as somebody', async () => {
    const site = load()
    signIn(site, 'their-own')
    const auth = new site.Auth()
    await auth.becomeUser('member@example.com', 'their-own')
    expect(site.cookies.get(site.KEY)).toBe('borrowed')
    await auth.signOut()

    expect(sentBodies()).toEqual(['token=borrowed'])
    expect(signedIn(site)).toBe(false)
  })

  test("only forgets them here when they didn't choose to sign out", async () => {
    const site = load()
    signIn(site, 'the-token')
    await new site.Auth().logout()

    expect(sent).not.toHaveBeenCalled()
    expect(signedIn(site)).toBe(false)
  })
})
