/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://www.egghead.io/"}
 */
import saveCioIdCookie, {
  forgetEndedSessionCioId,
  saveCioIdFromLink,
} from '../cio/save-cio-id-cookie'

// The browser's real cookies, so a copy with a domain is one of its own. On a
// name with a subdomain, because jsdom only keeps both there. Browsers always do.
const ids = () =>
  document.cookie
    .split('; ')
    .filter((pair) => pair.startsWith('cio_id='))
    .map((pair) => pair.slice('cio_id='.length))

const DOMAIN = process.env.NEXT_PUBLIC_AUTH_COOKIE_DOMAIN

beforeEach(() => {
  process.env.NEXT_PUBLIC_AUTH_COOKIE_DOMAIN = '.egghead.io'
  document.cookie = 'cio_id=co_before; path=/; domain=.egghead.io; secure'
  document.cookie = 'cio_id=co_before; path=/; secure'
  document.cookie = '_cioid=co_before; path=/; domain=.egghead.io'
  document.cookie = 'other=1; path=/; secure'
  window._cio = {push: jest.fn()}
  expect(ids()).toEqual(['co_before', 'co_before'])
})

afterAll(() => {
  process.env.NEXT_PUBLIC_AUTH_COOKIE_DOMAIN = DOMAIN
})

test('leaves only the id of the person signed in', () => {
  saveCioIdCookie('co_now')

  expect(ids()).toEqual(['co_now'])
})

test.each([undefined, null, ''])('leaves none for %p', (id) => {
  saveCioIdCookie(id)

  expect(ids()).toEqual([])
  expect(document.cookie).toContain('other=1')
})

test("Customer.io's own script forgets them too", () => {
  saveCioIdCookie(null)

  expect(window._cio.push).toHaveBeenCalledWith(['reset'])
  expect(document.cookie).not.toContain('_cioid')
})

test("and isn't reset for someone with an id", () => {
  saveCioIdCookie('co_now')

  expect(window._cio.push).not.toHaveBeenCalled()
})

test.each([
  ['blocked', undefined],
  [
    'broken',
    {
      push: () => {
        throw new Error('no')
      },
    },
  ],
])('works with the script %s', (_name, script) => {
  window._cio = script

  saveCioIdCookie(null)

  expect(ids()).toEqual([])
  expect(document.cookie).not.toContain('_cioid')
})

describe('when a login ends by itself', () => {
  test('its id goes', () => {
    saveCioIdCookie('co_member')
    forgetEndedSessionCioId()

    expect(ids()).toEqual([])
  })

  test('the id from the email link just opened stays', () => {
    saveCioIdFromLink('co_link')
    forgetEndedSessionCioId()

    expect(ids()).toEqual(['co_link'])
    expect(document.cookie).not.toContain('_cioid')
  })

  test('unless someone has signed in since', () => {
    saveCioIdFromLink('co_link')
    saveCioIdCookie('co_member')
    forgetEndedSessionCioId()

    expect(ids()).toEqual([])
  })
})
