import Auth, {
  ACCESS_TOKEN_KEY,
  EXPIRES_AT_KEY,
  USER_KEY,
  VIEWING_AS_USER_KEY,
} from '../auth'
import analytics from '@/utils/analytics'
import {CIO_IDENTIFIER_KEY, EGGHEAD_USER_COOKIE_KEY} from '@/config'
import cookie from '../cookies'
import saveCioIdCookie, {saveCioIdFromLink} from '../cio/save-cio-id-cookie'

jest.mock('axios', () => {
  const mockHttp = {
    get: jest.fn(),
    post: jest.fn(),
  }
  const create = jest.fn(() => mockHttp)

  return {
    __esModule: true,
    default: {create},
    create,
    __mockHttp: mockHttp,
  }
})

jest.mock('client-oauth2', () =>
  jest.fn().mockImplementation(() => ({
    token: {
      getUri: jest.fn(),
      getToken: jest.fn(),
    },
  })),
)

jest.mock('@/utils/analytics', () => ({
  __esModule: true,
  default: {identify: jest.fn()},
}))

jest.mock('../cookies', () => {
  const mockCookieStore = new Map<string, string>()
  const mockCookieUtil = {
    set: jest.fn((name: string, value: unknown) => {
      const storedValue =
        typeof value === 'string' ? value : JSON.stringify(value)
      mockCookieStore.set(name, storedValue)
      return storedValue
    }),
    get: jest.fn((name: string) => mockCookieStore.get(name)),
    remove: jest.fn((name: string) => {
      mockCookieStore.delete(name)
    }),
  }

  return {
    __esModule: true,
    default: mockCookieUtil,
    __mockCookieStore: mockCookieStore,
  }
})

const mockLocalStorage = (() => {
  let store: Record<string, string> = {}

  return {
    clear: () => {
      store = {}
    },
    getItem: (key: string) => store[key] ?? null,
    key: (index: number) => Object.keys(store)[index] ?? null,
    removeItem: (key: string) => {
      delete store[key]
    },
    setItem: (key: string, value: string) => {
      store[key] = value
    },
    get length() {
      return Object.keys(store).length
    },
  }
})()

Object.defineProperty(global, 'localStorage', {
  value: mockLocalStorage,
  writable: true,
})

Object.defineProperty(global, 'window', {
  value: {
    localStorage: mockLocalStorage,
  },
  writable: true,
})

const {__mockHttp: mockHttp} = jest.requireMock('axios') as {
  __mockHttp: {
    get: jest.Mock
    post: jest.Mock
  }
}

const {__mockCookieStore: mockCookieStore} = jest.requireMock('../cookies') as {
  __mockCookieStore: Map<string, string>
}

const mockAnalytics = analytics as unknown as {
  identify: jest.Mock
}

const seedSession = (token = 'valid-token') => {
  mockCookieStore.set(ACCESS_TOKEN_KEY, token)
  mockCookieStore.set(EGGHEAD_USER_COOKIE_KEY, JSON.stringify({id: 999}))
  localStorage.setItem(ACCESS_TOKEN_KEY, token)
  localStorage.setItem(USER_KEY, JSON.stringify({id: 999}))
  localStorage.setItem(VIEWING_AS_USER_KEY, 'old@egghead.io')
  localStorage.setItem(EXPIRES_AT_KEY, JSON.stringify(Date.now() + 60_000))
}

