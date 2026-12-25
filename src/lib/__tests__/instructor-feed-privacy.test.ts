import {pgQuery} from '@/db'
import Typesense from 'typesense'
import {Feed} from 'feed'
import {getInstructorFeed} from '@/lib/instructor-feed'

jest.mock('@/db', () => ({pgQuery: jest.fn()}))
jest.mock('typesense', () => ({__esModule: true, default: {Client: jest.fn()}}))
jest.mock('feed', () => ({Feed: jest.fn()}))
jest.mock('remove-markdown', () => ({
  __esModule: true,
  default: jest.fn((s) => s),
}))
jest.mock('@/utils/typesense-host', () => ({
  getTypesenseNodes: jest.fn(() => []),
}))

// sec-20261201-002: the public instructor feeds must never carry an email.
describe('instructor feed privacy', () => {
  const search = jest.fn()
  const collections = jest.fn(() => ({documents: () => ({search})}))

  beforeEach(() => {
    jest.mocked(pgQuery).mockResolvedValue({
      rows: [
        {
          first_name: 'Ada',
          last_name: 'Lovelace',
          slug: 'ada-lovelace',
          // Even if a row ever carried an email, the feed must not use it.
          email: 'should-not-appear@example.com',
        },
      ],
    } as unknown as Awaited<ReturnType<typeof pgQuery>>)
    search.mockResolvedValue({hits: []})
    jest.mocked(Typesense.Client).mockImplementation(
      () =>
        ({
          collections,
        } as unknown as InstanceType<typeof Typesense.Client>),
    )
    jest
      .mocked(Feed)
      .mockImplementation(
        () => ({addItem: jest.fn()} as unknown as InstanceType<typeof Feed>),
      )
  })

  afterEach(() => {
    jest.clearAllMocks()
  })

  it('selects explicit instructor columns, never * or email', async () => {
    await getInstructorFeed('ada-lovelace')
    const [sql] = jest.mocked(pgQuery).mock.calls[0]
    expect(sql).not.toMatch(/\*/)
    expect(sql).not.toMatch(/email/i)
    expect(sql).toMatch(/first_name/)
    expect(sql).toMatch(/last_name/)
    expect(sql).toMatch(/slug/)
  })

  it('builds the feed author without an email', async () => {
    await getInstructorFeed('ada-lovelace')
    const options = jest.mocked(Feed).mock.calls[0][0]
    expect(options.author).toEqual({
      name: "Ada Lovelace's egghead.io Feed",
      link: 'https://egghead.io/q/resources-by-ada-lovelace',
    })
    expect(JSON.stringify(options)).not.toContain(
      'should-not-appear@example.com',
    )
  })

  it('searches the public collection with the search-only key', async () => {
    const env = process.env
    process.env = {
      ...env,
      NEXT_PUBLIC_TYPESENSE_API_KEY: 'search-only',
      TYPESENSE_WRITE_API_KEY: 'can-write',
      TYPESENSE_COLLECTION_NAME: 'somewhere-else',
    }
    try {
      await getInstructorFeed('ada-lovelace')
    } finally {
      process.env = env
    }
    expect(Typesense.Client).toHaveBeenCalledWith(
      expect.objectContaining({apiKey: 'search-only'}),
    )
    expect(collections).toHaveBeenCalledWith('content_production')
  })

  it('serves the current instructor at an old address', async () => {
    await getInstructorFeed('hiro-nishimura')
    const [, params] = jest.mocked(pgQuery).mock.calls[0]
    expect(params).toEqual(['hiroko-nishimura'])
    expect(search).toHaveBeenCalledWith(
      expect.objectContaining({
        filter_by: 'instructor.slug:=hiroko-nishimura',
      }),
    )
    const options = jest.mocked(Feed).mock.calls[0][0]
    expect(options.feedLinks).toEqual({
      rss2: 'https://egghead.io/i/ada-lovelace/rss.xml',
      json: 'https://egghead.io/i/ada-lovelace/feed.json',
      atom: 'https://egghead.io/i/ada-lovelace/atom.xml',
    })
  })
})
