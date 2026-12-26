import * as React from 'react'

/** For a page opened from an email, when it can't show what the link is for. */
const OpenLinkAgain: React.FunctionComponent<{
  title: string
  problem: 'login' | 'unavailable'
}> = ({title, problem}) => (
  <section className="mb-32">
    <div className="w-full mx-auto md:py-32 py-16 px-4 flex flex-col items-center justify-center text-gray-900 dark:text-gray-100">
      <h1 className="text-center text-3xl leading-9 font-bold">{title}</h1>
      <p className="sm:mt-8 mt-4 sm:max-w-xl text-center">
        {problem === 'login' ? (
          <>
            Please{' '}
            <a className="font-bold underline" href="/login">
              sign in
            </a>
            , then open the link in your email again.
          </>
        ) : (
          <>
            We couldn't check this link just now. Try again in a moment. If that
            doesn't help, email{' '}
            <a className="font-bold underline" href="mailto:support@egghead.io">
              support@egghead.io
            </a>
            .
          </>
        )}
      </p>
    </div>
  </section>
)

export default OpenLinkAgain

/** The same, for a button on such a page. */
export const LINK_PROBLEM_MESSAGE = {
  login: 'Please sign in, then open the link in your email again.',
  unavailable:
    "We couldn't do that just now. Try again in a moment, or email support@egghead.io.",
}
