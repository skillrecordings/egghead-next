import * as React from 'react'
import EmailConfirmation from '@/components/pages/email-confirmation'
import getTracer from '../utils/honeycomb-tracer'
import {GetServerSideProps} from 'next'
import {withSSRLogging} from '@/lib/logging'
import {setupHttpTracing} from '@/utils/tracing-js/dist/src/index'
import useCio, {cioIdentify} from '@/hooks/use-cio'
import useUnsubscribeLink from '@/hooks/use-unsubscribe-link'
import {useViewer} from '@/context/viewer-context'
import {isEverything, unsubscribeList} from '@/lib/unsubscribe-lists'
import {keepTakenBack, takenBackBy} from '@/utils/cio/unsubscribe-link'
import {isValidCioId} from '@/utils/parse-server-cookie'
import Link from 'next/link'

const tracer = getTracer('lesson-page')

// Then we say that it didn't work. A late answer still replaces that.
const LONGEST_WAIT_MS = 15_000
// Then we ask for the next person too.
const WAIT_FOR_ONE_MS = 5_000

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
  people: string
  state: 'saving' | 'saved' | 'failed'
  /** Not the first try for these people. */
  again: boolean
  /** What this visit switched off. Only somebody signed in hears it. */
  topics?: string[]
}

/** Saves one choice for everybody in `ids`. It's `saved` once it is for all of them. */
function useChoice(ids: string[]) {
  const people = ids.join(' ')
  const [choice, setChoice] = React.useState<Choice>()
  const attempt = React.useRef(0)
  const tried = React.useRef('')
  // With the topics we heard, so that another try asks only for the rest.
  const saved = React.useRef(new Map<string, string[] | undefined>())

  const save = React.useCallback(
    async (attributes: Record<string, unknown>) => {
      if (!people) return
      const everybody = people.split(' ')
      const mine = ++attempt.current
      const again = tried.current === people
      tried.current = people
      const settle = (state: Choice['state']) => {
        if (mine !== attempt.current) return
        const topics = everybody.flatMap((id) => saved.current.get(id) ?? [])
        setChoice({people, state, again, topics})
      }
      settle('saving')
      const timer = setTimeout(() => settle('failed'), LONGEST_WAIT_MS)
      // The one signed in comes first. Their link can be to the same profile,
      // and after that we couldn't tell any more what they had.
      const answers: Promise<void>[] = []
      for (const id of everybody) {
        if (saved.current.has(id)) continue
        const answer = cioIdentify(id, attributes).then(
          (response) => {
            if (!response?.data?.id) return
            saved.current.set(id, response.data.newsletter_topics)
          },
          () => undefined,
        )
        answers.push(answer)
        await Promise.race([
          answer,
          new Promise((resolve) => setTimeout(resolve, WAIT_FOR_ONE_MS)),
        ])
      }
      await Promise.all(answers)
      clearTimeout(timer)
      settle(
        everybody.every((id) => saved.current.has(id)) ? 'saved' : 'failed',
      )
    },
    [people],
  )

  // An answer about one person says nothing about the next.
  const current = choice?.people === people ? choice : undefined
  return [current, save] as const
}

const Support = () => <a href="mailto:support@egghead.io">support@egghead.io</a>

const OnlyThisAccount = () => (
  <p>
    That's for the account you're signed in with. If another address still gets
    our emails, please email <Support /> and we'll take it off the list.
  </p>
)

// As after "open in browser" in a mail app: then only the app knows the link.
const MaybeDone = () => (
  <p>
    If you've already opened this link and it said that you're unsubscribed,
    there's nothing more to do.
  </p>
)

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

