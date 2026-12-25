const MAX_LENGTH = 300

/** An error message that is safe to log: one short line, no secrets or emails. */
export function sanitizeErrorMessage(input: unknown): string | null {
  if (input == null) return null

  const oneLine = String(input)
    // graphql-request adds the whole request, with its variables, to its message.
    .replace(/: \{"response":[\s\S]*$/, '')
    .replace(/Bearer\s+[^\s"',;]+/gi, 'Bearer [redacted]')
    .replace(/(sk|rk|pk)_(live|test)_[A-Za-z0-9]+/g, '[redacted_key]')
    .replace(
      /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
      '[redacted_email]',
    )
    // Our access tokens are 64 characters. No word or id we log is this long.
    .replace(/\b[A-Za-z0-9]{40,}\b/g, '[redacted_token]')
    .replace(/\s+/g, ' ')
    .trim()

  if (!oneLine) return null
  return oneLine.length > MAX_LENGTH
    ? `${oneLine.slice(0, MAX_LENGTH)}...`
    : oneLine
}
