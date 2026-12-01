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
    const search = jest.fn().mockResolvedValue({hits: []})
    jest.mocked(Typesense.Client).mockImplementation(
      () =>
        ({
          collections: () => ({documents: () => ({search})}),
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
    const selectList = String(sql).split(/\bFROM\b/i)[0]
    expect(selectList).toMatch(/\bfirst_name\b/)
    expect(selectList).toMatch(/\blast_name\b/)
    expect(selectList).toMatch(/\bslug\b/)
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
})
