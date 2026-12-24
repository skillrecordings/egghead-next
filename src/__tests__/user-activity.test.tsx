import {logEvent} from '@/utils/structured-log'
import {cookies} from 'next/headers'
import {redirect} from 'next/navigation'
import Activity from '@/app/user/activity/page'
import fetchEggheadUser from '@/api/egghead/users/from-token'
import {loadUserCompletedCourses, loadUserProgress} from '@/lib/users'
import {ActivityTabContent} from '@/components/pages/user'

jest.mock('next/headers', () => ({cookies: jest.fn()}))
jest.mock('next/navigation', () => ({
  redirect: jest.fn(() => {
    throw new Error('redirect')
  }),
}))
jest.mock('@/utils/auth', () => ({ACCESS_TOKEN_KEY: 'test-cookie'}))
jest.mock('@/api/egghead/users/from-token', () => jest.fn())
jest.mock('@/lib/users', () => ({
  loadUserProgress: jest.fn(),
  loadUserCompletedCourses: jest.fn(),
}))
jest.mock('@/components/pages/user', () => ({ActivityTabContent: () => null}))
jest.mock('@/utils/structured-log', () => ({logEvent: jest.fn()}))

const session = 'fixture'
const progress = {progress: {data: []}}
beforeEach(() => {
  jest.clearAllMocks()
  ;(cookies as jest.Mock).mockResolvedValue({get: () => ({value: session})})
  ;(fetchEggheadUser as jest.Mock).mockResolvedValue({id: 42})
  jest.mocked(loadUserCompletedCourses).mockResolvedValue({completeCourses: []})
  jest.mocked(loadUserProgress).mockResolvedValue(progress)
})

test('passes the member session to both loaders', async () => {
  const page = await Activity()
  const [id, pageNumber, size, credential] =
    jest.mocked(loadUserProgress).mock.calls[0]
  expect([id, pageNumber, size]).toEqual([42, 1, 5])
  expect(credential === session).toBe(true)
  expect(
    jest.mocked(loadUserCompletedCourses).mock.calls[0][0] === session,
  ).toBe(true)
  expect(page.props.children.type).toBe(ActivityTabContent)
})

async function expectLogin() {
  await expect(Activity()).rejects.toThrow('redirect')
  expect(redirect).toHaveBeenCalledWith('/login')
  expect(loadUserProgress).not.toHaveBeenCalled()
  expect(loadUserCompletedCourses).not.toHaveBeenCalled()
}

test('no cookie: goes to login without a Rails lookup', async () => {
  ;(cookies as jest.Mock).mockResolvedValue({get: () => undefined})
  await expectLogin()
  expect(fetchEggheadUser).not.toHaveBeenCalled()
})

test('guest discount response has no member id', async () => {
  ;(fetchEggheadUser as jest.Mock).mockResolvedValue({discount_duration: 2})
  await expectLogin()
})

test.each([401, 403])('rejected login (%i) goes to login', async (status) => {
  ;(fetchEggheadUser as jest.Mock).mockRejectedValue({
    isAxiosError: true,
    response: {status, headers: {'x-request-id': 'test'}, data: ''},
  })
  await expectLogin()
})

async function expectRetry() {
  const page = await Activity()
  expect(page.props.role).toBe('alert')
  expect(redirect).not.toHaveBeenCalled()
}

test.each([403, 429, 503])(
  'upstream error (%i) is not a sign-out',
  async (status) => {
    ;(fetchEggheadUser as jest.Mock).mockRejectedValue({
      isAxiosError: true,
      name: 'AxiosError',
      message: 'not for logs',
      response: {status, data: 'unavailable'},
    })
    await expectRetry()
    expect(logEvent).toHaveBeenCalledWith(
      'warn',
      'account.viewer.unavailable',
      {http_status: status, error_name: 'AxiosError'},
    )
    expect(loadUserProgress).not.toHaveBeenCalled()
    expect(loadUserCompletedCourses).not.toHaveBeenCalled()
  },
)

test('network failure is not a sign-out', async () => {
  ;(fetchEggheadUser as jest.Mock).mockRejectedValue(new Error('offline'))
  await expectRetry()
})

test.each([loadUserProgress, loadUserCompletedCourses])(
  'failed activity requests offer a retry',
  async (loader) => {
    jest.mocked(loader).mockRejectedValue({
      name: 'ClientError',
      response: {status: 503},
      message: 'not for logs',
      request: {query: 'private'},
    })
    await expectRetry()
    expect(logEvent).toHaveBeenCalledTimes(1)
    expect(logEvent).toHaveBeenCalledWith(
      'warn',
      'account.activity.unavailable',
      {http_status: 503, error_name: 'ClientError'},
    )
  },
)

test('missing progress is not reported as zero activity', async () => {
  jest.mocked(loadUserProgress).mockResolvedValue(undefined)
  await expectRetry()
})
