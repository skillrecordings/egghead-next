type Answer = {
  status?: number
  headers?: unknown
  // axios' body, and graphql-request's when it isn't GraphQL
  data?: unknown
  error?: unknown
  errors?: unknown
}

const answerOf = (error: unknown) =>
  (error as {response?: Answer} | null | undefined)?.response

/** Rails signs its answers. Without it, something in between answered. */
export function hasRequestId(headers: any) {
  return Boolean(
    typeof headers?.get === 'function'
      ? headers.get('x-request-id')
      : headers?.['x-request-id'],
  )
}

const isEmpty = (answer: Answer) =>
  !answer.data && !answer.error && !answer.errors

/**
 * On the server: did Rails itself refuse this sign-in? It signs its answers and
 * refuses with an empty 403. Anything else comes from something in between, or
 * from a rule about this member.
 */
export function railsRefusedSignIn(error: unknown) {
  const answer = answerOf(error)
  if (!answer || !hasRequestId(answer.headers)) return false
  return answer.status === 401 || (answer.status === 403 && isEmpty(answer))
}

export type LinkProblem = 'login' | 'invalid' | 'unavailable'

// 409 is a team that can't change hands here any more.
const NOT_THIS_LINK = [400, 404, 409, 410, 422]

/** Why a link from an email doesn't open. */
export function linkProblem(error: unknown): LinkProblem {
  const answer = answerOf(error)
  if (!answer?.status) return 'unavailable'
  if (NOT_THIS_LINK.includes(answer.status)) return 'invalid'
  // Rails says why: a rule about this member, not about the sign-in.
  if (answer.status === 403 && (answer.data as {error?: unknown})?.error) {
    return 'invalid'
  }
  const refused =
    typeof window === 'undefined'
      ? railsRefusedSignIn(error)
      : // A browser doesn't get to see who answered.
        answer.status === 401 || (answer.status === 403 && isEmpty(answer))
  return refused ? 'login' : 'unavailable'
}
