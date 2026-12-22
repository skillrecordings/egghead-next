import {LessonResource} from '@/types'
import {getGraphQLClient} from '../utils/configured-graphql-client'
import getAccessTokenFromCookie from '../utils/get-access-token-from-cookie'
import {loadLessonComments} from './lesson-comments'
import isEmpty from 'lodash/isEmpty'
import crypto from 'crypto'
import {mergeLessonMetadata} from '@/utils/lesson-metadata'
import {convertUndefinedValuesToNull} from '@/utils/convert-undefined-values-to-null'
import {
  getCourseBuilderLesson,
  getCourseBuilderLessonCourse,
} from '@/lib/get-course-builder-metadata'
import {logEvent, timeEvent, type LogContext} from '@/utils/structured-log'
import {getRedis} from '@/lib/upstash-redis'
import {loadPublicLessonFromRest} from './lesson-rest-metadata'
import {publicLessonRelations} from './lesson-public-relations'

const GRAPHQL_LESSON_MISS_CACHE_PREFIX = 'graphql:lesson:miss'
const GRAPHQL_LESSON_MISS_TTL_SECONDS = 60 * 60 * 6 // 6 hours
export const LESSON_NOT_FOUND_MESSAGE = 'Unable to lookup lesson metadata'

/**
 * True when `loadLesson` threw because neither rails nor Course Builder has
 * the slug. Routes turn this into a 404; any other error is a real failure.
 */
export const isLessonNotFoundError = (error: unknown) =>
  error instanceof Error && error.message.startsWith(LESSON_NOT_FOUND_MESSAGE)

export class LessonMetadataUnavailableError extends Error {
  constructor() {
    super('Lesson metadata sources unavailable')
    this.name = 'LessonMetadataUnavailableError'
  }
}

// Matches the legacy fallback used to coalesce onto collection
// images. Restored here so legacy lessons whose rails collection lacks an
// image don't ship `null` to `next/legacy/image` during prerender.
const DEFAULT_COURSE_IMAGE_URL =
  'https://res.cloudinary.com/dg3gyk0gu/image/upload/v1567198446/og-image-assets/eggo.svg'

const inMemoryGraphqlMisses = new Map<string, number>()

const graphqlLessonMissCacheKey = (slug: string) => {
  const hash = crypto.createHash('sha1').update(slug).digest('hex')
  return `${GRAPHQL_LESSON_MISS_CACHE_PREFIX}:${hash}`
}

const hasFreshInMemoryGraphqlMiss = (slug: string) => {
  const expiresAt = inMemoryGraphqlMisses.get(slug)
  if (!expiresAt) return false
  if (Date.now() >= expiresAt) {
    inMemoryGraphqlMisses.delete(slug)
    return false
  }
  return true
}

const rememberInMemoryGraphqlMiss = (slug: string) => {
  inMemoryGraphqlMisses.set(
    slug,
    Date.now() + GRAPHQL_LESSON_MISS_TTL_SECONDS * 1000,
  )
}

/**
 * HTTP status of a failed GraphQL request. graphql-request's ClientError
 * carries it on `response.status`; its message only says "Code: <status>"
 * when Rails sent no GraphQL `errors`, so the message is a fallback.
 */
export function graphQLErrorStatus(error: unknown): number | undefined {
  const status = (error as any)?.response?.status
  if (typeof status === 'number') return status
  const match =
    error instanceof Error ? error.message.match(/Code: (\d{3})/) : null
  return match ? Number(match[1]) : undefined
}

export const isGraphQL403 = (error: unknown) =>
  graphQLErrorStatus(error) === 403

function isGraphQL404(error: unknown): boolean {
  return graphQLErrorStatus(error) === 404
}

async function isGraphqlLessonMissCached(
  slug: string,
  logContext: LogContext,
): Promise<boolean> {
  if (hasFreshInMemoryGraphqlMiss(slug)) return true

  const redis = getRedis()
  if (!redis) return false

  try {
    const cached = await redis.get<boolean>(graphqlLessonMissCacheKey(slug))
    if (cached) {
      rememberInMemoryGraphqlMiss(slug)
      return true
    }
  } catch {
    logEvent(
      'warn',
      'lesson.loadLessonMetadataFromGraphQL.kv_get_error',
      {slug},
      logContext,
    )
  }

  return false
}

