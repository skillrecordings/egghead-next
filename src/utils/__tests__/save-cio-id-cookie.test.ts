/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://www.egghead.io/"}
 */
import saveCioIdCookie from '../cio/save-cio-id-cookie'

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
  document.cookie = 'other=1; path=/; secure'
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
