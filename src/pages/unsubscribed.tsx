import * as React from 'react'
import EmailConfirmation from '@/components/pages/email-confirmation'
import getTracer from '../utils/honeycomb-tracer'
import {GetServerSideProps} from 'next'
import {withSSRLogging} from '@/lib/logging'
import {setupHttpTracing} from '@/utils/tracing-js/dist/src/index'
import useCio, {cioIdentify} from '@/hooks/use-cio'
import {useViewer} from '@/context/viewer-context'
import {isEverything, unsubscribeList} from '@/lib/unsubscribe-lists'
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

type Choice = {
  subscriberId: string
  state: 'saving' | 'saved' | 'failed'
  attempt: number
  /** What this visit switched off. Only somebody signed in hears it. */
  topics?: string[]
}

function useChoice(subscriberId?: string) {
  const [choice, setChoice] = React.useState<Choice>()
  const attempt = React.useRef(0)

  const save = React.useCallback(
    (attributes: Record<string, unknown>) => {
      if (!subscriberId) return
      const mine = ++attempt.current
      const settle = (state: Choice['state'], topics?: string[]) => {
        if (mine === attempt.current)
          setChoice({subscriberId, state, attempt: mine, topics})
      }
      settle('saving')
      const timer = setTimeout(() => settle('failed'), LONGEST_WAIT_MS)
      cioIdentify(subscriberId, attributes)
        .then(
          (response) =>
            response?.data?.id
              ? settle('saved', response.data.newsletter_topics)
              : settle('failed'),
          () => settle('failed'),
        )
        .finally(() => clearTimeout(timer))
    },
    [subscriberId],
  )

  // An answer about one person says nothing about the next.
  const current = choice?.subscriberId === subscriberId ? choice : undefined
  return [current, save] as const
}

const Support = () => <a href="mailto:support@egghead.io">support@egghead.io</a>

const Button: React.FunctionComponent<
  React.PropsWithChildren<{
    saving?: boolean
    whileSaving: string
    onClick: () => void
  }>
> = ({saving, whileSaving, onClick, children}) => (
  <button
    type="button"
    className="px-5 py-3 font-semibold text-white bg-blue-600 rounded-md hover:bg-blue-700 disabled:opacity-60"
    disabled={saving}
    onClick={onClick}
  >
    {saving ? whileSaving : children}
  </button>
)

const Unsubscribe: React.FunctionComponent<{from: string}> = ({from}) => {
  const {subscriber, loadingSubscriber} = useCio()
  const {viewer, loading: loadingViewer} = useViewer()
  const subscriberId = subscriber?.id
  const everything = isEverything(from)
  const list = unsubscribeList(from)
  const field = everything ? 'unsubscribed' : list?.field

  const [fromLink, leaveFromLink] = useChoice(subscriberId)
  const [fromButton, leaveFromButton] = useChoice(subscriberId)
  const [back, putBack] = useChoice(subscriberId)
  const [waitedLongEnough, setWaitedLongEnough] = React.useState(false)

  React.useEffect(() => {
    const timer = setTimeout(() => setWaitedLongEnough(true), LONGEST_WAIT_MS)
    return () => clearTimeout(timer)
  }, [])

  // Opening the link is enough to leave a list we know. Mail scanners open
  // links too, so everything else needs the button.
  React.useEffect(() => {
    if (field) leaveFromLink({[field]: true})
  }, [field, leaveFromLink])

  if (
    fromButton?.state === 'saved' ||
    (everything && fromLink?.state === 'saved')
  ) {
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

  if (
    field &&
    (!fromLink || (fromLink.state === 'saving' && fromLink.attempt === 1))
  ) {
    return <EmailConfirmation>{null}</EmailConfirmation>
  }

  const everythingButton = (
    <Button
      saving={fromButton?.state === 'saving'}
      whileSaving="Unsubscribing..."
      onClick={() => leaveFromButton({unsubscribed: true})}
    >
      Unsubscribe from all egghead emails
    </Button>
  )
  const leaves = list?.leaves ?? 'ask'
  const notLeft = fromLink?.state !== 'saved'

  // For `ask` the button is the whole answer, so the link can't fail.
  if (
    fromButton?.state === 'failed' ||
    (notLeft && (everything || leaves !== 'ask'))
  ) {
    return (
      <EmailConfirmation>
        <h1>That didn't work. Please try again.</h1>
        {list && notLeft && leaves !== 'ask' && (
          <>
            <Button
              saving={fromLink?.state === 'saving'}
              whileSaving="Trying again..."
              onClick={() => leaveFromLink({[list.field]: true})}
            >
              Try again
            </Button>
            <p>You can also stop all of our emails:</p>
          </>
        )}
        {everythingButton}
        <p>
          If it keeps failing, please email <Support /> and we'll do it for you.
        </p>
      </EmailConfirmation>
    )
  }

  if (list && leaves === 'newsletters') {
    if (back?.state === 'saved') {
      return (
        <EmailConfirmation>
          <h1>You'll get our newsletters and announcements again.</h1>
          <p>You can unsubscribe at any time.</p>
        </EmailConfirmation>
      )
    }

    const topics = fromLink?.topics ?? []
    return (
      <EmailConfirmation>
        <h1>
          {back?.state === 'failed'
            ? "We couldn't confirm that your newsletters are back on."
            : "You won't get our newsletters and announcements any more."}
        </h1>
        {topics.length > 0 && back?.state !== 'failed' ? (
          <p>
            If this was a mistake, you can{' '}
            <button
              type="button"
              className="font-medium text-blue-500 underline dark:text-blue-300"
              disabled={back?.state === 'saving'}
              onClick={() =>
                putBack({[list.field]: false, newsletter_topics: topics})
              }
            >
              get them again
            </button>
            . If you need additional support, please email <Support />.
          </p>
        ) : back?.state === 'failed' ? (
          <p>
            Please email <Support /> and we'll check.
          </p>
        ) : (
          <p>
            If this was a mistake, or you need additional support, please email{' '}
            <Support />.
          </p>
        )}
        <p>You can also stop all of our emails:</p>
        {everythingButton}
      </EmailConfirmation>
    )
  }

  if (list && leaves === 'list') {
    return (
      <EmailConfirmation>
        <h1>You've been unsubscribed from {list.name} emails.</h1>
        <p>
          If this was a mistake{' '}
          <Link href={`/confirmed?to=${list.name}`}>click here</Link>. If you
          need additional support, please email <Support />.
        </p>
        <p>You can also stop all of our emails:</p>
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
