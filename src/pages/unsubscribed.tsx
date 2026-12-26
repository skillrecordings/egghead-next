import * as React from 'react'
import EmailConfirmation from '@/components/pages/email-confirmation'
import getTracer from '../utils/honeycomb-tracer'
import {GetServerSideProps} from 'next'
import {withSSRLogging} from '@/lib/logging'
import {setupHttpTracing} from '@/utils/tracing-js/dist/src/index'
import useCio, {cioIdentify} from '@/hooks/use-cio'
import {useViewer} from '@/context/viewer-context'
import {unsubscribeList} from '@/lib/unsubscribe-lists'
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

type OptOut = 'saving' | 'saved' | 'failed'

function useOptOut(subscriberId?: string) {
  const [state, setState] = React.useState<OptOut>()
  const attempt = React.useRef(0)

  const optOut = React.useCallback(
    (field: string) => {
      if (!subscriberId) return
      const mine = ++attempt.current
      const settle = (result: OptOut) => {
        if (mine === attempt.current) setState(result)
      }
      setState('saving')
      const timer = setTimeout(() => settle('failed'), LONGEST_WAIT_MS)
      cioIdentify(subscriberId, {[field]: true})
        .then(
          (response) => settle(response?.data?.id ? 'saved' : 'failed'),
          () => settle('failed'),
        )
        .finally(() => clearTimeout(timer))
    },
    [subscriberId],
  )

  return [state, optOut] as const
}

const Support = () => <a href="mailto:support@egghead.io">support@egghead.io</a>

const Unsubscribe: React.FunctionComponent<{from: string}> = ({from}) => {
  const {subscriber, loadingSubscriber} = useCio()
  const {viewer, loading: loadingViewer} = useViewer()
  const subscriberId = subscriber?.id
  const everything = from.trim().toLowerCase() === 'all'
  const list = unsubscribeList(from)
  const field = everything ? 'unsubscribed' : list?.field

  const [fromLink, optOutFromLink] = useOptOut(subscriberId)
  const [fromButton, optOutFromButton] = useOptOut(subscriberId)
  const [waitedLongEnough, setWaitedLongEnough] = React.useState(false)

  React.useEffect(() => {
    const timer = setTimeout(() => setWaitedLongEnough(true), LONGEST_WAIT_MS)
    return () => clearTimeout(timer)
  }, [])

  // Opening the link is enough to leave a list we know. Mail scanners open
  // links too, so everything else needs the button.
  React.useEffect(() => {
    if (field) optOutFromLink(field)
  }, [field, optOutFromLink])

  if (fromButton === 'saved' || (everything && fromLink === 'saved')) {
    return (
      <EmailConfirmation>
        <h1>You've been unsubscribed from all emails.</h1>
        <p>
          If this was a mistake, or you need additional support, please email{' '}
          <Support /> and we will do everything we can to get it sorted.
        </p>
      </EmailConfirmation>
    )
  }

  if (!subscriberId) {
    // The account may still say that they opted out before.
    if ((loadingSubscriber || loadingViewer) && !waitedLongEnough) {
      return <EmailConfirmation>{null}</EmailConfirmation>
    }

    return viewer?.opted_out ? (
      <EmailConfirmation>
        <h1>You're already unsubscribed from all emails.</h1>
        <p>
          That's for the account you're signed in with. If another address still
          gets our emails, please email <Support /> and we'll take it off the
          list.
        </p>
      </EmailConfirmation>
    ) : (
      <EmailConfirmation>
        <h1>We couldn't unsubscribe you here.</h1>
        <p>
          Please email <Support /> from the address that gets our emails, and
          we'll take it off the list. You can also{' '}
          <Link href="/login">sign in</Link> and open this page again.
        </p>
      </EmailConfirmation>
    )
  }

  if (field && (!fromLink || fromLink === 'saving')) {
    return <EmailConfirmation>{null}</EmailConfirmation>
  }

  const everythingButton = (
    <button
      type="button"
      className="px-5 py-3 font-semibold text-white bg-blue-600 rounded-md hover:bg-blue-700 disabled:opacity-60"
      disabled={fromButton === 'saving'}
      onClick={() => optOutFromButton('unsubscribed')}
    >
      {fromButton === 'saving'
        ? 'Unsubscribing...'
        : 'Unsubscribe from all egghead emails'}
    </button>
  )

  if (fromLink === 'failed' || fromButton === 'failed') {
    return (
      <EmailConfirmation>
        <h1>That didn't work. Please try again.</h1>
        {everythingButton}
      </EmailConfirmation>
    )
  }

  if (list?.oneClick) {
    return (
      <EmailConfirmation>
        <h1>You've been unsubscribed from {from} emails.</h1>
        <p>
          If this was a mistake{' '}
          <Link href={`/confirmed?to=${from}`}>click here</Link>. If you need
          additional support, please email <Support />.
        </p>
        <p>You can also stop all of them:</p>
        {everythingButton}
      </EmailConfirmation>
    )
  }

  return (
    <EmailConfirmation>
      <h1>Do you want to stop all egghead emails?</h1>
      <p>
        We can't stop only the emails this link came with. This button stops all
        of our newsletters, announcements and offers.
      </p>
      {everythingButton}
    </EmailConfirmation>
  )
}

// Another link starts from the beginning.
const Unsubscribed: React.FunctionComponent<
  React.PropsWithChildren<{from: string}>
> = ({from}) => <Unsubscribe key={from} from={from} />

export default Unsubscribed
