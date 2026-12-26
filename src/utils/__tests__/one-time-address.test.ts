/** @jest-environment jsdom */
import posthog from 'posthog-js'
import mixpanel from 'mixpanel-browser'

jest.mock('posthog-js', () => ({
  __esModule: true,
  default: {init: jest.fn(), capture: jest.fn()},
}))
jest.mock('mixpanel-browser', () => ({
  __esModule: true,
  default: {
    init: jest.fn(),
    track: jest.fn(),
    identify: jest.fn(),
    people: {set: jest.fn()},
  },
}))

type OneTimeAddress = typeof import('@/utils/one-time-address')

function open(address: string): OneTimeAddress {
  jest.resetModules()
  delete window.__oneTimeAddress
  delete window.__signInReturn
  delete window.__mailLinkId
  window.sessionStorage.clear()
  document.head.innerHTML = ''
  window.history.replaceState(null, '', address)
  const page: OneTimeAddress = require('@/utils/one-time-address')
  // As the browser does, before anything else on the page.
  window.eval(page.ONE_TIME_ADDRESS_SCRIPT)
  return page
}

const referrerPolicy = () =>
  document.head.querySelector('meta[name=referrer]')?.getAttribute('content')

describe('a one-time address', () => {
  it.each([
    '/redirect',
    '/redirect?show-as-user=someone%40example.com#access_token=abc',
    '/redirect/#error=x',
    '/courses/one?show-as-user=someone%40example.com#access_token=abc',
    '/courses/one?show-as-user=someone%40example.com',
    '/anything#state=1&access_token=abc',
    '/anything?token=abc',
    '/discord/callback?code=abc',
    '/team-invite/abc',
    '/gifts/claim/abc',
    '/editor_invites/abc',
    '/account-ownership-transfer/abc',
    '/email-change-request/abc',
    '/confirm/membership?session_id=cs_test_abc',
    '/confirm/forever?session_id=cs_test_abc',
    '/confirm?email=someone%40example.com',
    '/workshop/invoice/ch_1',
    '/workshop/cursor/invoice/ch_1',
    '/workshop/claude-code/invoice/ch_1',
    '/invoices/txn_1',
  ])('allows no third-party scripts on %s', (address) => {
    expect(open(address).allowsThirdPartyScripts()).toBe(false)
    expect(referrerPolicy()).toBe('strict-origin')
  })

  it.each([
    '/',
    '/pricing?coupon=abc&stripe=cancelled',
    '/confirm',
    '/confirm/membership',
    '/gifts',
    '/team-invites-explained',
    '/lessons/one#t=30',
    '/q?q=access_token',
    '/lessons/one?barcode=1',
    '/workshop/cursor',
    '/workshop/software-factory',
  ])('leaves %s alone', (address) => {
    expect(open(address).allowsThirdPartyScripts()).toBe(true)
    expect(referrerPolicy()).toBeUndefined()
    expect(window.location.href).toBe(`http://localhost${address}`)
  })

  it('takes the sign-in out of the address and hands it over until it is used', () => {
    const page = open(
      '/redirect?show-as-user=a%40example.com#access_token=abc&expires_in=9',
    )
    expect(window.location.href).toBe('http://localhost/redirect')
    expect(page.signInReturn()).toBe('#access_token=abc&expires_in=9')
    expect(window.__signInReturn).toBeUndefined()
    expect(page.signInReturn()).toBe('#access_token=abc&expires_in=9')
    expect(page.showAsUser()).toBe('a@example.com')
    expect(window.__showAsUser).toBeUndefined()
    expect(page.showAsUser()).toBe('a@example.com')
    page.forgetSignInReturn()
    expect(page.signInReturn()).toBe('')
    expect(page.showAsUser()).toBe('')
  })

  it('takes out only that, and reads a plus as a plus', () => {
    const page = open('/courses/one?a=1&show-as-user=a+b@example.com&c=2#t=30')
    expect(window.location.href).toBe(
      'http://localhost/courses/one?a=1&c=2#t=30',
    )
    expect(page.showAsUser()).toBe('a+b@example.com')
    expect(open('/redirect?show-as-user=+b@example.com').showAsUser()).toBe(
      '+b@example.com',
    )
  })

  it('leaves the rest as it was written', () => {
    const address = '/confirm/forever?session_id=cs_1&name=a%20b'
    open(address)
    expect(window.location.href).toBe(`http://localhost${address}`)
  })

  it('leaves other endings of the address where they are', () => {
    expect(open('/redirect#error=x').signInReturn()).toBe('#error=x')
    expect(open('/lessons/one#t=30').signInReturn()).toBe('#t=30')
  })

  it("takes Discord's code out of the address", () => {
    open('/discord/callback?code=abc')
    expect(window.location.href).toBe('http://localhost/discord/callback')
  })
})