describe('Auth.refreshUser', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockCookieStore.clear()
    localStorage.clear()
    process.env.NEXT_PUBLIC_AUTH_COOKIE_DOMAIN = 'egghead.io'
  })

  test('clears the local session on a 200 null current-user response', async () => {
    seedSession()
    mockHttp.get.mockResolvedValue({status: 200, data: null})

    const auth = new Auth()

    await expect(auth.refreshUser()).resolves.toBeNull()

    expect(localStorage.getItem(ACCESS_TOKEN_KEY)).toBeNull()
    expect(localStorage.getItem(USER_KEY)).toBeNull()
    expect(localStorage.getItem(VIEWING_AS_USER_KEY)).toBeNull()
    expect(mockCookieStore.has(ACCESS_TOKEN_KEY)).toBe(false)
    expect(mockCookieStore.has(EGGHEAD_USER_COOKIE_KEY)).toBe(false)
    expect(mockAnalytics.identify).not.toHaveBeenCalled()
  })

  test('clears the local session when Rails rejects the token with 401', async () => {
    seedSession()
    mockHttp.get.mockRejectedValue({response: {status: 401}})

    const auth = new Auth()

    await expect(auth.refreshUser()).resolves.toBeNull()

    expect(localStorage.getItem(ACCESS_TOKEN_KEY)).toBeNull()
    expect(mockCookieStore.has(ACCESS_TOKEN_KEY)).toBe(false)
    expect(mockCookieStore.has(EGGHEAD_USER_COOKIE_KEY)).toBe(false)
  })

  test('clears the local session when Rails rejects the token with 403', async () => {
    seedSession()
    mockHttp.get.mockRejectedValue({response: {status: 403}})

    const auth = new Auth()

    await expect(auth.refreshUser()).resolves.toBeNull()

    expect(localStorage.getItem(ACCESS_TOKEN_KEY)).toBeNull()
    expect(localStorage.getItem(USER_KEY)).toBeNull()
    expect(localStorage.getItem(VIEWING_AS_USER_KEY)).toBeNull()
    expect(mockCookieStore.has(ACCESS_TOKEN_KEY)).toBe(false)
    expect(mockCookieStore.has(EGGHEAD_USER_COOKIE_KEY)).toBe(false)
  })

  test('persists a validated user payload', async () => {
    seedSession()
    const user = {
      id: 42,
      email: 'learner@example.com',
      contact_id: 'cio_123',
      name: 'Learner',
      is_pro: true,
      is_instructor: false,
      purchased: [{id: 1, title: 'A Course'}],
    }
    mockHttp.get.mockResolvedValue({status: 200, data: user})

    const auth = new Auth()
    const result = await auth.refreshUser()

    expect(result).toEqual(user)
    expect(localStorage.getItem(USER_KEY)).toBe(JSON.stringify(user))
    // The browser keeps the whole user. The cookie only has room for a few fields.
    expect(JSON.parse(mockCookieStore.get(EGGHEAD_USER_COOKIE_KEY)!)).toEqual({
      id: 42,
      is_pro: true,
      is_instructor: false,
    })
    // js-cookie counts in days.
    expect(cookie.set).toHaveBeenCalledWith(
      EGGHEAD_USER_COOKIE_KEY,
      expect.any(String),
      expect.objectContaining({expires: 2}),
    )
    expect(mockCookieStore.get(CIO_IDENTIFIER_KEY)).toBe('cio_123')
    expect(mockAnalytics.identify).toHaveBeenCalledWith(user)
  })

  test('saves no cookie for a user without a usable id', async () => {
    seedSession()
    mockCookieStore.delete(EGGHEAD_USER_COOKIE_KEY)
    mockHttp.get.mockResolvedValue({status: 200, data: {id: 'abc'}})

    await new Auth().refreshUser()

    expect(mockCookieStore.has(EGGHEAD_USER_COOKIE_KEY)).toBe(false)
  })

  test('does not throw on an empty current-user payload', async () => {
    seedSession()
    mockHttp.get.mockResolvedValue({status: 200, data: {}})

    const auth = new Auth()

    await expect(auth.refreshUser()).resolves.toBeNull()
    expect(localStorage.getItem(USER_KEY)).toBeNull()
  })

  test.each([
    {status: 0, data: ''},
    {status: 0, data: null},
    {status: 200, data: '<html>proxy response</html>'},
    {status: 200, data: []},
    {status: 204, data: null},
  ])('preserves the session on transport response %p', async (response) => {
    seedSession()
    mockHttp.get.mockResolvedValueOnce(response)

    const auth = new Auth()
    await expect(auth.refreshUser()).resolves.toBeNull()

    expect(auth.isAuthenticated()).toBe(true)
    expect(localStorage.getItem(ACCESS_TOKEN_KEY)).toBe('valid-token')
    expect(localStorage.getItem(USER_KEY)).toBe(JSON.stringify({id: 999}))
    expect(mockCookieStore.get(ACCESS_TOKEN_KEY)).toBe('valid-token')
    expect(mockCookieStore.has(EGGHEAD_USER_COOKIE_KEY)).toBe(true)
  })

  test('preserves the session when Axios rejects an aborted request', async () => {
    seedSession()
    mockHttp.get.mockRejectedValueOnce({code: 'ECONNABORTED'})

    const auth = new Auth()
    await expect(auth.refreshUser()).resolves.toBeNull()
    expect(auth.getAuthToken()).toBe('valid-token')
    expect(localStorage.getItem(ACCESS_TOKEN_KEY)).toBe('valid-token')
  })

  test.each([
    {status: 0, data: ''},
    {status: 200, data: '<html>proxy response</html>'},
  ])(
    'preserves the session on become-user transport response %p',
    async (response) => {
      seedSession()
      mockHttp.post.mockResolvedValueOnce(response)

      const auth = new Auth()
      await auth.becomeUser('fixture@example.com', 'valid-token')

      expect(auth.getAuthToken()).toBe('valid-token')
      expect(localStorage.getItem(ACCESS_TOKEN_KEY)).toBe('valid-token')
    },
  )

  describe('viewing as somebody else', () => {
    const member = {id: 7, email: 'member@example.com', contact_id: 'co_member'}
    const view = async (auth: Auth) => {
      seedSession('staffs-own')
      mockHttp.post.mockResolvedValue({
        status: 200,
        data: {
          access_token: {token: 'members', expires_in: 1800},
          user: member,
        },
      })
      await auth.becomeUser(member.email, 'staffs-own')
    }

    test('leaves nothing that says who was signed in before', async () => {
      const auth = new Auth()
      await view(auth)

      expect(auth.getAuthToken()).toBe('members')
      expect(auth.getLocalUser()).toEqual(member)
      expect(mockCookieStore.has(EGGHEAD_USER_COOKIE_KEY)).toBe(false)
      expect(mockCookieStore.get(CIO_IDENTIFIER_KEY)).toBe('co_member')
    })

    test('is only marked once the new token is there', async () => {
      let token: string | undefined
      const setItem = localStorage.setItem
      const spy = jest
        .spyOn(localStorage, 'setItem')
        .mockImplementation((key, value) => {
          if (key === VIEWING_AS_USER_KEY && value === member.email) {
            token = mockCookieStore.get(ACCESS_TOKEN_KEY)
          }
          setItem(key, value)
        })
      await view(new Auth())
      spy.mockRestore()

      expect(token).toBe('members')
      expect(localStorage.getItem(VIEWING_AS_USER_KEY)).toBe(member.email)
    })

    test('is over when somebody signs in', async () => {
      const auth = new Auth()
      await view(auth)
      mockHttp.get.mockResolvedValue({status: 200, data: {id: 1}})

      await auth.setSession('staffs-new', '7200')

      expect(auth.getLocalUser()).toEqual({id: 1})
      expect(localStorage.getItem(VIEWING_AS_USER_KEY)).toBeNull()
    })

    test('leaves nothing of them after half an hour', async () => {
      const auth = new Auth()
      await view(auth)
      mockHttp.get.mockResolvedValue({status: 200, data: member})
      await auth.refreshUser()
      expect(mockCookieStore.has(EGGHEAD_USER_COOKIE_KEY)).toBe(true)

      const later = Date.now() + 1801 * 1000
      const now = jest.spyOn(Date.prototype, 'getTime').mockReturnValue(later)
      expect(auth.getAuthToken()).toBeUndefined()
      now.mockRestore()

      expect([...mockCookieStore.keys()]).toEqual([])
      expect(localStorage.length).toBe(0)
    })

    test('leaves nothing of them after the browser was closed', async () => {
      const auth = new Auth()
      await view(auth)
      mockCookieStore.delete(ACCESS_TOKEN_KEY)

      expect(auth.getAuthToken()).toBeUndefined()

      expect([...mockCookieStore.keys()]).toEqual([])
      expect(localStorage.length).toBe(0)
    })

    test('keeps the id of an email link opened after that', async () => {
      const auth = new Auth()
      await view(auth)
      mockCookieStore.delete(ACCESS_TOKEN_KEY)
      saveCioIdFromLink('co_from_a_link')

      expect(auth.getAuthToken()).toBeUndefined()

      expect(mockCookieStore.get(CIO_IDENTIFIER_KEY)).toBe('co_from_a_link')
      expect(localStorage.length).toBe(0)
      saveCioIdCookie(null)
    })
  })

  test('a visitor who never viewed as anybody keeps their id', () => {
    mockCookieStore.set(CIO_IDENTIFIER_KEY, 'co_visitor')

    expect(new Auth().getAuthToken()).toBeUndefined()

    expect(mockCookieStore.get(CIO_IDENTIFIER_KEY)).toBe('co_visitor')
  })

  test('uses the cookie as the auth source of truth when expiration metadata is missing', () => {
    mockCookieStore.set(ACCESS_TOKEN_KEY, 'cookie-token')

    const auth = new Auth()

    expect(auth.getAuthToken()).toBe('cookie-token')
  })
})

