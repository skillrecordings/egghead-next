import {pgQuery} from '@/db'
import Typesense from 'typesense'
import {getInstructorFeed} from '@/lib/instructor-feed'

jest.mock('@/db', () => ({pgQuery: jest.fn()}))
jest.mock('typesense', () => ({__esModule: true, default: {Client: jest.fn()}}))
jest.mock('feed', () => ({Feed: jest.fn()}))
jest.mock('remove-markdown', () => ({__esModule: true, default: jest.fn()}))
jest.mock('@/utils/typesense-host', () => ({getTypesenseNodes: jest.fn()}))

beforeEach(() => {
  jest
    .mocked(pgQuery)
    .mockResolvedValue({rows: []} as unknown as Awaited<
      ReturnType<typeof pgQuery>
    >)
})
afterEach(() => {
  jest.restoreAllMocks()
  jest.clearAllMocks()
})

it('uses a bound parameter for a valid instructor slug', async () => {
  const slug = 'valid-instructor'
  await expect(getInstructorFeed(slug)).resolves.toBeNull()
  const [sql, params] = jest.mocked(pgQuery).mock.calls[0]
  expect(sql).toContain('WHERE slug = $1')
  expect(sql).not.toContain(slug)
  expect(params).toEqual([slug])
})

it.each([
  "instructor' OR 1=1 --",
  'instructor || instructor.slug:*',
  'instructor`',
  'instructor\n',
  '',
])(
  'rejects unsafe instructor slug %p before SQL or Typesense',
  async (slug) => {
    await expect(getInstructorFeed(slug)).resolves.toBeNull()
    expect(pgQuery).not.toHaveBeenCalled()
    expect(Typesense.Client).not.toHaveBeenCalled()
  },
)
