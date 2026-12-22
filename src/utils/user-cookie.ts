/**
 * The only parts of the user we keep in the `eh_user` cookie.
 *
 * Browsers silently refuse a cookie over 4,096 bytes. The whole user includes
 * every purchase, so people with a few of them never got the cookie, and every
 * pricing and search request had to ask Rails who they were.
 *
 * Before you add a field, make sure it has a small, fixed size and says nothing
 * personal. The browser has the full user in localStorage. This cookie isn't
 * signed, so don't use it to decide whose data to show.
 */
export const serializeUserCookie = (
  user?: Record<string, any> | null,
): string | null =>
  user
    ? JSON.stringify({
        id: Number(user.id),
        is_pro: Boolean(user.is_pro),
        is_instructor: Boolean(user.is_instructor),
      })
    : null
