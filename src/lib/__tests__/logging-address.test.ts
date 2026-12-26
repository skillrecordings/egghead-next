import {
  withAppApiLogging,
  withPagesApiLogging,
  withSSRLogging,
  withStaticPropsLogging,
} from '../logging'
import {addressForLog, errorForLog} from '@/utils/one-time-address'

describe('addressForLog', () => {
  test.each([
    ['/gifts/claim/SECRET', '/gifts/claim/[hidden]'],
    ['/gifts/claim/SECRET?guid=SECRET', '/gifts/claim/[hidden]?guid=[hidden]'],
    ['//Gifts/Claim//SECRET/', '//Gifts/Claim//[hidden]'],
    ['/team-invite/SECRET#top', '/team-invite/[hidden]#top'],
    ['/editor_invites/SECRET', '/editor_invites/[hidden]'],
    [
      '/account-ownership-transfer/SECRET',
      '/account-ownership-transfer/[hidden]',
    ],
    ['/email-change-request/SECRET', '/email-change-request/[hidden]'],
    ['/workshop/invoice/SECRET', '/workshop/invoice/[hidden]'],
    ['/workshop/cursor/invoice/SECRET', '/workshop/cursor/invoice/[hidden]'],
    [
      '/workshop/claude-code/invoice/SECRET',
      '/workshop/claude-code/invoice/[hidden]',
    ],
    ['/invoices/SECRET', '/invoices/[hidden]'],
    [
      '/api/stripe/transaction?transaction_id=SECRET',
      '/api/stripe/transaction?transaction_id=[hidden]',
    ],
    [
      '/discord/callback?code=SECRET&state=1',
      '/discord/callback?code=[hidden]&state=1',
    ],
    [
      '/api/stripe/checkout/session?session_id=SECRET',
      '/api/stripe/checkout/session?session_id=[hidden]',
    ],
    [
      '/confirm?plan=pro&email=SECRET%40a.com',
      '/confirm?plan=pro&email=[hidden]',
    ],
    [
      '/x?TOKEN=SECRET&page=2#access_token=SECRET',
      '/x?TOKEN=[hidden]&page=2#access_token=[hidden]',
    ],
    [
      '/blocked?prevPath=%2Fgifts%2Fclaim%2FSECRET',
      '/blocked?prevPath=[hidden]',
    ],
    [
      '/login?next=%2Fa%3Ftoken%3DSECRET',
      '/login?next=%2Fa%3Ftoken%3D[hidden]',
    ],
    [
      '/api/cio/identify/some.one%2B1%40example.com',
      '/api/cio/identify/[hidden]',
    ],
    ['/q?q=joe@10x.com', '/q?q=[email]'],
    ['/q?q=joe%4010x.com', '/q?q=[email]'],
    ['/q?q=joe@2x.png.com', '/q?q=[email]'],
    ['/q?q=someone@example.com&page=2', '/q?q=[email]&page=2'],
  ])('%s', (address, logged) => {
    expect(addressForLog(address)).toBe(logged)
  })

  test.each([
    '/',
    '/q?q=session+tokens&page=2',
    '/q/react-resources-by-kent-c-dodds?sortBy=popular',
    '/lessons/react-use-an-access-token?from=email',
    '/courses/get-started-with-redirects~abc12',
    '/lessons/one?utm_source=kit&token_type=x&discount_code=y',
    '/gifts/claim',
    '/team-invites-explained',
    '/redirect',
    '/invoices',
    '/workshop/cursor',
    '/api/users/current?minimal=true',
    '/api/topic?slug=react',
    '/images/logo@2x.png',
    '/images/icon@1.5x.png?v=2',
  ])('leaves %s as it is', (address) => {
    expect(addressForLog(address)).toBe(address)
  })
})

test.each([
  [
    new Error('No gift at /gifts/claim/SECRET'),
    'No gift at /gifts/claim/[hidden]',
  ],
  [new Error('No account for someone+1@example.com'), 'No account for [email]'],
  [
    'GraphQL Error: {"variables":{"token": "SECRET","slug":"react"}}',
    'GraphQL Error: {"variables":{"token": "[hidden]","slug":"react"}}',
  ],
  [
    new Error('Request failed with status code 403'),
    'Request failed with status code 403',
  ],
  [
    'GraphQL Error: {"extensions":{"code":"undefinedField"}}',
    'GraphQL Error: {"extensions":{"code":"undefinedField"}}',
  ],
  [new Error('No user joe@1x.tech'), 'No user [email]'],
  ['connect failed code=ECONNREFUSED', 'connect failed code=ECONNREFUSED'],
  [
    'GET https://egghead.io/discord/callback?code=SECRET failed',
    'GET https://egghead.io/discord/callback?code=[hidden] failed',
  ],
  [undefined, 'undefined'],
])('errorForLog %p', (error, logged) => {
  expect(errorForLog(error)).toBe(logged)
})

test.each(['a', '/', '%2F', '@', 'a.', '?a=', '&token=', '/gifts/'])(
  'a very long error is quick: %s',
  (part) => {
    const start = performance.now()
    errorForLog(part.repeat(100000))
    expect(performance.now() - start).toBeLessThan(500)
  },
)

describe('every wrapper', () => {
  let lines: string[]
  beforeEach(() => {
    lines = []
    const keep = (line: string) => void lines.push(line)
    jest.spyOn(console, 'log').mockImplementation(keep)
    jest.spyOn(console, 'error').mockImplementation(keep)
  })
  afterEach(() => jest.restoreAllMocks())

  const fail = async () => {
    throw new Error('Nothing at /team-invite/SECRET for SECRET@example.com')
  }
  const headers = {cookie: '', authorization: ''}
  const pagesApi = (handler: any) => {
    const res: any = {statusCode: 200, status: () => ({json: () => {}})}
    return withPagesApiLogging(handler)(
      {method: 'GET', url: '/api/x?session_id=SECRET', headers} as any,
      res,
    )
  }
  const appApi = (handler: any) =>
    withAppApiLogging(handler)(
      new Request('https://egghead.io/gifts/claim/SECRET?code=SECRET') as any,
    )
  const page = (handler: any) =>
    withSSRLogging(handler)({
      req: {headers},
      res: {getHeader: () => undefined},
      resolvedUrl: '/gifts/claim/SECRET?guid=SECRET',
    } as any)
  const staticPage = (handler: any) =>
    withStaticPropsLogging(handler)({params: {token: 'SECRET'}} as any)

  test.each<[string, (handler: any) => any, any, string]>([
    ['pages api', pagesApi, undefined, '/api/x?session_id=[hidden]'],
    ['app api', appApi, new Response(), '/gifts/claim/[hidden]'],
    [
      'page',
      page,
      {redirect: {destination: '/login?token=SECRET', permanent: false}},
      '/gifts/claim/[hidden]?guid=[hidden]',
    ],
    ['static page', staticPage, {props: {}}, 'token=[hidden]'],
  ])(
    '%s: logs the page, whether it works or fails',
    async (_, run, answer, path) => {
      await run(async () => answer)
      await run(fail)?.catch(() => {})

      expect(lines).toHaveLength(2)
      expect(lines.join()).not.toContain('SECRET')
      const [worked, failed] = lines.map((line) => JSON.parse(line))
      expect([worked.ok, failed.ok]).toEqual([true, false])
      for (const line of [worked, failed]) {
        expect(line.path ?? line.params).toBe(path)
      }
      expect(failed.error).toBe('Nothing at /team-invite/[hidden] for [email]')
    },
  )
})
