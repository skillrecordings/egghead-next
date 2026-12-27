import {getHeaderBannerData} from '@/server/header-banners'
import {featureFlagRouter} from '@/server/routers/feature-flag'
import {logEvent} from '@/utils/structured-log'

const mockUser = jest.fn()
const mockSubscription = jest.fn()
const mockFlag = jest.fn()

jest.mock('@/lib/users', () => ({
  loadCurrentUser: (...args: unknown[]) => mockUser(...args),
}))
jest.mock('@/utils/stripe', () => ({
  stripe: {
    subscriptions: {
      retrieve: (...args: unknown[]) => mockSubscription(...args),
    },
  },
}))
jest.mock('@/lib/feature-flags', () => ({
  getFeatureFlag: (...args: unknown[]) => mockFlag(...args),
  getSaleBannerFeatureFlag: async () => true,
}))
jest.mock('@/utils/structured-log', () => ({logEvent: jest.fn()}))

const FLAG = 'featureFlagCodexWorkshopSale'
const ask = (userToken?: string) =>
  featureFlagRouter.createCaller({userToken} as any)
const workshopForSale = (flag: string) => ask('token').workshopForSale({flag})
const workshopOffer = (flag: string, token?: string) =>
  ask(token).workshopOffer({flag})
const TOMORROW = new Date(Date.now() + 48 * 3600 * 1000).toDateString()
const YESTERDAY = new Date(Date.now() - 48 * 3600 * 1000).toDateString()
const settings = {
  date: 'Friday, June 26',
  startTime: '9:00 AM',
  timeZone: 'PDT',
  utcOffset: 'UTC-7',
  endTime: '2:00 PM',
  isSaleLive: true,
  isEuFriendly: true,
  isEarlyBird: false,
  productId: 'prod_1',
  workshopPrice: '400',
  stripePaymentLink: 'https://buy.example.com/1',
  stripeEarlyBirdMemberCouponCode: 'CODE_EARLY_MEMBER',
  stripeMemberCouponCode: 'CODE_MEMBER',
  stripeEarlyBirdCouponCode: 'CODE_EARLY',
  stripeEarlyBirdMemberDiscount: '150',
  stripeMemberDiscount: '100',
  stripeEarlyBirdNonMemberDiscount: '75',
  bannerMessage: 'Join us',
  earlyBirdBannerMessage: 'Join us early',
}
const set = (more: Record<string, unknown> = {}) =>
  mockFlag.mockResolvedValue({...settings, ...more})
const plan = (
  interval: string,
  interval_count = 1,
  customer: unknown = 'cus_1',
) =>
  mockSubscription.mockResolvedValue({
    customer,
    items: {data: [{plan: {interval, interval_count}}]},
  })
const member = {
  id: 1,
  roles: ['user'],
  accounts: [
    {
      stripe_customer_id: 'cus_1',
      subscriptions: [{stripe_subscription_id: 'sub_1'}],
    },
  ],
}
const codesIn = (answer: unknown) =>
  JSON.stringify(answer).match(/CODE_\w+/g) ?? []
const logged = () => (logEvent as jest.Mock).mock.calls

beforeEach(() => {
  for (const mock of [mockUser, mockSubscription, mockFlag]) mock.mockReset()
  ;(logEvent as jest.Mock).mockReset()
  set()
  mockUser.mockResolvedValue(member)
  plan('year')
})

describe('what everybody gets', () => {
  test('is what the page shows', async () => {
    expect(await workshopForSale(FLAG)).toEqual({
      date: 'Friday, June 26',
      startTime: '9:00 AM',
      timeZone: 'PDT',
      utcOffset: 'UTC-7',
      endTime: '2:00 PM',
      isSaleLive: true,
      isEuFriendly: true,
      isEarlyBird: false,
      workshopPrice: '400',
      stripePaymentLink: 'https://buy.example.com/1',
      stripeEarlyBirdMemberDiscount: '150',
      stripeMemberDiscount: '100',
      stripeEarlyBirdNonMemberDiscount: '75',
      couponCode: null,
    })
    expect(mockFlag).toHaveBeenCalledWith(FLAG, 'workshop')
    expect(mockUser).not.toHaveBeenCalled()
  })

  test.each([
    [{isEarlyBird: true}, true],
    [{isEarlyBird: false, earlyBirdEndDate: TOMORROW}, true],
    [{isEarlyBird: true, earlyBirdEndDate: YESTERDAY}, false],
  ])('has the early bird code only while it is on: %j', async (more, on) => {
    set(more)
    const workshop = await workshopForSale(FLAG)
    expect(workshop?.isEarlyBird).toBe(on)
    expect(workshop?.stripePaymentLink).toBe(settings.stripePaymentLink)
    expect(codesIn(workshop)).toEqual(on ? ['CODE_EARLY'] : [])
  })

  test.each([undefined, null, false])(
    'is nothing without %s',
    async (value) => {
      mockFlag.mockResolvedValue(value)
      expect(await workshopForSale(FLAG)).toBeNull()
    },
  )

  test.each([YESTERDAY, TOMORROW])(
    'omits checkout when the sale is off with early bird ending %s',
    async (earlyBirdEndDate) => {
      set({isSaleLive: false, isEarlyBird: true, earlyBirdEndDate})
      const workshop = await workshopForSale(FLAG)
      expect(workshop).toMatchObject({isSaleLive: false, couponCode: null})
      expect(workshop).not.toHaveProperty('stripePaymentLink')
      expect(codesIn(workshop)).toEqual([])
    },
  )

  test('rejects an invalid sale flag', async () => {
    set({isSaleLive: 'false'})
    await expect(workshopForSale(FLAG)).rejects.toThrow()
  })
})

