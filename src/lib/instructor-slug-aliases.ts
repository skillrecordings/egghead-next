import aliases from '@/data/instructor-slug-aliases.json'

const INSTRUCTOR_SLUG_ALIASES: Record<string, string> = aliases

export const normalizeInstructorSlug = (slug = '') => {
  return Object.prototype.hasOwnProperty.call(INSTRUCTOR_SLUG_ALIASES, slug)
    ? INSTRUCTOR_SLUG_ALIASES[slug]
    : slug
}