const Unsubscribe: React.FunctionComponent<{
  from: string
  address: string
  /** From the link. `subscriber` can be somebody else. */
  linkId: string | null | undefined
}> = ({from, address, linkId}) => {
  const {subscriber, loadingSubscriber} = useCio()
  const {viewer, authToken, loading: loadingViewer} = useViewer()
  const [waitedLongEnough, setWaitedLongEnough] = React.useState(false)
  const everything = isEverything(from)
  const list = unsubscribeList(from)
  const field = everything ? 'unsubscribed' : list?.field

  // Only somebody's own record has their email. Without it, it's just the id in
  // the cookie. That can be the one in the link, also for somebody signed in.
  const ownId = [subscriber?.email && subscriber.id, viewer?.contact_id].find(
    isValidCioId,
  )
  const leftBefore = Boolean(viewer?.opted_out)
  const signedIn = Boolean(viewer || authToken || loadingViewer || ownId)
  // Then this mail can have gone to anybody, so nobody leaves without a click.
  const forNobody = linkId === null
  // The cookie changes with every mail link, so the one in this link comes first.
  const visitorId = signedIn
    ? !leftBefore && ownId
    : forNobody
    ? undefined
    : linkId ?? subscriber?.id
  // Then we never say that it worked.
  const accountMissing = signedIn && !leftBefore && !ownId

  // Somebody signed in can open a link from a mail to another of their addresses.
  const loading = loadingSubscriber || (loadingViewer && !ownId)
  const first: string[] = visitorId ? [visitorId] : []
  const people =
    loading && !waitedLongEnough
      ? []
      : [...new Set([...first, ...(linkId ? [linkId] : [])])]

  const [fromLink, leaveFromLink] = useChoice(people)
  const [fromButton, leaveFromButton] = useChoice(people)
  const [back, putBack] = useChoice(first)
  // They've said here that they want them. Only another opened link counts then.
  const [takenBack] = React.useState(() => takenBackBy(address))
  // Unless they've left everything since, or somebody else has signed in. With
  // a slow account we don't know yet, so nothing is saved then either.
  const wantsThem =
    !leftBefore &&
    (!ownId || ownId === takenBack) &&
    people.some((id) => id === takenBack)

  React.useEffect(() => {
    const timer = setTimeout(() => setWaitedLongEnough(true), LONGEST_WAIT_MS)
    return () => clearTimeout(timer)
  }, [])

  // Opening the link is enough to leave a list we know. Mail scanners open
  // links too, so everything else needs the button.
  React.useEffect(() => {
    if (field && !forNobody && !wantsThem) leaveFromLink({[field]: true})
  }, [field, forNobody, wantsThem, leaveFromLink])

  const isBack = back?.state === 'saved'
  React.useEffect(() => {
    if (isBack && visitorId) keepTakenBack(address, visitorId)
  }, [isBack, visitorId, address])

  // The account can still say that they've left everything.
  if (wantsThem && loadingViewer && !viewer) {
    return <EmailConfirmation>{null}</EmailConfirmation>
  }

  // The link's own address can still be saved, and here that takes a click.
  const asks = !everything && (list?.leaves ?? 'ask') === 'ask'
  const cannotSay = accountMissing && (!asks || fromButton?.state === 'saved')
  if (people.length === 0 || cannotSay) {
    // The account may still say that they opted out before.
    if ((loadingSubscriber || loadingViewer) && !waitedLongEnough) {
      return <EmailConfirmation>{null}</EmailConfirmation>
    }

    return viewer?.opted_out ? (
      <EmailConfirmation>
        <h1>You're already unsubscribed from all emails.</h1>
        <OnlyThisAccount />
      </EmailConfirmation>
    ) : (
      <EmailConfirmation>
        <h1>We couldn't unsubscribe you here.</h1>
        {forNobody && <MaybeDone />}
        <p>
          Please email <Support /> from the address that gets our emails, and
          we'll take it off the list. You can also{' '}
          <Link href="/login">sign in</Link> and open this page again.
        </p>
      </EmailConfirmation>
    )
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

  if (forNobody && fromButton?.state === 'saved') {
    return (
      <EmailConfirmation>
        <h1>You've been unsubscribed from all emails.</h1>
        <OnlyThisAccount />
      </EmailConfirmation>
    )
  }

  if (forNobody && fromButton?.state !== 'failed' && !fromButton?.again) {
    return (
      <EmailConfirmation>
        <h1>We couldn't unsubscribe you here.</h1>
        <MaybeDone />
        <p>
          This link doesn't tell us which address it was sent to. You can stop
          all of our emails to the account you're signed in with:
        </p>
        {everythingButton}
        <p>
          If our emails go to another address, please email <Support /> from
          that one, and we'll take it off the list.
        </p>
      </EmailConfirmation>
    )
  }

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

  if (isBack || wantsThem) {
    return (
      <EmailConfirmation>
        <h1>
          {/* They can have left again since, in another tab or on their phone. */}
          {isBack
            ? "You'll get our newsletters and announcements again."
            : 'You asked for our newsletters and announcements again.'}
        </h1>
        <p>You can unsubscribe at any time.</p>
      </EmailConfirmation>
    )
  }

  if (
    field &&
    !forNobody &&
    (!fromLink || (fromLink.state === 'saving' && !fromLink.again))
  ) {
    return <EmailConfirmation>{null}</EmailConfirmation>
  }

  const leaves = list?.leaves ?? 'ask'
  const notLeft = fromLink?.state !== 'saved'

  // For `ask` the button is the whole answer, so the link can't fail.
  if (
    forNobody ||
    fromButton?.state === 'failed' ||
    (notLeft && (everything || leaves !== 'ask'))
  ) {
    return (
      <EmailConfirmation>
        <h1>That didn't work. Please try again.</h1>
        {!forNobody && list && notLeft && leaves !== 'ask' && (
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
> = ({from}) => {
  const link = useUnsubscribeLink()
  if (!link) return <EmailConfirmation>{null}</EmailConfirmation>
  return (
    <Unsubscribe
      key={`${link.address} ${from}`}
      from={from}
      address={link.address}
      linkId={link.id}
    />
  )
}

export default Unsubscribed
