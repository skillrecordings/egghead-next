type Answer = {
  status?: number
  headers?: unknown
  // axios' body, and graphql-request's when it isn't GraphQL
  data?: unknown
  error?: unknown
}

const answerOf = (error: unknown) =>
  (error as {response?: Answer} | null | undefined)?.response

function hasRequestId(headers: any) {
  return Boolean(
    typeof headers?.get === 'function'
      ? headers.get('x-request-id')
      : headers?.['x-request-id'],
  )
}

/**
 * On the server: did Rails itself refuse this sign-in? It signs its answers and
 * refuses with an empty 403. Anything else comes from something in between, or
 * from a rule about this member.
 */
export function railsRefusedSignIn(error: unknown) {
  const answer = answerOf(error)
  if (!answer || !hasRequestId(answer.headers)) return false
  return (
    answer.status === 401 ||
    (answer.status === 403 && !answer.data && !answer.error)
  )
}

export type LinkProblem = 'login' | 'invalid' | 'unavailable'

/** Why a link from an email doesn't open. */
export function linkProblem(error: unknown): LinkProblem {
  const status = answerOf(error)?.status
  if (status === 400 || status === 404) return 'invalid'
  const refused =
    typeof window === 'undefined'
      ? railsRefusedSignIn(error)
      : // A browser doesn't get to see who answered.
        status === 401 || status === 403
  return refused ? 'login' : 'unavailable'
}
