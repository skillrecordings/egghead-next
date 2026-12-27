import {cioProfile, type CioProfile} from '@/utils/cio/cio-profile'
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

type Choices = {
  topics: Record<string, unknown>
  channels: Record<string, unknown>
}

/** What somebody chose at Customer.io, or undefined if we can't tell. */
function choicesOf(profile: CioProfile | undefined): Choices | undefined {
  const stored = profile?.attributes?.cio_subscription_preferences
  // Nothing is stored for somebody who never chose, and then everything is on.
  if (stored === undefined) return {topics: {}, channels: {}}
  try {
    // It's JSON, kept as text.
    const {topics, channels} = JSON.parse(stored as string)
    return {topics: topics ?? {}, channels: channels ?? {}}
  } catch {
    return undefined
  }
}

/**
 * The unsubscribe button of Gmail and other mail apps switches off only this.
 * `unsubscribed` stays false, and Customer.io sends them no email.
 */
const isEmailOff = (choices?: Choices) => isFalse(choices?.channels.email)

const hasLeft = (profile?: CioProfile) =>
  isTrue(profile?.unsubscribed) || isTrue(profile?.attributes?.unsubscribed)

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
  if (hasLeft(profile)) return {switchOff: [], wasOn: []}

  const choices = choicesOf(profile)
  if (!choices) cannotTell('preferences')
  return {
    switchOff: NEWSLETTER_TOPICS,
    wasOn:
      choices && !isEmailOff(choices)
        ? NEWSLETTER_TOPICS.filter((topic) => !isFalse(choices.topics[topic]))
        : [],
  }
}

/** Then switching a list or a topic back on brings no mail. False if we can't tell. */
export async function getsNoEmail(id: string) {
  const profile = await cioProfile(id).catch(() => undefined)
  return hasLeft(profile) || isEmailOff(choicesOf(profile))
}
