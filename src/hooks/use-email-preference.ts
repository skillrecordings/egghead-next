import * as React from 'react'
import axios from 'axios'

const GIVE_UP_MS = 8000

/** The kind of email a link is about. Anything we can't read means all of them. */
export const emailTopic = (value: unknown) =>
  typeof value === 'string' && /^[\w-]+$/.test(value) ? value : 'all'

/**
 * Saves whether someone gets a kind of email, once we know who they are, and
 * says how it went. `saved` is only ever about the current `id`.
 *
 * `gaveUp` is for a page that shouldn't wait any longer. An answer that comes
 * after that still counts.
 */
export function useEmailPreference(
  id: string | undefined,
  topic: string,
  unsubscribed: boolean,
) {
  const [answer, setAnswer] = React.useState<{id: string; saved: boolean}>()
  const [gaveUp, setGaveUp] = React.useState(false)

  React.useEffect(() => {
    const timer = setTimeout(() => setGaveUp(true), GIVE_UP_MS)
    return () => clearTimeout(timer)
  }, [])

  React.useEffect(() => {
    if (!id) return

    let isCurrent = true
    const answered = (saved: boolean) => {
      if (isCurrent) setAnswer({id, saved})
    }
    const attribute =
      topic === 'all'
        ? 'unsubscribed'
        : `unsubscribed_from_${topic.toLowerCase()}`

    // Not the shared `cioIdentify`: nobody else reads `saved`.
    axios
      .post(`/api/cio/identify/${encodeURIComponent(id)}`, {
        [attribute]: unsubscribed,
      })
      .then(({data}) => answered(data?.saved === true))
      .catch(() => answered(false))

    return () => {
      isCurrent = false
    }
  }, [id, topic, unsubscribed])

  return {saved: answer?.id === id ? answer?.saved : undefined, gaveUp}
}