describe("the last person's cio_id on a shared browser", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockCookieStore.clear()
    localStorage.clear()
    process.env.NEXT_PUBLIC_AUTH_COOKIE_DOMAIN = 'egghead.io'
    seedSession()
    // Forgets the last test's email link.
    saveCioIdCookie(null)
    mockCookieStore.set(CIO_IDENTIFIER_KEY, 'cio_last_person')
  })

  test('goes when someone with no contact id signs in', async () => {
    const user = {id: 42, contact_id: null}
    mockHttp.get.mockResolvedValue({status: 200, data: user})

    await expect(new Auth().refreshUser()).resolves.toEqual(user)

    expect(mockCookieStore.has(CIO_IDENTIFIER_KEY)).toBe(false)
  })

  test('goes when they sign out', async () => {
    await new Auth().logout()

    expect(mockCookieStore.has(CIO_IDENTIFIER_KEY)).toBe(false)
    expect(mockCookieStore.has(ACCESS_TOKEN_KEY)).toBe(false)
  })

  test('goes when they open an email link and then sign out', async () => {
    saveCioIdFromLink('cio_last_person')
    mockCookieStore.set('_cioid', 'cio_last_person')

    await new Auth().logout()

    expect(mockCookieStore.has(CIO_IDENTIFIER_KEY)).toBe(false)
    expect(mockCookieStore.has('_cioid')).toBe(false)
  })

  test("goes when somebody's sign-in link fails while they're signed in", async () => {
    Object.assign(window, {
      location: {
        href: 'https://egghead.io/redirect#error=x',
        pathname: '/redirect',
        search: '',
      },
      history: {state: null, replaceState: jest.fn()},
    })
    Object.assign(global, {document: {title: ''}})
    const auth = new Auth()
    jest
      .mocked(auth.eggheadAuth.token.getToken)
      .mockRejectedValue(new Error('refused'))

    await expect(auth.handleAuthentication()).rejects.toThrow('refused')

    for (const name of [
      CIO_IDENTIFIER_KEY,
      ACCESS_TOKEN_KEY,
      EGGHEAD_USER_COOKIE_KEY,
    ]) {
      expect(mockCookieStore.has(name)).toBe(false)
    }
    expect(localStorage.length).toBe(0)
  })

  test.each([401, 403])('goes when Rails answers %i', async (status) => {
    mockHttp.get.mockRejectedValue({response: {status}})

    await expect(new Auth().refreshUser()).resolves.toBeNull()

    expect(mockCookieStore.has(CIO_IDENTIFIER_KEY)).toBe(false)
  })

  test('goes when their login cookies have run out', async () => {
    mockCookieStore.delete(ACCESS_TOKEN_KEY)
    mockCookieStore.delete(EGGHEAD_USER_COOKIE_KEY)
    localStorage.setItem(USER_KEY, '{"id":999}')

    await new Auth().clearLocalStorage()

    expect(mockCookieStore.has(CIO_IDENTIFIER_KEY)).toBe(false)
  })

  test('stays for a visitor who was never signed in', async () => {
    mockCookieStore.delete(ACCESS_TOKEN_KEY)
    mockCookieStore.delete(EGGHEAD_USER_COOKIE_KEY)
    localStorage.clear()

    await new Auth().clearLocalStorage()

    expect(mockCookieStore.get(CIO_IDENTIFIER_KEY)).toBe('cio_last_person')
  })

  test("stays when we can't reach Rails", async () => {
    mockHttp.get.mockRejectedValue(new Error('Network Error'))

    await expect(new Auth().refreshUser()).resolves.toBeNull()

    expect(mockCookieStore.get(CIO_IDENTIFIER_KEY)).toBe('cio_last_person')
  })
})

