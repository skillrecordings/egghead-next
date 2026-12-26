/**
 * @jest-environment jsdom
 */
import * as React from 'react'
import {render, screen} from '@testing-library/react'
import {trpc} from '@/app/_trpc/client'
import ConfirmMembershipPage from '@/pages/confirm/membership'
import ConfirmLifetimeMembershipPage from '@/pages/confirm/forever'

let mockQuery: Record<string, string> = {}
jest.mock('next/router', () => ({useRouter: () => ({query: mockQuery})}))
jest.mock('@/app/_trpc/client', () => ({
  trpc: {stripe: {checkoutSessionById: {useQuery: jest.fn()}}},
}))
jest.mock('@/components/pages/confirm/membership/index', () => ({
  __esModule: true,
  default: () => <p>Thank you</p>,
  ConfirmLifetimeMembership: () => <p>Thank you</p>,
}))

const answer = (result: unknown) =>
  (trpc.stripe.checkoutSessionById.useQuery as jest.Mock).mockReturnValue(
    result,
  )
const pages: [string, React.ComponentType][] = [
  ['membership', ConfirmMembershipPage],
  ['forever', ConfirmLifetimeMembershipPage],
]

beforeEach(() => {
  mockQuery = {session_id: 'cs_test_example123'}
})

test.each(pages)('/confirm/%s explains an expired link', (_name, Page) => {
  answer({error: {data: {code: 'NOT_FOUND'}}})
  render(<Page />)
  expect(screen.getByText('This confirmation link has expired')).toBeTruthy()
  expect(screen.getByText('support@egghead.io')).toBeTruthy()
  expect(screen.queryByText('Thank you')).toBeNull()
})

test.each(pages)(
  '/confirm/%s never calls a fresh link expired',
  (_name, Page) => {
    for (const result of [
      {},
      {error: {data: {code: 'INTERNAL_SERVER_ERROR'}}},
      {error: new Error('offline')},
      {data: {session: {payment_status: 'unpaid'}}},
    ]) {
      answer(result)
      const {container, unmount} = render(<Page />)
      expect(container.textContent).toBe('')
      unmount()
    }
    mockQuery = {}
    answer({error: {data: {code: 'NOT_FOUND'}}})
    const {container, unmount} = render(<Page />)
    expect(container.textContent).toBe('')
    unmount()
  },
)

// The page asks again when they come back to its tab, and keeps the earlier answer.
test.each(pages)(
  '/confirm/%s still thanks a buyer whose open page is looked up too late',
  (_name, Page) => {
    answer({
      data: {session: {payment_status: 'paid'}},
      error: {data: {code: 'NOT_FOUND'}},
    })
    render(<Page />)
    expect(screen.getByText('Thank you')).toBeTruthy()
    expect(screen.queryByText('This confirmation link has expired')).toBeNull()
  },
)

test.each(pages)('/confirm/%s thanks a buyer', (_name, Page) => {
  answer({data: {session: {payment_status: 'paid'}}})
  render(<Page />)
  expect(screen.getByText('Thank you')).toBeTruthy()
})
