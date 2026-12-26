import React from 'react'

const Notice = ({
  title,
  children,
}: React.PropsWithChildren<{title: string}>) => (
  <div className="md:w-[75ch] mx-auto w-full leading-relaxed mt-4 text-center space-y-4">
    <h3 className="text-lg font-medium">{title}</h3>
    {children}
  </div>
)

export const PastDueNotice = () => (
  <Notice title="Your last payment didn’t go through">
    <p>Update your payment method to keep your membership.</p>
    <p>
      The button below opens our billing page. Open the plan there and choose{' '}
      <strong>Update payment method</strong>.
    </p>
  </Notice>
)

/** Set to end with a payment still open. Stripe's period is the unpaid one, so its
 * end says nothing about access, and Stripe can still charge the card. */
export const PastDueEndingNotice = () => (
  <Notice title="Your membership is set to end">
    <p>
      Your last payment didn’t go through, and Stripe may still try your card
      again. If you don’t want to pay it, email{' '}
      <a className="underline text-blue-600" href="mailto:support@egghead.io">
        support@egghead.io
      </a>{' '}
      and we’ll end your membership.
    </p>
  </Notice>
)
