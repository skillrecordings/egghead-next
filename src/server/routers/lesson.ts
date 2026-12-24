import {router, baseProcedure} from '../trpc'
import {z} from 'zod'
import {
  loadAssociatedLessonsByTag,
  loadLesson,
  loadLessonViewUrl,
  graphQLErrorStatus,
} from '@/lib/lessons'
import {logEvent} from '@/utils/structured-log'

export const lessonRouter = router({
  getAssociatedLessonsByTag: baseProcedure
    .input(
      z.object({
        tag: z.string(),
        currentLessonSlug: z.string().optional(),
      }),
    )
    .query(async ({input, ctx}) => {
      const {tag, currentLessonSlug} = input

      const load = async (token?: string) => {
        const lessons = await loadAssociatedLessonsByTag(tag, token)
        return currentLessonSlug
          ? lessons.filter(
              (lesson: {slug: string}) => lesson.slug !== currentLessonSlug,
            )
          : lessons
      }

      if (ctx.userToken) {
        try {
          return await load(ctx.userToken)
        } catch (error) {
          const status = graphQLErrorStatus(error)
          if (status !== 401 && status !== 403) throw error
          logEvent('warn', 'lesson.associated.retry_anonymous', {
            http_status: status,
          })
        }
      }

      try {
        return await load()
      } catch (error) {
        if (graphQLErrorStatus(error) !== 403) throw error
        logEvent('warn', 'lesson.getAssociatedLessonsByTag.403_fallback', {tag})
        return []
      }
    }),
  // Per-viewer view-tracking URL. Kept separate from getLessonbySlug so the
  // lesson payload itself stays shareable.
  //
  // This answer is per user, so it is a *mutation* on purpose: tRPC's
  // httpBatchLink sends mutations as POST in their own batch (it keeps one
  // loader per operation type), so it can never be batched into a GET query
  // response, and POST responses are not stored by the CDN or the browser.
  // The slug is echoed back so the client only attaches a URL to the lesson
  // it was issued for.
  getLessonViewUrl: baseProcedure
    .input(z.object({slug: z.string()}))
    .mutation(async ({input, ctx}) => {
      const lesson_view_url = await loadLessonViewUrl(
        input.slug,
        ctx?.userToken,
        {
          request_id:
            ctx?.req?.headers?.get('x-egghead-request-id') ?? undefined,
          route: '/api/trpc',
          page: 'lesson',
          lesson_slug: input.slug,
        },
      )
      return {slug: input.slug, lesson_view_url}
    }),
  // Asked as the viewer: Rails gives a paid lesson's streams only to someone
  // who may watch it. The tRPC route marks signed-in answers private.
  getLessonbySlug: baseProcedure
    .input(z.object({slug: z.string()}))
    .query(async ({input, ctx}) => {
      const {slug} = input
      const userToken = ctx?.userToken || undefined
      let tokenRefused = false

      const load = async (token?: string) => {
        const lesson = await loadLesson(
          slug,
          token,
          Boolean(token),
          {
            request_id:
              ctx?.req?.headers?.get('x-egghead-request-id') ?? undefined,
            route: '/api/trpc',
            page: 'lesson',
            lesson_slug: slug,
          },
          {
            onMetadataDegraded: (status) => {
              tokenRefused =
                Boolean(token) && (status === 401 || status === 403)
            },
          },
        )
        logEvent('info', 'lesson.trpc.getLessonbySlug.result', {
          lesson_slug: slug,
          has_hls: Boolean((lesson as any)?.hls_url),
          has_dash: Boolean((lesson as any)?.dash_url),
          has_token: Boolean(token),
          ...(userToken && !token && {retried_without_auth: true}),
        })
        // The player gets this one from getLessonViewUrl.
        return {...lesson, lesson_view_url: null} as unknown as typeof lesson
      }

      try {
        const lesson = await load(userToken)
        if (!tokenRefused) return lesson
      } catch (e) {
        if (!tokenRefused) throw e
      }

      // Rails refused the token, so it's stale. What's public still is.
      logEvent('warn', 'lesson.getLessonbySlug.403_fallback', {
        slug,
        user_id: ctx?.userId ?? null,
      })
      return load()
    }),
})
