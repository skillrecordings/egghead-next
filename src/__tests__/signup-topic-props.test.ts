/**
 * The signup topic page used to look up whatever `cio_id` the visitor sent and
 * put the whole Customer.io profile in its props and a cookie. It no longer
 * looks anyone up.
 */
import {getServerSideProps} from '@/pages/signup/[topic]'
import {CIO_IDENTIFIER_KEY} from '@/config'

jest.mock('@/components/pages/landing/header', () => () => null)
jest.mock('@/components/pages/landing/article/index.mdx', () => () => null)
jest.mock('@/components/pages/landing/membership-benefits', () => () => null)
jest.mock('@/components/pages/landing/footer', () => () => null)

const EMAIL = 'victim@example.com'
const CONTACT_ID = 'co_89fb0505ddca01cede0a'
const profile = {id: CONTACT_ID, attributes: {pro: 'true', email: EMAIL}}

const realFetch = global.fetch
const fetchMock = jest.fn()

const run = async (
  query: Record<string, string | string[]>,
  cookies: Record<string, string>,
) => {
  const headers: Record<string, unknown> = {}
  const result = await getServerSideProps({
    params: {topic: 'react'},
    query: {topic: 'react', ...query},
    req: {headers: {}, cookies, url: '/signup/react'},
    res: {
      setHeader: (name: string, value: unknown) => {
        headers[name.toLowerCase()] = value
      },
      getHeader: (name: string) => headers[name.toLowerCase()],
      on: () => undefined,
      statusCode: 200,
    },
    resolvedUrl: '/signup/react',
  } as any)
  return {result, headers}
}

beforeEach(() => {
  fetchMock.mockReset()
  fetchMock.mockImplementation(async () => ({
    json: async () => ({customer: profile}),
  }))
  global.fetch = fetchMock as any
  jest.spyOn(console, 'log').mockImplementation(() => undefined)
})

afterEach(() => {
  global.fetch = realFetch
  jest.restoreAllMocks()
})

const ids: [string, string | string[]][] = [
  ['a foreign but valid id', CONTACT_ID],
  ['an email', EMAIL],
  ['an email lookup', `${EMAIL}/attributes?id_type=email&x=`],
  ['a repeated id', [CONTACT_ID, CONTACT_ID]],
]

const expectNoProfile = ({
  result,
  headers,
}: Awaited<ReturnType<typeof run>>) => {
  expect(fetchMock).not.toHaveBeenCalled()
  expect(result).toEqual({props: {topic: 'react'}})
  expect(headers['set-cookie']).toBeUndefined()
}

test.each(ids)('%s in the query gets no lookup', async (_name, id) => {
  expectNoProfile(await run({[CIO_IDENTIFIER_KEY]: id}, {}))
})

test.each(ids.filter(([, id]) => typeof id === 'string'))(
  '%s in the cookie gets no lookup',
  async (_name, id) => {
    expectNoProfile(await run({}, {[CIO_IDENTIFIER_KEY]: id as string}))
  },
)

test('an old customer cookie stays out of the props', async () => {
  expectNoProfile(await run({}, {customer: JSON.stringify(profile)}))
})