describe('an email link', () => {
  it.each([
    ['/pricing?cio_id=abc', '/pricing'],
    ['/?cio_id=abc#top', '/#top'],
    ['/a?x=a%20b&cio_id=abc&y=1+2&z', '/a?x=a%20b&y=1+2&z'],
    ['/a?cio_id=abc&cio_id=other', '/a'],
  ])('hands over who it was sent to: %s', (address, left) => {
    const page = open(address)
    expect(window.location.href).toBe(`http://localhost${left}`)
    expect(page.allowsThirdPartyScripts()).toBe(true)
    expect(page.mailLinkId()).toBe('abc')
    expect(page.mailLinkId()).toBeUndefined()
  })

  it.each(['/a?my_cio_id=abc', '/a?x=cio_id', '/a?_cio_id=abc', '/a#cio_id=1'])(
    'leaves %s alone',
    (address) => {
      expect(open(address).mailLinkId()).toBeUndefined()
      expect(window.location.href).toBe(`http://localhost${address}`)
    },
  )

  it('to our unsubscribe page gets a new random part each time', () => {
    const search = () => {
      open('/unsubscribed?from=a%20b&link=old&cio_id=abc&x=1')
      return window.location.search
    }
    const first = search()
    expect(first).toMatch(/^\?from=a%20b&x=1&link=[a-z0-9]{4,8}$/)
    expect(search()).not.toBe(first)
    open(`/unsubscribed${first}`)
    expect(window.location.search).toBe(first)
  })

  it('does not keep it once it has been picked up', () => {
    const page = open('/pricing?a=1&cio_id=abc')
    expect(window.sessionStorage).toHaveLength(1)
    expect(page.mailLinkId()).toBe('abc')
    expect(window.sessionStorage).toHaveLength(0)
  })

  it('is no reason to keep anything without an id', () => {
    const page = open('/pricing?cio_id=')
    expect(window.sessionStorage).toHaveLength(0)
    expect(page.mailLinkId()).toBe('')
  })

  it('says that there was one without an id, also after a reload', () => {
    const page = open('/unsubscribed?cio_id=')
    delete window.__mailLinkId
    expect(page.mailLinkId()).toBe('')
    expect(page.mailLinkId()).toBeUndefined()
  })

  it.each([
    ['navigate', '/pricing', undefined],
    ['reload', '/pricing', 'abc'],
    ['back_forward', '/pricing', 'abc'],
    ['navigate', '/unsubscribed', 'abc'],
  ])('is not for a later visit: %s to %s', (type, path, id) => {
    const page = open(`${path}?cio_id=abc`)
    delete window.__mailLinkId
    const entries = performance.getEntriesByType
    performance.getEntriesByType = () => [{type}] as any
    expect(page.mailLinkId()).toBe(id)
    performance.getEntriesByType = entries
    expect(window.sessionStorage).toHaveLength(0)
  })

  it('is not kept with an address that has something else to hide', () => {
    open('/pricing?show-as-user=a%40example.com&cio_id=abc')
    expect(window.sessionStorage).toHaveLength(0)
    expect(window.__mailLinkId).toBe('abc')
  })

  it('keeps what the router saved with the address', () => {
    jest.resetModules()
    window.history.replaceState({key: 'one'}, '', '/a?cio_id=abc')
    window.eval(require('@/utils/one-time-address').ONE_TIME_ADDRESS_SCRIPT)
    expect(window.history.state).toEqual({key: 'one'})
  })

  it('can be one-time as well', () => {
    const page = open('/confirm?email=a%40example.com&cio_id=abc')
    expect(page.allowsThirdPartyScripts()).toBe(false)
    expect(page.mailLinkId()).toBe('abc')
    expect(window.location.href).toBe(
      'http://localhost/confirm?email=a%40example.com',
    )
  })

  it('stays out of the log', () => {
    const {addressForLog, errorForLog} = open('/')
    expect(addressForLog('/a?x=1&cio_id=abc')).toBe('/a?x=1&cio_id=[hidden]')
    expect(addressForLog('/a?_cio_id=abc&x=1')).toBe('/a?_cio_id=[hidden]&x=1')
    expect(addressForLog('/q?next=%2Fa%3Fcio_id%3Dabc')).not.toContain('abc')
    expect(addressForLog('/api/cio/identify/abc')).toBe(
      '/api/cio/identify/[hidden]',
    )
    expect(errorForLog('{"cio_id": "abc"}')).toBe('{"cio_id": "[hidden]"}')
  })
})

