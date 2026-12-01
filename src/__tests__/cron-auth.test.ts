import {isAuthorizedCron} from '@/lib/cron-auth'

describe('isAuthorizedCron', () => {
  it('accepts the Vercel cron bearer', () => {
    expect(isAuthorizedCron('Bearer s3cret', 's3cret')).toBe(true)
  })
  it('refuses a missing or wrong header', () => {
    expect(isAuthorizedCron(null, 's3cret')).toBe(false)
    expect(isAuthorizedCron('Bearer nope', 's3cret')).toBe(false)
    expect(isAuthorizedCron('s3cret', 's3cret')).toBe(false)
  })
  it('fails closed when CRON_SECRET is unset', () => {
    expect(isAuthorizedCron('Bearer undefined', undefined)).toBe(false)
    expect(isAuthorizedCron('Bearer ', '')).toBe(false)
  })
})
