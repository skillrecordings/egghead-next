// The real client, unlike configured-graphql-client.test.ts, which replaces it.
const mockFetch = jest.fn()
jest.mock('cross-fetch', () => ({
  ...jest.requireActual('cross-fetch'),
  __esModule: true,
  default: (...args: unknown[]) => mockFetch(...args),
}))
jest.mock('../get-access-token-from-cookie', () => ({
  __esModule: true,
  default: () => false,
}))

const siteClientId = process.env.NEXT_PUBLIC_CLIENT_ID

const load = (clientId?: string) => {
  jest.resetModules()
  if (clientId === undefined) delete process.env.NEXT_PUBLIC_CLIENT_ID
  else process.env.NEXT_PUBLIC_CLIENT_ID = clientId
  return require('../configured-graphql-client')
    .getGraphQLClient as typeof import('../configured-graphql-client').getGraphQLClient
}

const sent = () =>
  mockFetch.mock.calls.map(([, {headers}]) => ({
    authorization: headers.Authorization,
    site: headers['X-SITE-CLIENT'],
  }))

beforeEach(() => {
  mockFetch.mockReset()
  mockFetch.mockImplementation(async () => ({
    ok: true,
    status: 200,
    headers: {get: () => 'application/json'},
    json: async () => ({data: {}}),
  }))
})

afterAll(() => {
  if (siteClientId === undefined) delete process.env.NEXT_PUBLIC_CLIENT_ID
  else process.env.NEXT_PUBLIC_CLIENT_ID = siteClientId
})

test.each(['site-client', undefined])(
  "one request's token never goes out with another's (site client: %p)",
  async (site) => {
    const getGraphQLClient = load(site)

    await getGraphQLClient('first-token').request('{ one }')
    await getGraphQLClient().request('{ two }')

    // Both made before either asks, as when two requests overlap.
    const third = getGraphQLClient('third-token')
    const fourth = getGraphQLClient('fourth-token')
    await third.request('{ three }')
    await fourth.request('{ four }')

    expect(sent()).toEqual([
      {authorization: 'Bearer first-token', site},
      {authorization: undefined, site},
      {authorization: 'Bearer third-token', site},
      {authorization: 'Bearer fourth-token', site},
    ])
  },
)
