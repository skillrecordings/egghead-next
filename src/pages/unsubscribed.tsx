import * as React from 'react'
import EmailConfirmation from '@/components/pages/email-confirmation'
import getTracer from '../utils/honeycomb-tracer'
import {GetServerSideProps} from 'next'
import {withSSRLogging} from '@/lib/logging'
import {setupHttpTracing} from '@/utils/tracing-js/dist/src/index'
import useCio from '../hooks/use-cio'
import {emailTopic, useEmailPreference} from '../hooks/use-email-preference'
import Link from 'next/link'
import {CIO_IDENTIFIER_KEY} from '@/config'
import {isValidCioId} from '@/utils/parse-server-cookie'

const tracer = getTracer('lesson-page')

export const getServerSideProps: GetServerSideProps = withSSRLogging(
  async function ({req, res, query}) {
    setupHttpTracing({name: getServerSideProps.name, tracer, req, res})

    return {
      props: {
        from: emailTopic(query?.from),
        linkId: isValidCioId(query?.[CIO_IDENTIFIER_KEY])
          ? query[CIO_IDENTIFIER_KEY]
          : null,
        isKitLink: Boolean(query?.ck_subscriber_id),
      },
    }
  },
)

// Nothing at all for what doesn't look like an address, so it never shows whole.
const maskEmail = (email: unknown) =>
  typeof email === 'string' && email.indexOf('@') > 0
    ? email.replace(/^([\s\S])[\s\S]*(?=@)/, '$1•••')
    : undefined

const Support = () => (
  <p>
    Email <a href="mailto:support@egghead.io">support@egghead.io</a> from the
    address that gets our emails, and we'll take you off the list.
  </p>
)

const Unsubscribed: React.FunctionComponent<
  React.PropsWithChildren<{
    from: string
    linkId?: string | null
    isKitLink?: boolean
  }>
> = ({from, linkId, isKitLink = false}) => {
  const {subscriber, loadingSubscriber} = useCio()

  // The link says whose email it was in. Without that, a login will do, and we
  // show whose it is. A cookie alone could be anyone who used this browser, but
  // Kit's links have always used it.
  const loginId = subscriber?.attributes ? subscriber.id : undefined
  const subscriberId =
    linkId || loginId || (isKitLink ? subscriber?.id : undefined)
  const {saved, gaveUp} = useEmailPreference(subscriberId, from, true)

  if (!isKitLink && !saved) {
    const isNobody = !subscriberId && !loadingSubscriber
    if (saved === false || isNobody || gaveUp) {
      return (
        <EmailConfirmation>
          <h1>We couldn't unsubscribe you from this link.</h1>
          <Support />
        </EmailConfirmation>
      )
    }

    return (
      <EmailConfirmation>
        <p>Unsubscribing…</p>
      </EmailConfirmation>
    )
  }

  const isForLogin = !isKitLink && !linkId
  const maskedEmail = maskEmail(subscriber?.attributes?.email)

  return (
    <EmailConfirmation>
      <h1>You've been unsubscribed from {from} emails.</h1>
      {isForLogin && (
        <>
          <p>
            This was for {maskedEmail && `${maskedEmail}, `}the account signed
            in on this browser. Not you?
          </p>
          <Support />
        </>
      )}
      <p>
        If this was a mistake{' '}
        <Link href={`/confirmed?to=${encodeURIComponent(from)}`}>
          click here
        </Link>
        .
      </p>
      <p>
        If you need additional support, please email{' '}
        <a href="mailto:support@egghead.io">support@egghead.io</a> and we will
        do everything we can to get it sorted.
      </p>
    </EmailConfirmation>
  )
}

export default Unsubscribed
