import * as React from 'react'
import Image from 'next/legacy/image'
import Link from 'next/link'
import {NextPage} from 'next'

type Props = {
  statusCode?: number
}

const BROKEN_EGG_IMAGE =
  'https://res.cloudinary.com/dg3gyk0gu/image/upload/v1610722602/next.egghead.io/pages/broken-eggo.png'

/**
 * Error page for every status without its own page, including 500.
 *
 * There is deliberately no `pages/500.tsx`. A static 500 page is read from
 * `.next/server/pages/500.html` at request time, and Vercel functions do not
 * ship that file, so every server error ended in
 * `Failed to load static file for page: /500 ENOENT` and a bare
 * "Internal Server Error". Because this page has `getInitialProps`, Next
 * neither generates a static /500 nor reads one: it renders this component
 * inside the function.
 */
const Error: NextPage<Props> = ({statusCode}) => {
  if (statusCode === 500) {
    return (
      <div className="flex flex-col md:flex-row items-center justify-center space-y-10 md:space-y-0 md:space-x-10 px-5 py-16 min-h-[80vh]">
        <div className="max-w-sm">
          <Image
            src={BROKEN_EGG_IMAGE}
            width={691}
            height={493}
            alt="Broken egg illustration"
          />
        </div>
        <div className="flex flex-col max-w-md">
          <h1 className="font-extrabold text-7xl md:text-9xl mb-4">500</h1>
          <h2 className="text-2xl md:text-3xl font-bold mb-4">
            Well dang, something broke on our end.
          </h2>
          <p className="mb-6 text-lg">
            This isn't your fault at all. We're already looking into it, but if
            you give us details about what happened, we can fix it faster.
          </p>
          <div className="flex flex-col sm:flex-row gap-4">
            <Link
              href="/"
              className="text-center py-3 px-5 rounded-md bg-blue-600 text-white font-medium hover:bg-blue-700 transition-colors"
            >
              Go back home
            </Link>
            <a
              href="mailto:support@egghead.io?subject=Error Report"
              className="text-center py-3 px-5 rounded-md border border-gray-300 dark:border-gray-700 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
            >
              Report this issue
            </a>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="flex items-center justify-center space-x-10 mb-60">
      <div className="flex items-center">
        <Image src={BROKEN_EGG_IMAGE} width={691} height={493} />
        <div className="flex flex-col max-w-md">
          <h1 className="font-extrabold text-9xl">
            {statusCode ? statusCode : 'Error'}
          </h1>
          <p>
            An error has occurred and it is entirely our fault. Can you please
            click the feedback above and give us any details about what you were
            trying to view. Sorry for the hassle :/
          </p>
        </div>
      </div>
    </div>
  )
}

// Keep getInitialProps: it is what makes this page render at request time
// instead of being exported as a static /500 that functions cannot read.
Error.getInitialProps = ({res, err}) => {
  const statusCode = res ? res.statusCode : err ? err.statusCode : 404
  return {statusCode}
}

export default Error
