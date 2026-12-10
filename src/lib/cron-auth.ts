// Vercel cron sends `Authorization: Bearer ${CRON_SECRET}` when the env var is
// set. Refuse every other caller: an open cron route lets anyone trigger
// Inngest re-syncs (sec-20261129-175). Fails closed when CRON_SECRET is unset.
export function isAuthorizedCron(
  authorization: string | null,
  secret: string | undefined,
): boolean {
  if (!secret) return false
  return authorization === `Bearer ${secret}`
}
