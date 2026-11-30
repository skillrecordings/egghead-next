import {z} from 'zod'

// REST is a public-shell fallback, not another way to obtain viewer-gated
// text, media, downloads or view-tracking URLs. Strip every unlisted field.
const publicTag = z.object({
  name: z.string(),
  label: z.string(),
  http_url: z.string().nullish(),
  image_url: z.string().nullish(),
})
const publicLesson = z.object({
  id: z.union([z.number(), z.string()]),
  slug: z.string().min(1),
  title: z.string().min(1),
  summary: z.string().nullish(),
  duration: z.number().nullish(),
  free_forever: z.boolean().optional(),
  state: z.string().optional(),
  published_at: z.string().nullish(),
  icon_url: z.string().nullish(),
  tags: z.array(publicTag).optional(),
  primary_tag: publicTag.nullish(),
  instructor: z
    .object({
      full_name: z.string(),
      slug: z.string(),
      avatar_64_url: z.string().nullish(),
      twitter: z.string().nullish(),
    })
    .nullish(),
})

export const LESSON_REST_TIMEOUT_MS = 5000

export async function loadPublicLessonFromRest(slug: string) {
  // pending -> received/aborted -> parsed/degraded; always clear the timer.
  // Bound both receiving headers and consuming the JSON body during builds.
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), LESSON_REST_TIMEOUT_MS)
  try {
    const response = await fetch(
      `${
        process.env.NEXT_PUBLIC_AUTH_DOMAIN
      }/api/v1/lessons/${encodeURIComponent(slug)}`,
      // Never forward a viewer token or cookies to the public fallback.
      {credentials: 'omit', signal: controller.signal},
    )
    if (!response.ok) return {metadata: {}, status: response.status}
    const parsed = publicLesson.safeParse(await response.json())
    if (!parsed.success) return {metadata: {}, status: response.status}
    const {summary, ...lesson} = parsed.data
    return {
      status: response.status,
      metadata: {
        ...lesson,
        description: summary ?? '',
        path: `/lessons/${lesson.slug}`,
        thumb_url: lesson.icon_url ?? null,
        duration: lesson.duration ?? 0,
        tags: lesson.tags ?? [],
        completed: false,
        collection: null,
        transcript: null,
        transcript_url: null,
        subtitles_url: null,
        hls_url: null,
        dash_url: null,
        download_url: null,
        lesson_view_url: null,
      },
    }
  } catch {
    return {metadata: {}, status: null}
  } finally {
    clearTimeout(timeout)
  }
}
