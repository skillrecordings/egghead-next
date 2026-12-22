/**
 * @jest-environment node
 */
import {pgQuery} from '@/db'
import {loadUser} from '@/lib/current-user'
import {likesRouter} from '@/server/routers/likes'

jest.mock('@/db', () => ({pgQuery: jest.fn()}))
jest.mock('@/lib/current-user', () => ({loadUser: jest.fn()}))

const caller = likesRouter.createCaller({userToken: 'a-token'} as any)
const unauthorized = {success: false, error: 'Unauthorized'}

beforeEach(() => {
  jest.clearAllMocks()
  for (const level of ['log', 'error'] as const) {
    jest.spyOn(console, level).mockImplementation(() => {})
  }
})
afterEach(() => jest.restoreAllMocks())

test.each<[string, () => Promise<unknown>, unknown]>([
  ['adding a like', () => caller.addLikeToPost({postId: 1}), unauthorized],
  [
    'removing a like',
    () => caller.removeLikeFromPost({postId: 1}),
    unauthorized,
  ],
  ['toggling a like', () => caller.toggleLike({postId: 1}), unauthorized],
  ['checking a like', () => caller.hasUserLikedPost({postId: 1}), false],
  ['listing likes', () => caller.getUserLikedPosts(), []],
])(
  "%s without knowing who it is doesn't touch the database",
  async (_name, call, answer) => {
    jest.mocked(loadUser).mockResolvedValue(false)

    await expect(call()).resolves.toEqual(answer)
    expect(pgQuery).not.toHaveBeenCalled()
  },
)

test('a known user can like a lesson', async () => {
  jest.mocked(loadUser).mockResolvedValue({id: 42})
  jest.mocked(pgQuery).mockResolvedValue({rowCount: 1, rows: []} as any)

  await expect(caller.addLikeToPost({postId: 1})).resolves.toEqual({
    success: true,
  })
  expect(jest.mocked(pgQuery).mock.calls[0][1]).toContain(42)
})
