/** @jest-environment jsdom */
import React from 'react'
import {render, screen} from '@testing-library/react'
import UserLayout from '@/components/pages/user/components/user-layout'
import ProfileTabContent from '@/components/pages/user/tabs-content/profile-tab-content'
import Membership from '@/app/user/membership/page'
import {useViewer} from '@/context/viewer-context'

jest.mock('next/navigation', () => ({
  usePathname: () => '/user/profile',
  useRouter: () => ({push: jest.fn()}),
}))
jest.mock('@/utils/get-access-token-from-cookie', () => () => 'fixture-token')
jest.mock('@/context/viewer-context', () => ({useViewer: jest.fn()}))
jest.mock('@/utils/analytics', () => ({track: jest.fn()}))
jest.mock('@/components/pricing/pricing-widget', () => () => <p>Pricing</p>)
jest.mock('@/components/pages/user/components', () => ({
  AvatarForm: ({avatarUrl}: {avatarUrl: string}) => (
    <img alt="Avatar" src={avatarUrl} />
  ),
  RequestEmailChangeForm: () => null,
  DeleteAccount: () => null,
}))
jest.mock('@/app/_trpc/client', () => ({
  trpc: {
    user: {
      accountsForCurrent: {
        useQuery: () => ({
          status: 'success',
          data: [
            {
              owner: {id: 42},
              members: [{id: 42}],
              capacity: 1,
              stripe_customer_id: 'cus_fixture',
              slug: 'fixture',
              subscriptions: [
                {
                  status: 'active',
                  type: 'paid',
                  current_period_end: '2027-01-01T00:00:00Z',
                },
              ],
            },
          ],
        }),
      },
    },
    subscriptionDetails: {
      forStripeCustomerId: {
        useQuery: () => ({
          status: 'success',
          data: {
            portalUrl: 'https://billing.stripe.com/test-fixture',
            product: {name: 'Annual membership'},
            price: {
              billing_scheme: 'tiered',
              unit_amount: null,
              currency: 'usd',
              recurring: {interval: 'year'},
            },
          },
        }),
      },
    },
  },
}))

const viewer = {id: 42, is_pro: true, avatar_url: '/avatar.png'}
const mockUseViewer = jest.mocked(useViewer)

function setViewer(loading: boolean, hasViewer = false) {
  mockUseViewer.mockReturnValue({
    loading,
    authenticated: hasViewer,
    viewer: hasViewer ? viewer : null,
    setViewerEmail: jest.fn(),
    handleAccessTokenAuthentication: jest.fn(),
    ability: null,
  })
}

it('waits for the viewer before mounting profile settings', () => {
  setViewer(true)
  const view = render(
    <UserLayout requireViewer>
      <ProfileTabContent />
    </UserLayout>,
  )
  expect(screen.getByRole('status')).toHaveTextContent('Loading your account')
  expect(screen.queryByRole('img', {name: 'Avatar'})).not.toBeInTheDocument()

  setViewer(false, true)
  view.rerender(
    <UserLayout requireViewer>
      <ProfileTabContent />
    </UserLayout>,
  )
  expect(screen.getByRole('img', {name: 'Avatar'})).toHaveAttribute(
    'src',
    viewer.avatar_url,
  )
})

it('waits for the viewer even with cached accounts, then shows the tiered member’s billing link', () => {
  setViewer(true)
  const view = render(
    <UserLayout requireViewer>
      <Membership />
    </UserLayout>,
  )
  expect(screen.getByRole('status')).toHaveTextContent('Loading your account')

  setViewer(false, true)
  view.rerender(
    <UserLayout requireViewer>
      <Membership />
    </UserLayout>,
  )
  expect(
    screen.getByRole('link', {
      name: 'Update Your Subscription or Payment Method',
    }),
  ).toHaveAttribute('href', 'https://billing.stripe.com/test-fixture')
})

it('shows a retry instead of mounting private settings when validation fails with a cookie still present', () => {
  setViewer(false)
  render(
    <UserLayout requireViewer>
      <ProfileTabContent />
    </UserLayout>,
  )
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Couldn’t load your account',
  )
  expect(screen.getByRole('button', {name: 'Try again'})).toBeInTheDocument()
})
