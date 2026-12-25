const INSTRUCTOR_SLUG_ALIASES: Record<string, string> = {
  hiro: 'hiroko',
  'hiro-nishimura': 'hiroko-nishimura',
  'kassandra-perch': 'kassian-rosner-wren',
  kentcdodds: 'kent-c-dodds',
  'matias-francisco-hernandez-arellano': 'matias-hernandez',
  'ramon-huidobro': 'carmen-huidobro',
}

export const normalizeInstructorSlug = (slug = '') => {
  return INSTRUCTOR_SLUG_ALIASES[slug] ?? slug
}
