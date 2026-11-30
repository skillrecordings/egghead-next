import {NextRequest, NextResponse} from 'next/server'
import {inngest} from '@/inngest/inngest.server'
import {RECEIVED_TRANSLOADIT_NOTIFICATION_EVENT} from '@/inngest/events/received-transloadit-notification'
import {logEvent} from '@/utils/structured-log'
import {verifyTransloaditSignature} from './verify-signature'

export async function POST(req: NextRequest) {
  const formData = await req.formData().catch(() => null)
  const transloadit = formData?.get('transloadit')
  const signature =
    req.headers.get('Transloadit-Signature') ?? formData?.get('signature')
  const secret = process.env.TRANSLOADIT_SECRET

  if (
    typeof transloadit !== 'string' ||
    typeof signature !== 'string' ||
    !verifyTransloaditSignature(transloadit, signature, secret)
  ) {
    logEvent('warn', 'transloadit.webhook_rejected', {
      reason: secret ? 'invalid_signature' : 'missing_secret',
      status: 401,
    })
    return NextResponse.json({success: false}, {status: 401})
  }

  try {
    await inngest.send({
      name: RECEIVED_TRANSLOADIT_NOTIFICATION_EVENT,
      data: {transloadit, signature},
    })

    // Preserves the original notification that Transloadit sends to rails
    await fetch(
      `${process.env.NEXT_PUBLIC_AUTH_DOMAIN ?? ''}/transloadit_events.json`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        },
        body: new URLSearchParams({
          transloadit,
          api_key: process.env.TRANSLOADIT_BOT_TOKEN ?? '',
        }),
      },
    )
  } catch {
    logEvent('error', 'transloadit.webhook_dispatch_failed', {})
  }
  return NextResponse.json({success: true}, {status: 200})
}
