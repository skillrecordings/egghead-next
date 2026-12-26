import * as React from 'react'
import EmailConfirmation from '@/components/pages/email-confirmation'
import getTracer from '../utils/honeycomb-tracer'
import {GetServerSideProps} from 'next'
import {withSSRLogging} from '@/lib/logging'
import {setupHttpTracing} from '@/utils/tracing-js/dist/src/index'
import useCio, {cioIdentify} from '@/hooks/use-cio'
import {useViewer} from '@/context/viewer-context'
import Link from 'next/link'

const tracer = getTracer('lesson-page')

// Then we say that it didn't work. A late answer still replaces that.
const LONGEST_WAIT_MS = 15_000

export const getServerSideProps: GetServerSideProps = withSSRLogging(
  async function ({req, res, query}) {
    setupHttpTracing({name: getServerSideProps.name, tracer, req, res})

    // An address can have it twice.
    const from = Array.isArray(query?.from) ? query.from[0] : query?.from

    return {
      props: {
        from: from || 'all',
      },
    }
  },
)

const Unsubscribed: React.FunctionComponent<
  React.PropsWithChildren<{from: string}>
> = ({from}) => {
  const {subscriber, loadingSubscriber} = useCio()
  const {viewer, loading: loadingViewer} = useViewer()
  const subscriberId = subscriber?.id
  const [saved, setSaved] = React.useState<boolean>()
  const [waitedLongEnough, setWaitedLongEnough] = React.useState(false)
  const everything = from.toLowerCase() === 'all'

  React.useEffect(() => {
    setWaitedLongEnough(false)
    const timer = setTimeout(() => setWaitedLongEnough(true), LONGEST_WAIT_MS)
    return () => clearTimeout(timer)
  }, [from])

  React.useEffect(() => {
    setSaved(undefined)
    if (loadingSubscriber) return
    // A visitor we don't recognise. There's nobody to unsubscribe.
    if (!subscriberId) return setSaved(false)

    let current = true
    const answered = (done: boolean) => current && setSaved(done)
    const key = everything
      ? 'unsubscribed'
      : `unsubscribed_from_${from.toLowerCase()}`
    cioIdentify(subscriberId, {[key]: true}).then(
      (response) => answered(Boolean(response?.data?.id)),
      () => answered(false),
    )
    return () => {
      current = false
    }
  }, [loadingSubscriber, subscriberId, from, everything])

  // The account may still say that they opted out before.
  const waiting = saved === undefined || (!saved && loadingViewer)
  if (waiting && !waitedLongEnough) {
    return <EmailConfirmation>{null}</EmailConfirmation>
  }

  if (!saved && viewer?.opted_out) {
    return (
      <EmailConfirmation>
        <h1>You're already unsubscribed from all emails.</h1>
        <p>
          That's for the account you're signed in with. If another address still
          gets our emails, please email{' '}
          <a href="mailto:support@egghead.io">support@egghead.io</a> and we'll
          take it off the list.
        </p>
      </EmailConfirmation>
    )
  }

  if (!saved) {
    return (
      <EmailConfirmation>
        <h1>We couldn't unsubscribe you here.</h1>
        <p>
          Please email{' '}
          <a href="mailto:support@egghead.io">support@egghead.io</a> from the
          address that gets our emails, and we'll take it off the list. You can
          also <Link href="/login">sign in</Link> and open this page again.
        </p>
      </EmailConfirmation>
    )
  }

  return (
    <EmailConfirmation>
      <h1>You've been unsubscribed from {everything ? 'all' : from} emails.</h1>
      {/* /confirmed can't undo an opt-out from everything. */}
      {!everything && (
        <p>
          If this was a mistake{' '}
          <Link href={`/confirmed?to=${from}`}>click here</Link>.
        </p>
      )}
      <p>
        If {everything && 'this was a mistake, or '}you need additional support,
        please email <a href="mailto:support@egghead.io">support@egghead.io</a>{' '}
        and we will do everything we can to get it sorted.
      </p>
    </EmailConfirmation>
  )
}

export default Unsubscribed
