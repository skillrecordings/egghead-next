import {cioProfile} from '@/utils/cio/cio-profile'
import {logEvent} from '@/utils/structured-log'

/** "Announcements" and "Newsletter" at Customer.io. */
const NEWSLETTER_TOPICS = ['topic_5', 'topic_6'] as const
export type NewsletterTopic = (typeof NEWSLETTER_TOPICS)[number]

export const isNewsletterTopic = (topic: unknown): topic is NewsletterTopic =>
  NEWSLETTER_TOPICS.includes(topic as NewsletterTopic)

/** One key for each topic, or Customer.io would replace their other topics. */
export const topicAttributes = (
  topics: readonly NewsletterTopic[],
  on: boolean,
) =>
  Object.fromEntries(
    topics.map((topic) => [`cio_subscription_preferences.topics.${topic}`, on]),
  )

// Customer.io sends some of them as text.
const isTrue = (value: unknown) => String(value) === 'true'
const isFalse = (value: unknown) => String(value) === 'false'

/** Which of them somebody gets, or undefined if we can't tell. */
function topicsOn(preferences: unknown): NewsletterTopic[] | undefined {
  // Both are on for somebody who never chose, and then nothing is stored.
  if (preferences === undefined) return [...NEWSLETTER_TOPICS]
  try {
    // It's JSON, kept as text.
    const {topics = {}} = JSON.parse(preferences as string)
    return NEWSLETTER_TOPICS.filter((topic) => !isFalse(topics[topic]))
  } catch {
    return undefined
  }
}

// Without the id or the error, which can hold the key.
const cannotTell = (reason: string) =>
  logEvent('warn', 'cio_identify_topics_unknown', {reason})

/**
 * Which newsletter topics to switch off for this person. `wasOn` has those we
 * may put back. It's empty when we can't tell, because we never put more back
 * than there was.
 */
export async function topicsToSwitchOff(id: string): Promise<{
  switchOff: readonly NewsletterTopic[]
  wasOn: NewsletterTopic[]
}> {
  const profile = await cioProfile(id).catch((error) => {
    cannotTell(`status_${error?.response?.status ?? 'none'}`)
    return undefined
  })
  if (!profile) return {switchOff: NEWSLETTER_TOPICS, wasOn: []}

  // They get none of our mails, and their topics count again if they come back.
  if (
    isTrue(profile.unsubscribed) ||
    isTrue(profile.attributes?.unsubscribed)
  ) {
    return {switchOff: [], wasOn: []}
  }

  const wasOn = topicsOn(profile.attributes?.cio_subscription_preferences)
  if (!wasOn) cannotTell('preferences')
  return {switchOff: NEWSLETTER_TOPICS, wasOn: wasOn ?? []}
}