describe('trackers', () => {
  const member = {id: 42, contact_id: 'c', email: 'a@example.com'} as any

  beforeEach(() => {
    jest.clearAllMocks()
    jest.spyOn(console, 'debug').mockImplementation(() => {})
    ;(window as any)._cio = {identify: jest.fn(), track: jest.fn()}
  })

  async function useThem() {
    const {default: client} = require('@/lib/posthog-client')
    const {track} = require('@/utils/analytics/track')
    const {identify} = require('@/utils/analytics/identify')
    client.init()
    await track('something happened')
    await identify(member)
    // Loaded again by `open`, so not the ones imported above.
    return {
      posthog: require('posthog-js').default as jest.Mocked<typeof posthog>,
      mixpanel: require('mixpanel-browser').default as jest.Mocked<
        typeof mixpanel
      >,
    }
  }

  it('neither start nor report on a one-time address', async () => {
    open('/redirect#access_token=abc')
    const used = await useThem()
    expect(used.posthog.init).not.toHaveBeenCalled()
    expect(used.posthog.capture).not.toHaveBeenCalled()
    expect(used.mixpanel.init).not.toHaveBeenCalled()
    expect(used.mixpanel.track).not.toHaveBeenCalled()
    expect(used.mixpanel.identify).not.toHaveBeenCalled()
    expect((window as any)._cio.identify).not.toHaveBeenCalled()
  })

  it('start and report everywhere else', async () => {
    open('/pricing')
    const used = await useThem()
    expect(used.posthog.init).toHaveBeenCalledTimes(1)
    expect(used.posthog.capture).toHaveBeenCalledTimes(1)
    expect(used.mixpanel.init).toHaveBeenCalledTimes(1)
    expect(used.mixpanel.track).toHaveBeenCalledTimes(1)
    expect(used.mixpanel.identify).toHaveBeenCalledWith('c')
    expect((window as any)._cio.identify).toHaveBeenCalled()
  })

  it("don't get an address someone typed", async () => {
    open('/q')
    ;(window as any).gtag = jest.fn()
    const {track} = require('@/utils/analytics/track')
    const {identify} = require('@/utils/analytics/identify')
    await identify(member)
    localStorage.setItem('eh_user_2020_11_22', JSON.stringify(member))
    const typed = {
      queryString: 'react@18.2.0 @tanstack/query logo@2x.png icon@1.5x.png',
      comment: "I'm a.b+c@example.com, (d@example.co.uk) help",
      url: 'https://egghead.io/q?q=a%40example.com&page=2',
      list: ['e@example.com', 7],
      short: 'joe@10x.com joe%4010x.com joe@2x.png.com',
      percent: 50,
      feature: undefined,
    }
    const sent = {
      queryString: 'react@18.2.0 @tanstack/query logo@2x.png icon@1.5x.png',
      comment: "I'm [email], ([email]) help",
      url: 'https://egghead.io/q?q=[email]&page=2',
      list: ['[email]', 7],
      short: '[email] [email] [email]',
      percent: 50,
      feature: undefined,
    }
    await track('sent feedback', typed)

    for (const tracker of [
      require('posthog-js').default.capture,
      require('mixpanel-browser').default.track,
      (window as any)._cio.track,
    ]) {
      expect(tracker).toHaveBeenCalledWith('sent feedback', sent)
    }
    expect((window as any).gtag).toHaveBeenCalledWith(
      'event',
      'sent feedback',
      sent,
    )
    expect(typed.list).toEqual(['e@example.com', 7])
    delete (window as any).gtag
    localStorage.clear()
  })

  it('still call back when an event cannot be sent', async () => {
    jest.useFakeTimers()
    open('/pricing')
    const {track} = require('@/utils/analytics/track')
    const params: any = {}
    params.self = params
    const callback = jest.fn()
    expect(await track('went wrong', params, callback)).toBe(false)
    jest.runAllTimers()
    jest.useRealTimers()
    expect(callback).toHaveBeenCalledTimes(1)
  })

  it.each([
    'https://egghead.io/redirect#access_token=abc',
    'https://egghead.io/courses/one?show-as-user=a%40example.com',
    'https://egghead.io/confirm?email=a%40example.com',
    'https://egghead.io/pricing?cio_id=abc',
    'https://egghead.io/pricing?_cio_id=abc&cio_id=abc',
    'https://egghead.io/login?next=%2Fpricing%3Fcio_id%3Dabc',
  ])('forget a saved %s, and nothing else', (address) => {
    open('/pricing')
    const {forgetSignInAddress} = require('@/lib/posthog-client')
    const saved: Record<string, any> = {
      $initial_person_info: {u: address},
      $client_session_props: {
        props: {u: 'https://egghead.io/pricing?_cio_id=abc&utm_source=x'},
      },
    }
    const unregister = jest.fn()
    forgetSignInAddress({get_property: (key: string) => saved[key], unregister})
    expect(unregister.mock.calls).toEqual([['$initial_person_info']])
  })
})