async function cacheGraphqlLessonMiss(slug: string, logContext: LogContext) {
  rememberInMemoryGraphqlMiss(slug)

  const redis = getRedis()
  if (!redis) return

  try {
    await redis.set(graphqlLessonMissCacheKey(slug), true, {
      ex: GRAPHQL_LESSON_MISS_TTL_SECONDS,
    })
  } catch {
    logEvent(
      'warn',
      'lesson.loadLessonMetadataFromGraphQL.kv_set_error',
      {slug},
      logContext,
    )
  }
}

type MetadataFailure = {
  graphql_status: number | null
  rest_status: number | null
  rest_recovered: boolean
}

type LessonMetadataLoadOptions = {
  allowRuntimeCaches?: boolean
  onFailure?: (failure: MetadataFailure) => void
}

export async function loadLessonMetadataFromGraphQL(
  slug: string,
  token?: string,
  logContext: LogContext = {},
  options: LessonMetadataLoadOptions = {},
) {
  const {allowRuntimeCaches = true} = options

  if (
    allowRuntimeCaches &&
    (await isGraphqlLessonMissCached(slug, logContext))
  ) {
    logEvent(
      'info',
      'lesson.loadLessonMetadataFromGraphQL.cache_hit',
      {slug, status: 'miss'},
      logContext,
    )
    return {}
  }

  const graphQLClient = getGraphQLClient(token)
  const start = Date.now()

  try {
    const {lesson: lessonMetadataFromGraphQL} = await graphQLClient.request(
      loadLessonGraphQLQuery,
      {
        slug,
      },
    )

    logEvent(
      'info',
      'lesson.loadLessonMetadataFromGraphQL.graphql',
      {
        slug,
        duration_ms: Date.now() - start,
        ok: true,
      },
      logContext,
    )

    return lessonMetadataFromGraphQL
  } catch (e) {
    if (isGraphQL404(e)) {
      if (allowRuntimeCaches) {
        await cacheGraphqlLessonMiss(slug, logContext)
      }
      logEvent(
        'info',
        'lesson.loadLessonMetadataFromGraphQL.not_found',
        {
          slug,
          duration_ms: Date.now() - start,
          ok: true,
        },
        logContext,
      )
      return {}
    }

    // A failed GraphQL transport is not proof that the lesson is missing.
    // REST has an independent public shell; never cache 403/429/5xx as misses.
    const status = graphQLErrorStatus(e)
    // REST shares Rails' rate limit. A 429 must not fan out to a second
    // request; only forbidden, server and transport failures can use REST.
    const allowRest =
      status === undefined || status === 403 || (status >= 500 && status <= 599)
    const fallback = allowRest
      ? await loadPublicLessonFromRest(slug)
      : {metadata: {}, status: null}
    const failure: MetadataFailure = {
      graphql_status: graphQLErrorStatus(e) ?? null,
      rest_status: fallback.status,
      rest_recovered: 'slug' in fallback.metadata,
    }
    if (options.onFailure) {
      options.onFailure(failure)
    } else {
      logEvent(
        'warn',
        'lesson.loadLessonMetadataFromGraphQL.fallback',
        {slug, duration_ms: Date.now() - start, ...failure},
        logContext,
      )
    }
    return fallback.metadata
  }
}

type LoadLessonOptions = {
  includeComments?: boolean
  allowRuntimeCaches?: boolean
  onMetadataDegraded?: (graphqlStatus: number | null) => void
}