describe('the price for whoever is signed in', () => {
  const offer = (isEarlyBird = false) => {
    set({isEarlyBird})
    return workshopOffer(FLAG, 'token')
  }

  test.each([
    [false, 'CODE_MEMBER'],
    [true, 'CODE_EARLY_MEMBER'],
  ])('yearly member, early bird %s', async (early, couponCode) => {
    expect(await offer(early)).toEqual({
      isYearlyMember: true,
      isMonthlyOrQuarterly: false,
      couponCode,
    })
    expect(mockUser.mock.calls).toEqual([['token']])
    expect(mockSubscription.mock.calls).toEqual([['sub_1']])
    expect(logged()).toEqual([])
  })

  test('lifetime member', async () => {
    mockUser.mockResolvedValue({id: 1, roles: ['lifetime_subscriber']})
    expect(await offer()).toMatchObject({
      isYearlyMember: true,
      couponCode: 'CODE_MEMBER',
    })
    expect(mockSubscription).not.toHaveBeenCalled()
  })

  test('a customer that Stripe sends in full', async () => {
    plan('year', 1, {id: 'cus_1'})
    expect(await offer()).toMatchObject({isYearlyMember: true})
  })

  describe.each([
    [false, []],
    [true, ['CODE_EARLY']],
  ])('is the public one, early bird %s', (early, codes) => {
    afterEach(() => expect(logged()).toEqual([]))

    test.each([
      ['month', 1, true],
      ['month', 3, true],
      ['month', 6, false],
      ['week', 1, false],
    ])(
      'for a plan by %s, %s',
      async (interval, count, isMonthlyOrQuarterly) => {
        plan(interval, count)
        const answer = await offer(early)
        expect(answer).toMatchObject({
          isYearlyMember: false,
          isMonthlyOrQuarterly,
        })
        expect(codesIn(answer)).toEqual(codes)
      },
    )

    test("for a plan that isn't this account's", async () => {
      plan('year', 1, 'cus_2')
      const answer = await offer(early)
      expect(answer.isYearlyMember).toBe(false)
      expect(codesIn(answer)).toEqual(codes)
    })

    test.each([
      {id: 1},
      {id: 1, accounts: []},
      {id: 1, accounts: [{stripe_customer_id: 'cus_1', subscriptions: []}]},
      {id: 1, accounts: [{stripe_customer_id: 'cus_1'}], roles: ['user']},
    ])('without a membership: %j', async (user) => {
      mockUser.mockResolvedValue(user)
      expect(codesIn(await offer(early))).toEqual(codes)
      expect(mockSubscription).not.toHaveBeenCalled()
    })

    test('signed out', async () => {
      set({isEarlyBird: early})
      expect(codesIn(await workshopOffer(FLAG, undefined))).toEqual(codes)
      expect(mockUser).not.toHaveBeenCalled()
    })

    test.each([401, 403])('Rails refuses the sign-in: %s', async (status) => {
      mockUser.mockRejectedValue({response: {status}})
      expect(codesIn(await offer(early))).toEqual(codes)
    })
  })

  test.each([
    [
      () => mockUser.mockRejectedValue({response: {status: 502}}),
      {reason: 'user_unavailable', status: 502},
    ],
    [
      () => mockUser.mockRejectedValue(new Error('a@example.com')),
      {reason: 'user_unavailable', status: undefined},
    ],
    [
      () => mockUser.mockResolvedValue('<html>'),
      {reason: 'user_unreadable', status: undefined},
    ],
    [
      () =>
        mockSubscription.mockRejectedValue(
          Object.assign(new Error('sub_1'), {
            type: 'StripeAPIError',
            statusCode: 500,
          }),
        ),
      {reason: 'StripeAPIError', status: 500},
    ],
  ])('is the public one when nobody can tell: %#', async (given, why) => {
    given()
    const answer = await offer(true)
    expect(answer).toEqual({
      isYearlyMember: false,
      isMonthlyOrQuarterly: false,
      couponCode: 'CODE_EARLY',
    })
    expect(logged()).toEqual([['warn', 'workshop_member_price_unknown', why]])
  })

  test('is nothing when nothing is for sale', async () => {
    set({isSaleLive: false, isEarlyBird: true})
    expect(codesIn(await workshopOffer(FLAG, 'token'))).toEqual([])
    expect(mockUser).not.toHaveBeenCalled()
  })
})

test('the banners get what they show', async () => {
  set({isEarlyBird: true, earlyBirdEndDate: TOMORROW})
  const banners = await getHeaderBannerData()
  const shown = {
    date: 'Friday, June 26',
    startTime: '9:00 AM',
    timeZone: 'PDT',
    utcOffset: 'UTC-7',
    isEarlyBird: true,
    earlyBirdEndDate: TOMORROW,
    bannerMessage: 'Join us',
    earlyBirdBannerMessage: 'Join us early',
  }
  expect(banners).toMatchObject({cursorWorkshopSaleEnabled: true})
  for (const workshop of [
    banners.cursorWorkshop,
    banners.claudeCodeWorkshop,
    banners.codexWorkshop,
    banners.softwareFactoryWorkshop,
  ])
    expect(workshop).toEqual(shown)
})

test('a workshop with settings nobody can read has no banner', async () => {
  mockFlag.mockResolvedValue({date: 1})
  expect((await getHeaderBannerData()).codexWorkshop).toBeNull()
})
