// Limits on what anonymous callers may write or look up (Switchboard sweep
// after sec-20261129-176). Both procedures run with the support-bot token
// when the caller is signed out.

// The only Customer.io attribute keys the signup forms send. Anything else
// would let a caller set arbitrary attributes on any email's profile.
export const NEWSLETTER_INTEREST_KEYS = new Set([
  'ai_dev_essentials_newsletter',
  'claude_code_workshop',
  'codex_workshop',
  'software_factory_workshop',
  'newsletter_signup_source',
  'article_cta_portfolio',
])

export function allowedInterests(selectedInterests: Record<string, unknown>): {
  allowed: Record<string, number>
  dropped: string[]
} {
  const allowed: Record<string, number> = {}
  const dropped: string[] = []
  for (const [key, value] of Object.entries(selectedInterests)) {
    if (value === undefined) continue
    if (NEWSLETTER_INTEREST_KEYS.has(key) && typeof value === 'number') {
      allowed[key] = value
    } else {
      dropped.push(key)
    }
  }
  return {allowed, dropped}
}

// /ask only ever looks up this one address.
export const ASK_CONTACT_EMAIL = 'joel@egghead.io'

export function isAllowedContactLookup(email: string): boolean {
  return email.trim().toLowerCase() === ASK_CONTACT_EMAIL
}
