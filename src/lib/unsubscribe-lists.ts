/**
 * What opening an unsubscribe link does:
 * - `list`: leaves that list.
 * - `newsletters`: stops our newsletters and announcements.
 * - `ask`: the page offers to leave all our mails.
 */
type Leaves = 'list' | 'newsletters' | 'ask'

/**
 * Every list name in the unsubscribe links of our mails, also of those sent years
 * ago. People still open them, so a name never goes away.
 *
 * Look at the campaigns at Customer.io before you change what one does.
 */
const LISTS: Record<string, Leaves> = {
  online_presence: 'list',
  portfolio_foundations: 'list',
  '2021_holiday': 'newsletters',
  '2022_eoy': 'newsletters',
  '2022_fall_flash_sale': 'newsletters',
  '2023_spring_sale': 'newsletters',
  '2025_eoy': 'newsletters',
  ai_dev_essentials: 'newsletters',
  course_announcements: 'newsletters',
  developer_portfolio: 'newsletters',
  devlog: 'newsletters',
  'friday-hype': 'newsletters',
  genai: 'newsletters',
  instructor: 'newsletters',
  latest_on_egghead: 'newsletters',
  learner_surveys: 'newsletters',
  'lifetime-sale': 'newsletters',
  live_events: 'newsletters',
  'member-workshops': 'newsletters',
  partner_announcements: 'newsletters',
  'tanstack-table': 'newsletters',
  thursday: 'newsletters',
  topical_emails: 'newsletters',
  unsubscribed_march_flash_sale_2022: 'newsletters',
  '5day_cursor_workshop': 'ask',
  course_completions: 'ask',
  onboarding: 'ask',
}

const OTHER_NAMES: Record<string, string> = {
  unsubscribe_onboarding: 'onboarding',
}

const FIELD_PREFIX = 'unsubscribed_from_'

const has = (names: object, name: string) =>
  Object.prototype.hasOwnProperty.call(names, name)

const clean = (from: string) => from.trim().toLowerCase()

export const isEverything = (from: string) =>
  ['all', 'all-email'].includes(clean(from))

/** Undefined for a name we never used. Some mail scanners scramble them. */
export function unsubscribeList(from: string) {
  let name = clean(from)
  if (has(OTHER_NAMES, name)) name = OTHER_NAMES[name]
  if (!has(LISTS, name)) return undefined
  return {name, field: `${FIELD_PREFIX}${name}`, leaves: LISTS[name]}
}

/** The list that a Customer.io field belongs to. */
export function listOfField(field: string) {
  if (!field.startsWith(FIELD_PREFIX)) return undefined
  const list = unsubscribeList(field.slice(FIELD_PREFIX.length))
  return list?.field === field ? list : undefined
}