export async function loadLesson(
  slug: string,
  token?: string,
  useAuth?: boolean,
  logContext: LogContext = {},
  options: LoadLessonOptions = {},
): Promise<LessonResource> {
  const startTime = Date.now()
  const {includeComments = true, allowRuntimeCaches = true} = options
  token = useAuth ? token || getAccessTokenFromCookie() : undefined

  let metadataFailure: MetadataFailure | undefined
  let commentsFailure: {status: number | null} | undefined

  const [
    lessonMetadataFromGraphQL,
    comments,
    lessonMetadataFromCourseBuilder,
    courseBuilderCourse,
  ] = await Promise.all([
    /******************************************
     * Primary Lesson Metadata GraphQL Request
     * ****************************************/
    loadLessonMetadataFromGraphQL(slug, token, logContext, {
      allowRuntimeCaches,
      onFailure: (failure) => {
        metadataFailure = failure
      },
    }),

    /**********************************************
     * Load comments from separate GraphQL Request
     * ********************************************/
    // comments are user-generated content that must come from the egghead-rails
    // backend. For static lesson shells we can skip this and hydrate comments on
    // the client instead of blocking ISR on another GraphQL request.
    includeComments
      ? loadLessonComments(slug, token, logContext, {
          onFailure: (error) => {
            commentsFailure = {status: graphQLErrorStatus(error) ?? null}
          },
        })
      : Promise.resolve([]),

    timeEvent(
      'lesson.getCourseBuilderLesson.mysql',
      {slug},
      async () => getCourseBuilderLesson(slug),
      logContext,
    ),

    /****************************************
     * Course Builder parent-course lookup (for the player sidebar).
     * Runs in parallel — when present it overrides the rails collection;
     * when null the rails GraphQL collection passes through unchanged.
     * **************************************/
    timeEvent(
      'lesson.getCourseBuilderLessonCourse.mysql',
      {slug},
      async () => getCourseBuilderLessonCourse(slug),
      logContext,
    ),
  ])

  if (metadataFailure) {
    options.onMetadataDegraded?.(metadataFailure.graphql_status)
  }

  if (metadataFailure || commentsFailure) {
    logEvent(
      'warn',
      'lesson.loadLesson.degraded',
      {
        slug,
        metadata: metadataFailure ?? null,
        comments: commentsFailure ?? null,
        has_coursebuilder: !!lessonMetadataFromCourseBuilder,
      },
      logContext,
    )
  }

  // Only use the CB course when it's structurally sound AND owns the lesson
  // we're loading. Otherwise the rails GraphQL collection passes through.
  const courseBuilderCourseOwnsLesson =
    !!courseBuilderCourse &&
    Array.isArray(courseBuilderCourse.lessons) &&
    courseBuilderCourse.lessons.length > 0 &&
    courseBuilderCourse.lessons.some((l) => l?.slug === slug)

  if (courseBuilderCourse && !courseBuilderCourseOwnsLesson) {
    logEvent(
      'warn',
      'lesson.getCourseBuilderLessonCourse.lesson_not_in_course',
      {
        slug,
        cb_course_slug: courseBuilderCourse.slug,
        cb_course_lesson_count: courseBuilderCourse.lessons?.length ?? 0,
      },
      logContext,
    )
  }

  const lessonMetadataFromCourseBuilderWithCourse =
    courseBuilderCourseOwnsLesson
      ? {
          ...(lessonMetadataFromCourseBuilder ?? {}),
          collection: courseBuilderCourse,
        }
      : lessonMetadataFromCourseBuilder

  /*************************************
   * Merge All Lesson Metadata Together
   * ***********************************/
  // The CB loader returns overrides, not a complete Rails-shaped resource.
  // Supply the public shell identity when Rails is unavailable; otherwise a
  // real CB record would still fail the final slug check. Keep access gated.
  const metadataBase =
    !lessonMetadataFromGraphQL?.slug && lessonMetadataFromCourseBuilder
      ? {
          id: slug,
          slug,
          path: `/lessons/${slug}`,
          title: lessonMetadataFromCourseBuilder.title || slug,
          description: '',
          duration: 0,
          completed: false,
          free_forever: false,
          tags: [],
          primary_tag: null,
          instructor: null,
          collection: null,
          thumb_url: DEFAULT_COURSE_IMAGE_URL,
          published_at: null,
          transcript: null,
          transcript_url: null,
          subtitles_url: null,
          media_url: null,
          hls_url: null,
          dash_url: null,
          download_url: null,
          lesson_view_url: null,
        }
      : lessonMetadataFromGraphQL

  // rails/public shell is the base; CB overrides take highest precedence.
  let lessonMetadata = mergeLessonMetadata(
    metadataBase,
    lessonMetadataFromCourseBuilderWithCourse,
  )

  const metadataIsDegraded =
    !!metadataFailure || !lessonMetadataFromGraphQL?.slug
  if (metadataIsDegraded) {
    // Sanitize relations even if this lesson is free: its course can contain
    // other paid lessons, and no nested object should pass through wholesale.
    lessonMetadata = {
      ...lessonMetadata,
      ...publicLessonRelations(lessonMetadata),
    }
  }

  if (
    metadataIsDegraded &&
    lessonMetadataFromCourseBuilder?.free_forever !== true
  ) {
    // Body and transcript are public by policy, as on Rails, but CB overrides
    // can hold download targets too. Without Rails metadata or positive CB proof
    // of free access, expose only public shell fields, not a spread minus known
    // secrets that can grow new leaks later.
    lessonMetadata = {
      id: lessonMetadata.id,
      slug: lessonMetadata.slug,
      path: lessonMetadata.path,
      title: lessonMetadata.title,
      description: lessonMetadata.description,
      instructor: lessonMetadata.instructor,
      collection: lessonMetadata.collection,
      tags: lessonMetadata.tags,
      primary_tag: lessonMetadata.primary_tag,
      duration: lessonMetadata.duration,
      thumb_url: lessonMetadata.thumb_url,
      icon_url: lessonMetadata.icon_url,
      created_at: lessonMetadata.created_at,
      updated_at: lessonMetadata.updated_at,
      published_at: lessonMetadata.published_at,
      ogImage: lessonMetadata.ogImage,
      completed: false,
      free_forever: false,
      lesson_view_url: null,
    }
  }

  lessonMetadata = convertUndefinedValuesToNull(lessonMetadata)

  // Ensure the collection always has a non-null square_cover_480_url so
  // `next/legacy/image` doesn't choke on `src={null}` during prerender of the
  // player sidebar / course header. Priority: existing merged value (CB or
  // rails) -> rails GraphQL collection's url (defensive in case the merge
  // dropped it) -> eggo fallback that legacy metadata used to coalesce.
  if (
    lessonMetadata.collection &&
    typeof lessonMetadata.collection === 'object'
  ) {
    const collection = lessonMetadata.collection as Record<string, any>
    if (!collection.square_cover_480_url) {
      const railsCollection = (lessonMetadataFromGraphQL as any)?.collection as
        | Record<string, any>
        | undefined
      collection.square_cover_480_url =
        railsCollection?.square_cover_480_url || DEFAULT_COURSE_IMAGE_URL
    }
  }

  // if (!eggheadViewer.is_pro && !lessonMetadata.free_forever) {
  //   delete lessonMetadata.hls_url
  //   delete lessonMetadata.dash_url
  // }

  // if we aren't able to find Lesson metadata at either source, throw an
  // error.
  if (isEmpty(lessonMetadata.slug)) {
    if (metadataFailure && metadataFailure.rest_status !== 404) {
      // Transport/auth/rate-limit failures must not become a cached page 404.
      throw new LessonMetadataUnavailableError()
    }
    throw new Error(`${LESSON_NOT_FOUND_MESSAGE} (slug: ${slug})`)
  }

  logEvent(
    'info',
    'lesson.loadLesson.summary',
    {
      slug,
      duration_ms: Date.now() - startTime,
      has_graphql:
        !metadataFailure && !isEmpty(lessonMetadataFromGraphQL?.slug),
      has_rest: metadataFailure?.rest_recovered ?? false,
      has_coursebuilder: !!lessonMetadataFromCourseBuilder,
      comments_count: comments?.length ?? 0,
      comments_included: includeComments,
      runtime_caches_enabled: allowRuntimeCaches,
    },
    logContext,
  )

  return {...lessonMetadata, comments}
}

