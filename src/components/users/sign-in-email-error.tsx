import * as React from 'react'

/** app.egghead.io limits sign-in emails per hour and answers 429 past that. */
const isTooMany = (error: unknown) =>
  (error as {response?: {status?: number}} | undefined)?.response?.status ===
  429

/** Why a sign-in email wasn't sent. `error` is what `requestSignInEmail` threw. */
const SignInEmailError: React.FC<{error: unknown; className?: string}> = ({
  error,
  className,
}) => (
  <p role="alert" className={className}>
    {isTooMany(error)
      ? 'Too many sign-in emails requested. Please try again in an hour, or email '
      : "We couldn't send your sign-in link. Please reload the page and try again, or email "}
    <a
      className="dark:text-blue-400 text-blue-500 underline"
      href="mailto:support@egghead.io"
    >
      support@egghead.io
    </a>
    .
  </p>
)

export default SignInEmailError
