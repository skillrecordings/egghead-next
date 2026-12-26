/**
 * Every list name in the unsubscribe links of our mails, also of those sent years
 * ago. People still open them, so a name never goes away.
 *
 * With `oneClick`, opening the link is all it takes to leave the list. For the
 * others the page offers to leave all our mails. Look at the campaigns at
 * Customer.io before you change it.
 */
const LISTS: Record<string, {oneClick: boolean}> = {
  online_presence: {oneClick: true},
  portfolio_foundations: {oneClick: true},
  '2021_holiday': {oneClick: false},
  '2022_eoy': {oneClick: false},
  '2022_fall_flash_sale': {oneClick: false},
  '2023_spring_sale': {oneClick: false},
  '2025_eoy': {oneClick: false},
  '5day_cursor_workshop': {oneClick: false},
  ai_dev_essentials: {oneClick: false},
  course_announcements: {oneClick: false},
  course_completions: {oneClick: false},
  developer_portfolio: {oneClick: false},
  devlog: {oneClick: false},
  'friday-hype': {oneClick: false},
  genai: {oneClick: false},
  instructor: {oneClick: false},
  latest_on_egghead: {oneClick: false},
  learner_surveys: {oneClick: false},
  'lifetime-sale': {oneClick: false},
  live_events: {oneClick: false},
  'member-workshops': {oneClick: false},
  onboarding: {oneClick: false},
  partner_announcements: {oneClick: false},
  'tanstack-table': {oneClick: false},
  thursday: {oneClick: false},
  topical_emails: {oneClick: false},
  unsubscribed_march_flash_sale_2022: {oneClick: false},
}

const FIELD_PREFIX = 'unsubscribed_from_'

/** Undefined for a name we never used. Some mail scanners scramble them. */
export function unsubscribeList(from: string) {
  const name = from.trim().toLowerCase()
  if (!Object.prototype.hasOwnProperty.call(LISTS, name)) return undefined
  return {field: `${FIELD_PREFIX}${name}`, ...LISTS[name]}
}

export function isUnsubscribeListField(field: string) {
  if (!field.startsWith(FIELD_PREFIX)) return false
  return unsubscribeList(field.slice(FIELD_PREFIX.length))?.field === field
}