/**
 * True only when we know anyone may watch a lesson. A lesson we can't tell about
 * counts as paid.
 */
export const isOpenLesson = (lesson: {
  is_pro_content?: unknown
  free_forever?: unknown
}) => lesson.is_pro_content === false || lesson.free_forever === true

/**
 * Strip what belongs to one viewer from a lesson before it goes into a shared
 * ISR/CDN payload. The page is built without a viewer, so Rails shouldn't send
 * any of it. This makes sure one wrong answer can't be stored for everyone.
 *
 * - `lesson_view_url` and `complete_url`: the player fetches them per viewer
 *   with `loadLessonViewUrl`.
 * - a paid lesson's streams, including a Mux playback id: the page asks
 *   `getLessonbySlug` for its streams. A lesson counts as paid unless we know it
 *   isn't. That's stricter than Rails on purpose: a Pro lesson in a free series
 *   is asked for again too.
 * - a thumbnail on Mux, unless the lesson is open: its address has the playback
 *   id in it. We can't tell which lessons in the course list are open.
 * - a download link, unless it's our own route, which checks membership.
 * - progress: the page asks `progress.forLesson`.
 */
export function toSharedLessonPayload<T extends Record<string, any>>(
  lesson: T,
): T {
  const {complete_url: _completeUrl, ...rest} = lesson
  const shared: Record<string, any> = {...rest, lesson_view_url: null}

  if ('completed' in shared) shared.completed = false
  if (!isOpenLesson(shared)) {
    if (shared.hls_url) shared.hls_url = null
    if (shared.dash_url) shared.dash_url = null
    if (shared.muxPlaybackId) shared.muxPlaybackId = null
    if (isOnMux(shared.thumb_url)) shared.thumb_url = null
  }
  const {download_url} = shared
  const isOurDownload =
    typeof download_url === 'string' && download_url.startsWith('/api/lessons/')
  if (download_url && !isOurDownload) shared.download_url = null
  if (Array.isArray(shared.collection?.lessons)) {
    shared.collection = {
      ...shared.collection,
      lessons: shared.collection.lessons.map((item: Record<string, any>) => ({
        ...item,
        ...(item?.completed && {completed: false}),
        ...(isOnMux(item?.thumb_url) && {thumb_url: null}),
      })),
    }
  }

  return shared as T
}

