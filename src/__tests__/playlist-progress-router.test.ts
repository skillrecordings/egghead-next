import {progressRouter} from '@/server/routers/progress'

const mockLoadPlaylistProgress = jest.fn()

jest.mock('@/lib/progress', () => ({
  loadPlaylistProgress: (args: unknown) => mockLoadPlaylistProgress(args),
  loadLessonProgress: jest.fn(),
}))

jest.mock('@/lib/users', () => ({loadUserCompletedCourses: jest.fn()}))

const caller = progressRouter.createCaller({
  userToken: 'token',
  userId: 1,
} as any)

describe('progress.forPlaylist', () => {
  beforeEach(() => mockLoadPlaylistProgress.mockReset())

  test.each([403, 404])(
    'shows no progress when the API answers %i',
    async (code) => {
      mockLoadPlaylistProgress.mockRejectedValue(
        new Error(`GraphQL Error (Code: ${code}): {"response":{}}`),
      )

      await expect(caller.forPlaylist({slug: 'some-list'})).resolves.toBeNull()
    },
  )

  test('still reports any other failure', async () => {
    mockLoadPlaylistProgress.mockRejectedValue(
      new Error('GraphQL Error (Code: 500): {"response":{}}'),
    )

    await expect(caller.forPlaylist({slug: 'some-list'})).rejects.toThrow(
      'Code: 500',
    )
  })
})
