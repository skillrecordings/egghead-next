import * as React from 'react'
import EmailConfirmation from '@/components/pages/email-confirmation'
import getTracer from '../utils/honeycomb-tracer'
import {GetServerSideProps} from 'next'
import {withSSRLogging} from '@/lib/logging'
import {setupHttpTracing} from '@/utils/tracing-js/dist/src/index'
import useCio from '../hooks/use-cio'
import {emailTopic, useEmailPreference} from '../hooks/use-email-preference'
import Link from 'next/link'

const tracer = getTracer('lesson-page')

export const getServerSideProps: GetServerSideProps = withSSRLogging(
  async function ({req, res, query}) {
    setupHttpTracing({name: getServerSideProps.name, tracer, req, res})

    return {
      props: {
        to: emailTopic(query?.to),
      },
    }
  },
)

const Confirmed: React.FunctionComponent<
  React.PropsWithChildren<{to: string}>
> = ({to}) => {
  const {subscriber, loadingSubscriber, lookupFailed} = useCio()
  // /api/cio-subscriber only includes attributes for the logged-in owner of the
  // contact, the same check /api/cio/identify uses to allow re-subscribing.
  const canResubscribe = Boolean(subscriber?.attributes)

  const {saved, gaveUp} = useEmailPreference(
    canResubscribe ? subscriber?.id : undefined,
    to,
    false,
  )

  const isWaiting = loadingSubscriber || (canResubscribe && saved === undefined)
  if (saved === false || lookupFailed || (isWaiting && gaveUp)) {
    return (
      <EmailConfirmation>
        <h1>We couldn't re-subscribe you.</h1>
        <p>
          Email <a href="mailto:support@egghead.io">support@egghead.io</a> from
          the address you want our emails sent to, and we'll put you back on the
          list.
        </p>
      </EmailConfirmation>
    )
  }

  if (isWaiting) {
    return (
      <EmailConfirmation>
        <p>Re-subscribing…</p>
      </EmailConfirmation>
    )
  }

  if (!canResubscribe) {
    return (
      <EmailConfirmation>
        <h1>Log in to re-subscribe to emails.</h1>
        <p>
          <Link href="/login">Sign in</Link>, then open this page again.
        </p>
      </EmailConfirmation>
    )
  }

  return (
    <EmailConfirmation>
      <h1>You've confirmed your subscription to emails.</h1>
      <p>You can unsubscribe at any time.</p>
    </EmailConfirmation>
  )
}

export default Confirmed
