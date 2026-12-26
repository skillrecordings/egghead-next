import {NonRetriableError} from 'inngest'

// The address is no good, or refused our mail before. Trying again won't help.
const POSTMARK_REFUSALS = [300, 406]

/** Postmark only says in its answer that it didn't take an email. */
export function assertEmailTaken(answer: any) {
  // Without its message, which can have the address in it.
  const code = answer?.ErrorCode
  if (POSTMARK_REFUSALS.includes(code))
    throw new NonRetriableError(`Postmark answered ${code}`)
  if (code !== 0) throw new Error(`Postmark answered ${code}`)
}
