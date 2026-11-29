import {
  allowedInterests,
  isAllowedContactLookup,
} from '@/lib/anonymous-input-limits'

describe('allowedInterests', () => {
  it('keeps the signup forms keys', () => {
    expect(
      allowedInterests({
        claude_code_workshop: 1,
        newsletter_signup_source: 2,
        article_cta_portfolio: 3,
      }),
    ).toEqual({
      allowed: {
        claude_code_workshop: 1,
        newsletter_signup_source: 2,
        article_cta_portfolio: 3,
      },
      dropped: [],
    })
  })

  it('drops any other attribute key', () => {
    const {allowed, dropped} = allowedInterests({
      codex_workshop: 5,
      unsubscribed: 1,
      pro: 1,
    })
    expect(allowed).toEqual({codex_workshop: 5})
    expect(dropped.sort()).toEqual(['pro', 'unsubscribed'])
  })

  it('skips undefined values without counting them as dropped', () => {
    expect(allowedInterests({codex_workshop: undefined})).toEqual({
      allowed: {},
      dropped: [],
    })
  })
})

describe('isAllowedContactLookup', () => {
  it('allows only the /ask constant', () => {
    expect(isAllowedContactLookup('joel@egghead.io')).toBe(true)
    expect(isAllowedContactLookup(' Joel@Egghead.io ')).toBe(true)
    expect(isAllowedContactLookup('someone@example.com')).toBe(false)
  })
})
