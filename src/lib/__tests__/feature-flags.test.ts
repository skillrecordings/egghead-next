/** @jest-environment node */
const mockRead = jest.fn()
jest.mock('@vercel/edge-config', () => ({
  createClient: () => ({get: mockRead}),
}))
jest.mock('@vercel/kv', () => ({kv: {get: jest.fn(), set: jest.fn()}}))

process.env.FEATURE_FLAGS_EDGE_CONFIG = 'https://edge-config.example.com'

const load = () => {
  jest.resetModules()
  const {kv} = require('@vercel/kv')
  kv.get.mockResolvedValue(null)
  const {getFeatureFlag, getSaleBannerFeatureFlag} = require('../feature-flags')
  return {
    kv,
    workshop: () => getFeatureFlag('sale', 'workshop'),
    banner: () => getSaleBannerFeatureFlag('sale', 'saleBanner'),
  }
}

let now = Date.now()
beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => {})
  jest.spyOn(console, 'warn').mockImplementation(() => {})
  jest.spyOn(Date, 'now').mockImplementation(() => now)
  mockRead.mockReset()
})
afterEach(() => jest.restoreAllMocks())

test("asks for a flag that isn't set once a minute, and doesn't store it", async () => {
  const {kv, workshop} = load()
  mockRead.mockResolvedValue(undefined)

  expect(await workshop()).toBeUndefined()
  expect(await workshop()).toBeUndefined()
  expect(mockRead).toHaveBeenCalledTimes(1)
  // KV refuses undefined.
  expect(kv.set).not.toHaveBeenCalled()

  now += 60 * 1000
  mockRead.mockResolvedValue({title: 'new'})
  expect(await workshop()).toEqual({title: 'new'})
  expect(kv.set).toHaveBeenCalledTimes(1)
})

test('stores a flag that is off', async () => {
  const {kv, banner} = load()
  mockRead.mockResolvedValue(false)

  expect(await banner()).toBe(false)
  expect(await banner()).toBe(false)
  expect(mockRead).toHaveBeenCalledTimes(1)
  expect(kv.set).toHaveBeenCalledWith('feature-flags:sale_saleBanner', false, {
    ex: 60,
  })
})

export {}
