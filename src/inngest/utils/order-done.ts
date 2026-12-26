import type {Redis} from '@upstash/redis'
import {getRedis} from '@/lib/upstash-redis'
import {logEvent} from '@/utils/structured-log'

type Job = 'workshop-email' | 'workshop-slack' | 'lifetime'
type PurchaseEvent = {
  ts?: number
  data: {checkoutSessionId: string; stripeEventId?: string}
}

// Stripe sends an order again for up to three days.
const FOUR_DAYS = 4 * 24 * 60 * 60
const keyOf = (job: Job, {data}: PurchaseEvent) =>
  `order-done:${job}:${data.checkoutSessionId}`

/** Without the store the job goes ahead: rather done twice than not at all. */
const storeFailed = (job: Job, reason?: string) => {
  logEvent('warn', 'order_done_store_failed', {job, reason})
}

async function askStore(job: Job, ask: (store: Redis) => Promise<unknown>) {
  const store = getRedis()
  if (!store) return storeFailed(job, 'not_configured')
  try {
    return await ask(store)
  } catch (error) {
    // Not its message, which can have the order in it.
    return storeFailed(job, (error as Error | null)?.name)
  }
}

/**
 * Whether this job is through with an order that came again. The same event
 * only comes twice if somebody runs it again at Inngest, who wants it done.
 */
export const isDoneBefore = (
  job: Job,
  event: PurchaseEvent,
  step: any,
): Promise<boolean> =>
  step.run('see if this was done before', async () => {
    const doneBy = await askStore(job, (store) => store.get(keyOf(job, event)))
    if (!doneBy || doneBy === event.ts) return false
    logEvent('info', 'order_done_before', {
      job,
      stripe_event_id: event.data.stripeEventId,
    })
    return true
  })

/** Goes last, so that an order that comes again finishes what is left. */
export const rememberDone = (
  job: Job,
  event: PurchaseEvent,
  step: any,
): Promise<void> =>
  step.run('remember that this is done', async () => {
    await askStore(job, (store) =>
      store.set(keyOf(job, event), event.ts, {ex: FOUR_DAYS}),
    )
  })
