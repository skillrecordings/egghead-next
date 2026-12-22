/**
 * The only parts of the user we keep in the `eh_user` cookie.
 *
 * Browsers silently refuse a cookie over 4,096 bytes. The whole user includes
 * every purchase, so people with a few of them never got the cookie, and every
 * pricing and search request had to ask Rails who they were.
 *
 * Before you add a field, make sure it has a small, fixed size. The browser has
 * the full user in localStorage.
 */
const USER_COOKIE_FIELDS = [
  'id',
  'email',
  'contact_id',
  'is_pro',
  'is_instructor',
] as const

export const serializeUserCookie = (user: Record<string, any>): string =>
  JSON.stringify(user, [...USER_COOKIE_FIELDS])