describe('Auth.setSession cookie readback', () => {
  const sendBeacon = jest.fn((_url: string, _body: string) => true)

  afterEach(() => {
    delete (global as any).navigator
    delete (global as any).window.location
  })

  beforeEach(() => {
    sendBeacon.mockImplementation(() => true)
    jest.clearAllMocks()
    mockCookieStore.clear()
    localStorage.clear()
    ;(global as any).window.location = {pathname: '/redirect'}
    Object.defineProperty(global, 'navigator', {
      value: {sendBeacon},
      writable: true,
      configurable: true,
    })
  })

  const steps = () =>
    sendBeacon.mock.calls.map(([, body]: any) => JSON.parse(body).step)

  test('signing in replaces a refused login in both stores', async () => {
    seedSession('refused-fixture')
    mockHttp.get.mockResolvedValue({status: 200, data: {id: 42}})
    const fresh = 'replacement-fixture'
    await new Auth().setSession(fresh, '7200')
    expect(mockCookieStore.get(ACCESS_TOKEN_KEY) === fresh).toBe(true)
    expect(localStorage.getItem(ACCESS_TOKEN_KEY) === fresh).toBe(true)
  })

  test('signing in works when storage is full, whatever it had before', async () => {
    seedSession('old-fixture')
    localStorage.setItem(EXPIRES_AT_KEY, JSON.stringify(Date.now() - 1000))
    const user = {id: 42, email: 'learner@example.com'}
    mockHttp.get.mockResolvedValue({status: 200, data: user})
    const auth = new Auth()

    const full = jest.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError')
    })
    try {
      await expect(auth.setSession('fresh-fixture', '7200')).resolves.toEqual(
        user,
      )
      await expect(auth.refreshUser()).resolves.toEqual(user)
    } finally {
      full.mockRestore()
    }

    expect(auth.getAuthToken()).toBe('fresh-fixture')
    // Nobody else's is left either.
    expect(localStorage.getItem(ACCESS_TOKEN_KEY)).toBeNull()
    expect(auth.getLocalUser()).toBeUndefined()
  })

  test.each([
    ['fresh-fixture', undefined],
    ['old-fixture', {id: 999}],
  ])(
    'if the account cannot be loaded, the last person is only kept for the same login: %s',
    async (token, user) => {
      seedSession('old-fixture')
      mockCookieStore.set(CIO_IDENTIFIER_KEY, 'co_from_a_link')
      mockHttp.get.mockRejectedValue(new Error('Network Error'))
      const auth = new Auth()

      await expect(auth.setSession(token, '7200')).resolves.toBeNull()

      expect(auth.getAuthToken()).toBe(token)
      expect(auth.getLocalUser()).toEqual(user)
      expect(mockCookieStore.get(EGGHEAD_USER_COOKIE_KEY)).toBe(
        user && JSON.stringify(user),
      )
      // An email link can have set this one.
      expect(mockCookieStore.get(CIO_IDENTIFIER_KEY)).toBe('co_from_a_link')
    },
  )

  test('reports set then refresh_ok without sending the token', async () => {
    mockHttp.get.mockResolvedValue({status: 200, data: {id: 42}})

    await new Auth().setSession('secret-token', '3600')

    expect(steps()).toEqual(['set', 'refresh_ok'])
    expect(JSON.parse((sendBeacon.mock.calls[0] as any)[1])).toEqual({
      step: 'set',
      cookieReadOk: true,
      localStorageOk: true,
      fromRedirect: true,
    })
    for (const [, body] of sendBeacon.mock.calls as any) {
      expect(body).not.toContain('secret-token')
    }
  })

  test('reports cleared when the zombie cleanup removes the cookie', async () => {
    mockHttp.get.mockResolvedValue({status: 200, data: null})

    await expect(new Auth().setSession('t', '3600')).resolves.toBeNull()

    expect(steps()).toEqual(['set', 'cleared'])
  })

  test('reports refresh_null and passes the rejection through', async () => {
    mockHttp.get.mockResolvedValue({status: 200, data: {id: 42}})
    const auth = new Auth()
    jest.spyOn(auth, 'isAuthenticated').mockReturnValue(false)

    await expect(auth.setSession('t', '3600')).rejects.toBe('not authenticated')
    expect(steps()).toEqual(['set', 'refresh_null'])
  })

  test('still resolves the user when the beacon throws or is missing', async () => {
    mockHttp.get.mockResolvedValue({status: 200, data: {id: 42}})
    sendBeacon.mockImplementation(() => {
      throw new Error('blocked')
    })
    await expect(new Auth().setSession('t', '3600')).resolves.toEqual({
      id: 42,
    })
    ;(global as any).navigator = {}
    await expect(new Auth().setSession('t', '3600')).resolves.toEqual({
      id: 42,
    })
  })

  test('routine refreshUser page loads send nothing', async () => {
    seedSession()
    mockHttp.get.mockResolvedValue({status: 200, data: {id: 42}})

    await new Auth().refreshUser()

    expect(sendBeacon).not.toHaveBeenCalled()
  })
})
