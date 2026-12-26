import * as React from 'react'
import EmailConfirmation from '@/components/pages/email-confirmation'
import getTracer from '../utils/honeycomb-tracer'
import {GetServerSideProps} from 'next'
import {withSSRLogging} from '@/lib/logging'
import {setupHttpTracing} from '@/utils/tracing-js/dist/src/index'
import useCio, {cioIdentify} from '@/hooks/use-cio'
import {unsubscribeList} from '@/lib/unsubscribe-lists'
import Link from 'next/link'

const tracer = getTracer('lesson-page')

// Then we say that it didn't work. A late answer still replaces that.
const LONGEST_WAIT_MS = 15_000

export const getServerSideProps: GetServerSideProps = withSSRLogging(
  async function ({req, res, query}) {
    setupHttpTracing({name: getServerSideProps.name, tracer, req, res})

    // An address can have it twice.
    const to = Array.isArray(query?.to) ? query.to[0] : query?.to

    return {
      props: {
        to: to || 'all',
      },
    }
  },
)

const Confirm: React.FunctionComponent<{to: string}> = ({to}) => {
  const {subscriber, loadingSubscriber} = useCio()
  // /api/cio-subscriber only includes the email for the logged-in owner of the
  // contact, the same check /api/cio/identify uses to allow re-subscribing.
  const canResubscribe = Boolean(subscriber?.email)
  const list = unsubscribeList(to)
  // Only somebody at Support can see which of our newsletters they had. And
  // after a no to everything they have to click: this page only has to open.
  const field = list?.leaves === 'newsletters' ? undefined : list?.field
  const [saved, setSaved] = React.useState<boolean>()

  React.useEffect(() => {
    if (!subscriber || !canResubscribe || !field) return
    let current = true
    const settle = (result: boolean) => current && setSaved(result)
    const timer = setTimeout(() => settle(false), LONGEST_WAIT_MS)
    cioIdentify(subscriber.id, {[field]: false})
      .then(
        (response) => settle(Boolean(response?.data?.id)),
        () => settle(false),
      )
      .finally(() => clearTimeout(timer))
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [subscriber, canResubscribe, field])

  if (loadingSubscriber) return <EmailConfirmation>{null}</EmailConfirmation>

  if (field && !canResubscribe) {
    return (
      <EmailConfirmation>
        <h1>Log in to re-subscribe to emails.</h1>
        <p>
          <Link href="/login">Sign in</Link>, then open this page again.
        </p>
      </EmailConfirmation>
    )
  }

  if (field && saved === undefined) {
    return <EmailConfirmation>{null}</EmailConfirmation>
  }

  if (!saved) {
    return (
      <EmailConfirmation>
        <h1>We couldn't confirm that these emails are back on.</h1>
        <p>
          Please email{' '}
          <a href="mailto:support@egghead.io">support@egghead.io</a> and we'll
          check.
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

// Another link starts from the beginning.
const Confirmed: React.FunctionComponent<
  React.PropsWithChildren<{to: string}>
> = ({to}) => <Confirm key={to} to={to} />

export default Confirmed
