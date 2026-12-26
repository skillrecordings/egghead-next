/** @jest-environment jsdom */
import * as React from 'react'
import {cleanup, fireEvent, render, screen} from '@testing-library/react'
import ClaudeCodeSale from '@/components/workshop/claude-code/active-sale'
import CodexSale from '@/components/workshop/codex/active-sale'
import CursorSale from '@/components/workshop/cursor/active-sale'
import SoftwareFactorySale from '@/components/workshop/software-factory/active-sale'
import {useWorkshopSale} from '@/components/workshop/shared/use-workshop-sale'

let mockViewer: any
let mockWorkshop: any
let mockOffer: any
let mockKept: any
let mockCoupons: any
const mockAsked = jest.fn()

jest.mock('@/context/viewer-context', () => ({useViewer: () => mockViewer}))
jest.mock('@/hooks/use-commerce-machine', () => ({
  useCommerceMachine: () => ({availableCoupons: mockCoupons}),
}))
jest.mock('@/components/workshop/shared/styles.css', () => ({}))
jest.mock('@/components/workshop/claude-code/contact-form', () => ({
  ContactForm: () => null,
}))
jest.mock('@/components/workshop/codex/contact-form', () => ({
  ContactForm: () => null,
}))
jest.mock('@/components/workshop/cursor/team/contact-form', () => ({
  ContactForm: () => null,
}))
jest.mock('@/components/workshop/software-factory/contact-form', () => ({
  ContactForm: () => null,
}))
jest.mock('@/app/_trpc/client', () => ({
  trpc: {
    featureFlag: {
      workshopForSale: {useQuery: () => mockWorkshop},
      workshopOffer: {
        useQuery: (input: unknown, {enabled}: {enabled: boolean}) => {
          mockAsked(input, enabled)
          // What react-query says about a question that it doesn't ask (any more).
          return enabled ? mockOffer : {data: mockKept, isLoading: !mockKept}
        },
      },
    },
  },
}))

const LINK = 'https://buy.example.com/1'
const workshop = {
  date: 'Friday, June 26',
  startTime: '9:00 AM',
  timeZone: 'PDT',
  utcOffset: 'UTC-7',
  endTime: '2:00 PM',
  isSaleLive: true,
  isEuFriendly: true,
  isEarlyBird: false,
  workshopPrice: '400',
  stripePaymentLink: LINK,
  stripeEarlyBirdMemberDiscount: '150',
  stripeMemberDiscount: '100',
  stripeEarlyBirdNonMemberDiscount: '75',
  couponCode: null,
}
const answer = (data: unknown) => ({data, isLoading: false})
const early = {...workshop, isEarlyBird: true, couponCode: 'EARLY'}
const yearly = (couponCode: string) => ({
  isYearlyMember: true,
  isMonthlyOrQuarterly: false,
  couponCode,
})
const nobody = {
  isYearlyMember: false,
  isMonthlyOrQuarterly: false,
  couponCode: null,
}
const sales = {
  'claude-code': ClaudeCodeSale,
  codex: CodexSale,
  cursor: CursorSale,
  'software-factory': SoftwareFactorySale,
}

const show = (Sale: any) => {
  const Page = () => (
    <Sale
      {...useWorkshopSale('featureFlagSale')}
      workshopFeatures={[]}
      teamWorkshopFeatures={[]}
    />
  )
  render(<Page />)
  const button = screen.getByText('Register Now')
  return {
    href: button.getAttribute('href'),
    text: document.body.textContent ?? '',
  }
}

beforeEach(() => {
  cleanup()
  mockAsked.mockClear()
  mockViewer = {viewer: {id: 1}, loading: false}
  mockWorkshop = answer(workshop)
  mockOffer = answer(nobody)
  mockKept = undefined
  mockCoupons = {}
})