const isOnMux = (url: unknown) =>
  typeof url === 'string' && /\bmux\.com\b/i.test(url)

const loadLessonViewUrlQuery = /* GraphQL */ `
  query getLessonViewUrl($slug: String!) {
    lesson(slug: $slug) {
      lesson_view_url
    }
  }
`

export type LessonViewUrlOutcome =
  | 'anonymous' // no viewer token; Rails is not called
  | 'granted' // Rails returned a URL
  | 'withheld' // Rails answered but withheld the URL (ability check)
  | 'forbidden' // Rails answered 403 for this viewer
  | 'unauthenticated' // Rails answered 401: expired or revoked token
  | 'error' // anything else: network, 5xx, malformed response

/**
 * Ask Rails, as the viewer, for the lesson's view-tracking URL. Rails' own
 * ability check decides who gets one (signed-in users); anonymous callers get
 * null and nothing is sent to Rails.
 *
 * Every call logs `lesson.loadLessonViewUrl.result` with an `outcome`.
 * Expected refusals (`withheld`, `forbidden`, `unauthenticated`) are
 * info-level; only real
 * failures (`error`) are warn-level, so the error signal stays readable.
 */
export async function loadLessonViewUrl(
  slug: string,
  token?: string,
  logContext: LogContext = {},
): Promise<string | null> {
  const start = Date.now()
  const report = (
    outcome: LessonViewUrlOutcome,
    extra: Record<string, unknown> = {},
  ) =>
    logEvent(
      outcome === 'error' ? 'warn' : 'info',
      'lesson.loadLessonViewUrl.result',
      {slug, outcome, duration_ms: Date.now() - start, ...extra},
      logContext,
    )

  if (!token) {
    report('anonymous')
    return null
  }

  const graphQLClient = getGraphQLClient(token, {
    allowStoredTokenFallback: false,
  })

  try {
    const {lesson} = await graphQLClient.request(loadLessonViewUrlQuery, {
      slug,
    })
    const lessonViewUrl: string | null = lesson?.lesson_view_url ?? null
    report(lessonViewUrl ? 'granted' : 'withheld')
    return lessonViewUrl
  } catch (e) {
    const status = graphQLErrorStatus(e)
    const outcome: LessonViewUrlOutcome =
      status === 403
        ? 'forbidden'
        : status === 401
        ? 'unauthenticated'
        : 'error'
    // The raw ClientError message embeds the whole request; log the status
    // and a short reason only.
    report(outcome, {
      status: status ?? null,
      error_name: e instanceof Error ? e.name : typeof e,
    })
    return null
  }
}

export async function loadAssociatedLessonsByTag(tag: string, token?: string) {
  const graphQLClient = getGraphQLClient(token)

  try {
    const {lessons} = await graphQLClient.request(
      loadAssociatedLessonsByTagQuery,
      {tag},
    )

    return lessons
  } catch (e) {
    throw e
  }
}

const loadAssociatedLessonsByTagQuery = /* GraphQL */ `
  query getAssociatedLessonsByTag($tag: String!) {
    lessons(tag: $tag, per_page: 20) {
      id
      slug
      completed
      title
      description
      duration
      free_forever
      path
    }
  }
`

const loadLessonGraphQLQuery = /* GraphQL */ `
  query getLesson($slug: String!) {
    lesson(slug: $slug) {
      id
      completed
      slug
      title
      description
      duration
      is_pro_content
      free_forever
      path
      transcript
      transcript_url
      subtitles_url
      hls_url
      dash_url
      http_url
      lesson_view_url
      thumb_url
      icon_url
      download_url
      staff_notes_url
      state
      repo_url
      code_url
      primary_tag {
        name
        label
        http_url
        image_url
      }
      created_at
      updated_at
      published_at
      collection {
        ... on Playlist {
          id
          title
          slug
          type
          square_cover_480_url
          path
          lessons {
            slug
            type
            path
            title
            completed
            duration
            thumb_url
          }
        }
        ... on Course {
          id
          title
          slug
          type
          square_cover_480_url
          path
          lessons {
            slug
            type
            path
            title
            completed
            duration
            thumb_url
          }
        }
      }
      tags {
        name
        label
        http_url
        image_url
      }
      instructor {
        full_name
        avatar_64_url
        slug
        twitter
      }
    }
  }
`
