import * as React from 'react'

/** Shown for a checkout we no longer look up. It may be any purchase, or one that
 * was never paid, so it doesn't say what they bought or that they did. */
const ExpiredConfirmation = () => (
  <div className="max-w-screen-sm mx-auto px-5 py-16 text-center space-y-4">
    <h1 className="text-xl font-medium">This confirmation link has expired</h1>
    <p>
      If you paid, your purchase is fine and your receipt is in your email. If
      you can’t find it, email{' '}
      <a className="underline" href="mailto:support@egghead.io">
        support@egghead.io
      </a>
      .
    </p>
  </div>
)

export default ExpiredConfirmation
