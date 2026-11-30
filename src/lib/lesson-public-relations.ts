import {z} from 'zod'

// A free current lesson does not establish access to other lessons in its
// course. All nested degraded metadata has its own public-only boundary.
const publicCourseLesson = z.object({
  id: z.union([z.string(), z.number()]).optional(),
  slug: z.string(),
  title: z.string(),
  duration: z.number().nullish(),
  type: z.string().optional(),
  path: z.string().optional(),
  thumb_url: z.string().nullish(),
})
const publicCollection = z.object({
  id: z.union([z.string(), z.number()]).optional(),
  slug: z.string(),
  title: z.string(),
  type: z.string().optional(),
  path: z.string().optional(),
  square_cover_480_url: z.string().nullish(),
  lessons: z.array(publicCourseLesson).optional(),
})
const publicInstructor = z.object({
  full_name: z.string(),
  slug: z.string(),
  avatar_64_url: z.string().nullish(),
  twitter: z.string().nullish(),
})
const publicTag = z.object({
  name: z.string(),
  label: z.string(),
  http_url: z.string().nullish(),
  image_url: z.string().nullish(),
})

function parsePublic<T extends z.ZodTypeAny>(
  schema: T,
  value: unknown,
): z.output<T> | null {
  const parsed = schema.safeParse(value)
  return parsed.success ? parsed.data : null
}

export function publicLessonRelations(metadata: {
  collection?: unknown
  instructor?: unknown
  tags?: unknown
  primary_tag?: unknown
}) {
  return {
    collection: parsePublic(publicCollection, metadata.collection),
    instructor: parsePublic(publicInstructor, metadata.instructor),
    tags: parsePublic(z.array(publicTag), metadata.tags) ?? [],
    primary_tag: parsePublic(publicTag, metadata.primary_tag),
  }
}