describe.each(Object.entries(sales))('the %s workshop', (_name, Sale) => {
  test('signed out', () => {
    mockViewer = {viewer: null, loading: false}
    const {href, text} = show(Sale)
    expect(href).toBe(LINK)
    expect(text).toContain('$400')
    expect(text).not.toContain('Discount applied at checkout')
    expect(mockAsked).toHaveBeenLastCalledWith({flag: 'featureFlagSale'}, false)
  })

  test('signed out, early bird', () => {
    mockViewer = {viewer: null, loading: false}
    mockWorkshop = answer(early)
    const {href, text} = show(Sale)
    expect(href).toBe(`${LINK}?prefilled_promo_code=EARLY`)
    expect(text).toContain('$325')
    expect(text).toContain('Discount applied at checkout')
  })

  test('yearly member', () => {
    mockOffer = answer(yearly('MEMBER'))
    const {href, text} = show(Sale)
    expect(href).toBe(`${LINK}?prefilled_promo_code=MEMBER`)
    expect(text).toContain('$300')
    expect(text).toMatch(/Member Discount\s*Applied/)
  })

  test('signed in no more, with the member price still in the cache', () => {
    mockViewer = {viewer: null, loading: false}
    mockWorkshop = answer(early)
    mockKept = yearly('EARLY_MEMBER')
    const {href, text} = show(Sale)
    expect(href).toBe(`${LINK}?prefilled_promo_code=EARLY`)
    expect(text).toContain('$325')
    expect(text).not.toMatch(/Member Discount\s*Applied/)
  })

  test('yearly member, early bird', () => {
    mockWorkshop = answer(early)
    mockOffer = answer(yearly('EARLY_MEMBER'))
    const {href, text} = show(Sale)
    expect(href).toBe(`${LINK}?prefilled_promo_code=EARLY_MEMBER`)
    expect(text).toContain('$250')
  })

  test.each([
    ['while it is asked who they are', {viewer: null, loading: true}, 'answer'],
    [
      'while their price is asked for',
      {viewer: {id: 1}, loading: false},
      'wait',
    ],
  ])('nobody can pay the wrong price %s', (_when, viewer, offer) => {
    mockViewer = viewer
    if (offer === 'wait') mockOffer = {data: undefined, isLoading: true}
    const {href, text} = show(Sale)
    expect(href).toBeNull()
    expect(text).not.toContain('$400')
  })

  test('the public price when theirs is not to be had', () => {
    mockWorkshop = answer(early)
    mockOffer = answer(undefined)
    expect(show(Sale).href).toBe(`${LINK}?prefilled_promo_code=EARLY`)
  })

  test("a country's price goes first, until it's taken away", () => {
    mockOffer = answer(yearly('MEMBER'))
    mockCoupons = {
      ppp: {
        coupon_code: 'PPP',
        coupon_discount: 0.5,
        coupon_region_restricted_to: 'IN',
        coupon_region_restricted_to_name: 'India',
      },
    }
    show(Sale)
    const box = screen.getByRole('checkbox', {
      name: /regional pricing/,
    })
    const href = () => screen.getByText('Register Now').getAttribute('href')
    expect(href()).toBe(`${LINK}?prefilled_promo_code=MEMBER`)
    fireEvent.click(box)
    expect(href()).toBe(`${LINK}?prefilled_promo_code=PPP`)
    expect(document.body.textContent).toContain('$200.00')
    fireEvent.click(box)
    expect(href()).toBe(`${LINK}?prefilled_promo_code=MEMBER`)
  })
})

test('says when a yearly plan would be cheaper', () => {
  mockOffer = answer({...nobody, isMonthlyOrQuarterly: true})
  const {href, text} = show(CodexSale)
  expect(href).toBe(LINK)
  expect(text).toContain('Upgrade to yearly for this discount')
})

test("doesn't ask for a price when nothing is for sale", () => {
  mockWorkshop = answer({...workshop, isSaleLive: false})
  show(CodexSale)
  expect(mockAsked).toHaveBeenLastCalledWith({flag: 'featureFlagSale'}, false)
})
