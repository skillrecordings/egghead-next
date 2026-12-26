import React from 'react'
import toast from 'react-hot-toast'
import {trpc} from '@/app/_trpc/client'
import {track} from '@/utils/analytics'
import type {PastDueCancel} from '@/server/billing-portal'

const SupportEmail = () => (
  <a className="underline text-blue-600" href="mailto:support@egghead.io">
    support@egghead.io
  </a>
)

const Notice = ({
  title,
  children,
}: React.PropsWithChildren<{title: string}>) => (
  <div className="md:w-[75ch] mx-auto w-full leading-relaxed mt-4 text-center space-y-4">
    <h3 className="text-lg font-medium">{title}</h3>
    {children}
  </div>
)

/** Stripe shows Confirm payment when the bank wants the member to confirm. A new
 * card doesn’t pay then, so that button comes first. */
export const PastDueNotice = ({
  cancel,
}: {
  cancel: PastDueCancel | undefined
}) => (
  <Notice
    title={
      cancel === 'support'
        ? 'You have more than one plan, and at least one payment didn’t go through'
        : 'Your last payment didn’t go through'
    }
  >
    <p>To keep your membership, pay what’s still open.</p>
    <p>
      The button below opens our billing page. Open the plan there. If you see{' '}
      <strong>Confirm payment</strong>, choose that. If not, choose{' '}
      <strong>Update payment method</strong>.
    </p>
    {cancel === 'support' && (
      <p>
        To cancel, email <SupportEmail />.
      </p>
    )}
  </Notice>
)

/** Set to end with a payment still open. Stripe's period is the unpaid one, so its
 * end says nothing about access, and Stripe can still charge the card. */
export const PastDueEndingNotice = () => (
  <Notice title="Your membership is set to end">
    <p>
      Your last payment didn’t go through, and Stripe may still try your card
      again. If you don’t want to pay it, email <SupportEmail /> and we’ll end
      your membership.
    </p>
  </Notice>
)

/** Stripe ended the plan and the rest of the site hasn't heard of it yet. */
export const MembershipEndedNotice = () => (
  <Notice title="Your membership has ended">
    <p>It can take a minute for the rest of the site to show it.</p>
  </Notice>
)

/** Stripe's own page has no Cancel for a past-due plan, so this is the way. */
export const CancelPastDue = ({
  stripeCustomerId,
  team,
}: {
  stripeCustomerId: string
  team: boolean
}) => {
  const {mutate, isLoading} =
    trpc.subscriptionDetails.cancelPastDue.useMutation({
      onSuccess: ({url}) => window.location.assign(url),
      onError: () => {
        toast.error(
          'We couldn’t open the cancel page. Please try again, or email support@egghead.io.',
          {duration: 6000},
        )
      },
    })

  return (
    <div className="mt-6 text-center space-y-2">
      <button
        type="button"
        className="underline text-blue-600"
        disabled={isLoading}
        onClick={() => {
          track('clicked cancel past due membership')
          mutate({stripeCustomerId})
        }}
      >
        {isLoading ? 'Opening Stripe…' : 'Cancel Membership'}
      </button>
      <p>
        {team
          ? 'Canceling ends the team membership right away, for everyone on it.'
          : 'Canceling ends this membership right away.'}
      </p>
    </div>
  )
}
