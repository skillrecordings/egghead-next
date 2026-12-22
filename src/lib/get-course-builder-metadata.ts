import * as mysql from 'mysql2/promise'
import {RowDataPacket, Pool} from 'mysql2/promise'
import {getCourseBuilderConnectionOptions} from '@/lib/course-builder-db'

function convertToSerializeForNextResponse(result: any) {
  if (!result) return null

  for (const resultKey in result) {
    if (result[resultKey] instanceof Date) {
      result[resultKey] = result[resultKey].toISOString()
    } else if (
      result[resultKey]?.constructor?.name === 'Decimal' ||
      result[resultKey]?.constructor?.name === 'i'
    ) {
      result[resultKey] = result[resultKey].toNumber()
    } else if (result[resultKey]?.constructor?.name === 'BigInt') {
      result[resultKey] = Number(result[resultKey])
    } else if (result[resultKey] instanceof Object) {
      result[resultKey] = convertToSerializeForNextResponse(result[resultKey])
    }
  }

  return result
}

// Create a connection pool for better performance and resource management
let connectionPool: Pool | null = null

function getConnectionPool(): Pool {
  if (!connectionPool) {
    connectionPool = mysql.createPool({
      ...getCourseBuilderConnectionOptions(),
      waitForConnections: true,
      connectionLimit: 10,
      queueLimit: 0,
    })
  }
  return connectionPool
}

interface ParsedSlug {
  hashFromSlug: string
  originalSlug: string
}

function parseSlugForHash(rawSlug: string | string[]): ParsedSlug {
  if (!rawSlug) {
    throw new Error('Slug is required')
  }

  const slug = String(rawSlug)

  // Course Builder slugs include a "~<id>" suffix (e.g. "...~duu9m").
  // For legacy slugs without "~", do NOT derive a "hash" from the last dash
  // segment. Doing so makes the SQL LIKE queries match unrelated records and
  // causes titles to be overwritten with incorrect content.
  const tildeIndex = slug.lastIndexOf('~')
  if (tildeIndex === -1) {
    return {hashFromSlug: '', originalSlug: slug}
  }

  return {hashFromSlug: slug.substring(tildeIndex + 1), originalSlug: slug}
}

interface VideoResourceWithTranscript {
  fields: {
    transcript?: string
    muxPlaybackId?: string
    muxAssetId?: string
  }
}

const PUBLIC_VIEWABLE_COURSE_BUILDER_LESSON_STATES = [
  'published',
  'approved',
  'flagged',
  'revised',
  'retired',
] as const

// Type for the combined Course Builder lesson data
export type CourseBuilderLessonData = {
  transcript?: string
  description?: string
  title?: string
  // Map Course Builder `fields.github` to lesson `repo_url`
  repo_url?: string
  // MUX asset ID for generating download URLs
  muxAssetId?: string
  // MUX playback ID for streaming/downloading
  muxPlaybackId?: string
  // Download URL for MUX videos
  download_url?: string
  // CB is the source of truth for free/paid; surface only the positive case so
  // a paid CB lesson never overrides a rails free_forever=true (defensive).
  free_forever?: true
}

// Parent course for a given lesson, shaped to match rails' Playlist GraphQL
// fragment so the player sidebar can consume either source interchangeably.
export type CourseBuilderLessonCourse = {
  id: string
  type: 'playlist'
  title: string
  slug: string
  path: string
  square_cover_480_url: string | null
  lessons: Array<{
    slug: string
    type: 'lesson'
    path: string
    title: string
    duration: number | null
    thumb_url: string | null
  }>
}

export type CourseBuilderCourseFields = {
  title?: string | null
  slug?: string | null
  image?: string | null
  description?: string | null
  body?: string | null
  state?: string | null
  visibility?: string | null
  access?: string | null
  postType?: string | null
  eggheadPlaylistId?: number | null
  legacyRailsPlaylistId?: number | null
  freeForever?: boolean | null
  ogImage?: string | null
  [key: string]: unknown
}

export type CourseBuilderCourseMetadata = {
  id: string
  type: string
  createdById: string | null
  createdAt: Date | string
  updatedAt: Date | string
  deletedAt?: Date | string | null
  currentVersionId?: string | null
  organizationId?: string | null
  createdByOrganizationMembershipId?: string | null
  name?: string | null
  image?: string | null
  fields: CourseBuilderCourseFields
}

function parseCourseBuilderCourseFields(
  fields: unknown,
): CourseBuilderCourseFields {
  if (!fields) return {}
  let parsed: unknown = fields
  if (typeof fields === 'string') {
    try {
      parsed = JSON.parse(fields)
    } catch {
      return {}
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {}
  }
  return parsed as CourseBuilderCourseFields
}

function buildCourseMetadataQuery(hasCourseBuilderId: boolean) {
  const lookupClause = hasCourseBuilderId
    ? `(
        cr_course.id = ?
        OR JSON_UNQUOTE(JSON_EXTRACT(cr_course.fields, '$.slug')) = ?
        OR cr_course.id LIKE ?
        OR JSON_UNQUOTE(JSON_EXTRACT(cr_course.fields, '$.slug')) LIKE ?
      )`
    : `(
        cr_course.id = ?
        OR JSON_UNQUOTE(JSON_EXTRACT(cr_course.fields, '$.slug')) = ?
      )`

  return `
    SELECT cr_course.*, egh_user.name, egh_user.image
    FROM egghead_ContentResource cr_course
    LEFT JOIN egghead_User egh_user ON cr_course.createdById = egh_user.id
    WHERE ${lookupClause}
      AND (
        cr_course.type = 'course'
        OR (
          cr_course.type = 'post'
          AND JSON_UNQUOTE(JSON_EXTRACT(cr_course.fields, '$.state')) = 'published'
          AND cr_course.deletedAt IS NULL
          AND JSON_UNQUOTE(JSON_EXTRACT(cr_course.fields, '$.postType')) = 'course'
        )
      )
    LIMIT 1
  `
}

async function fetchCourseBuilderCourseMetadata(
  conn: mysql.PoolConnection,
  slug: string,
): Promise<CourseBuilderCourseMetadata | null> {
  const {hashFromSlug} = parseSlugForHash(slug)
  const hasCourseBuilderId = Boolean(hashFromSlug)
  const sql = buildCourseMetadataQuery(hasCourseBuilderId)
  const params = hasCourseBuilderId
    ? [slug, slug, `%${hashFromSlug}`, `%${hashFromSlug}`]
    : [slug, slug]

  const [courseRows] = await conn.execute<RowDataPacket[]>(sql, params)
  const courseRow = courseRows[0]

  if (!courseRow) {
    return null
  }

  return {
    id: courseRow.id,
    type: courseRow.type,
    createdById: courseRow.createdById ?? null,
    createdAt: new Date(courseRow.createdAt),
    updatedAt: new Date(courseRow.updatedAt),
    deletedAt: courseRow.deletedAt ? new Date(courseRow.deletedAt) : null,
    currentVersionId: courseRow.currentVersionId ?? null,
    organizationId: courseRow.organizationId ?? null,
    createdByOrganizationMembershipId:
      courseRow.createdByOrganizationMembershipId ?? null,
    name: courseRow.name ?? null,
    image: courseRow.image ?? null,
    fields: parseCourseBuilderCourseFields(courseRow.fields),
  }
}

/**
 * Gets combined lesson data (post + video) from the Course Builder database
 * @param slug - The lesson or post slug
 * @returns Promise<CourseBuilderLessonData | null> - The combined lesson data if available, null otherwise
 */
export async function getCourseBuilderLesson(
  slug: string,
): Promise<CourseBuilderLessonData | null> {
  if (!process.env.COURSE_BUILDER_DATABASE_URL) {
    console.warn(
      'COURSE_BUILDER_DATABASE_URL not configured, skipping Course Builder lookup',
    )
    return null
  }

  const {hashFromSlug} = parseSlugForHash(slug)
  let conn

  try {
    const pool = getConnectionPool()
    conn = await pool.getConnection()
    const baseSelect = `
      SELECT
        cr_lesson.*,
        egh_user.name,
        egh_user.image,
        cr_video.fields as video_fields
      FROM egghead_ContentResource cr_lesson
      LEFT JOIN egghead_User egh_user ON cr_lesson.createdById = egh_user.id
      LEFT JOIN egghead_ContentResourceResource crr ON cr_lesson.id = crr.resourceOfId
      LEFT JOIN egghead_ContentResource cr_video ON crr.resourceId = cr_video.id AND cr_video.type = 'videoResource'
    `

    // Only allow loose matching when this is a Course Builder slug with "~<id>".
    // Legacy slugs must use exact matching only.
    const hasCourseBuilderId = Boolean(hashFromSlug)
    const whereClause = hasCourseBuilderId
      ? `
        WHERE (
          cr_lesson.id = ?
          OR JSON_UNQUOTE(JSON_EXTRACT(cr_lesson.fields, '$.slug')) = ?
          OR cr_lesson.id LIKE ?
          OR JSON_UNQUOTE(JSON_EXTRACT(cr_lesson.fields, '$.slug')) LIKE ?
        )
        AND cr_lesson.type IN ('post', 'lesson')
        AND (cr_lesson.type <> 'post' OR (
          JSON_UNQUOTE(JSON_EXTRACT(cr_lesson.fields, '$.state')) = 'published'
          AND cr_lesson.deletedAt IS NULL
        ))
        LIMIT 1
      `
      : `
        WHERE (
          cr_lesson.id = ?
          OR JSON_UNQUOTE(JSON_EXTRACT(cr_lesson.fields, '$.slug')) = ?
        )
        AND cr_lesson.type IN ('post', 'lesson')
        AND (cr_lesson.type <> 'post' OR (
          JSON_UNQUOTE(JSON_EXTRACT(cr_lesson.fields, '$.state')) = 'published'
          AND cr_lesson.deletedAt IS NULL
        ))
        LIMIT 1
      `

    const sql = `${baseSelect} ${whereClause}`
    const params = hasCourseBuilderId
      ? [slug, slug, `%${hashFromSlug}`, `%${hashFromSlug}`]
      : [slug, slug]
    const [lessonRows] = await conn.execute<RowDataPacket[]>(sql, params)

    const lessonRow = lessonRows[0]

    if (!lessonRow) {
      console.log(`No Course Builder lesson found for slug: ${slug}`)
      return null
    }

    // Parse fields if they are JSON strings
    const lessonFields =
      typeof lessonRow.fields === 'string'
        ? JSON.parse(lessonRow.fields)
        : lessonRow.fields

    // Parse video fields if they exist
    const videoFields = lessonRow.video_fields
      ? typeof lessonRow.video_fields === 'string'
        ? JSON.parse(lessonRow.video_fields)
        : lessonRow.video_fields
      : null

    // Build the combined lesson data
    const result: CourseBuilderLessonData = {}

    // Get title from lesson fields
    if (lessonFields?.title) {
      result.title = lessonFields.title
    }

    // Get description from lesson body (the actual content, not SEO description)
    if (lessonFields?.body) {
      result.description = lessonFields.body
    }

    // Get transcript from video resource
    if (videoFields?.transcript) {
      result.transcript = videoFields.transcript
    }

    // Map GitHub repo URL if present on the lesson fields
    if (lessonFields?.github) {
      result.repo_url = lessonFields.github
    }

    // CB owns access state. Only surface the free case so a paid CB record
    // can't downgrade a rails-free lesson.
    if (lessonFields?.access === 'free') {
      result.free_forever = true
    }

    // Extract MUX playback ID and asset ID for MUX videos
    if (videoFields?.muxPlaybackId || videoFields?.muxAssetId) {
      if (videoFields?.muxPlaybackId) {
        result.muxPlaybackId = videoFields.muxPlaybackId
      }
      if (videoFields?.muxAssetId) {
        result.muxAssetId = videoFields.muxAssetId
      }
      // Generate download URL pointing to our API endpoint (relative URL to avoid CORS issues)
      result.download_url = `/api/lessons/${slug}/download`
    }

    if (Object.keys(result).length > 0) {
      console.log(
        `Found Course Builder lesson data for: ${slug}`,
        Object.keys(result).join(', '),
      )
      return result
    }

    console.log(`No Course Builder lesson data found for: ${slug}`)
    return null
  } catch (error) {
    console.error('Error fetching Course Builder post metadata:', error)
    return null
  } finally {
    if (conn) {
      conn.release()
    }
  }
}

/**
 * Gets the full video resource data (including transcript) for a lesson from Course Builder
 * @param slug - The lesson slug
 * @returns Promise<VideoResourceWithTranscript | null> - The video resource if available, null otherwise
 */
export async function getCourseBuilderVideoResource(
  slug: string,
): Promise<VideoResourceWithTranscript | null> {
  if (!process.env.COURSE_BUILDER_DATABASE_URL) {
    console.warn(
      'COURSE_BUILDER_DATABASE_URL not configured, skipping video resource lookup',
    )
    return null
  }

  const {hashFromSlug} = parseSlugForHash(slug)
  let conn

  try {
    const pool = getConnectionPool()
    conn = await pool.getConnection()
    // Get video resource
    const hasCourseBuilderId = Boolean(hashFromSlug)
    const sql = hasCourseBuilderId
      ? `
        SELECT cr_video.fields
        FROM egghead_ContentResource cr_lesson
        JOIN egghead_ContentResourceResource crr ON cr_lesson.id = crr.resourceOfId
        JOIN egghead_ContentResource cr_video ON crr.resourceId = cr_video.id
        WHERE (
          cr_lesson.id = ?
          OR JSON_UNQUOTE(JSON_EXTRACT(cr_lesson.fields, '$.slug')) = ?
          OR cr_lesson.id LIKE ?
          OR JSON_UNQUOTE(JSON_EXTRACT(cr_lesson.fields, '$.slug')) LIKE ?
        )
        AND cr_video.type = 'videoResource'
        AND (cr_lesson.type <> 'post' OR (
          JSON_UNQUOTE(JSON_EXTRACT(cr_lesson.fields, '$.state')) = 'published'
          AND cr_lesson.deletedAt IS NULL
        ))
        LIMIT 1
      `
      : `
        SELECT cr_video.fields
        FROM egghead_ContentResource cr_lesson
        JOIN egghead_ContentResourceResource crr ON cr_lesson.id = crr.resourceOfId
        JOIN egghead_ContentResource cr_video ON crr.resourceId = cr_video.id
        WHERE (
          cr_lesson.id = ?
          OR JSON_UNQUOTE(JSON_EXTRACT(cr_lesson.fields, '$.slug')) = ?
        )
        AND cr_video.type = 'videoResource'
        AND (cr_lesson.type <> 'post' OR (
          JSON_UNQUOTE(JSON_EXTRACT(cr_lesson.fields, '$.state')) = 'published'
          AND cr_lesson.deletedAt IS NULL
        ))
        LIMIT 1
      `
    const params = hasCourseBuilderId
      ? [slug, slug, `%${hashFromSlug}`, `%${hashFromSlug}`]
      : [slug, slug]
    const [videoResourceRows] = await conn.execute<RowDataPacket[]>(sql, params)

    const videoResource = videoResourceRows[0] as VideoResourceWithTranscript

    if (videoResource) {
      console.log(
        `Found Course Builder video resource for lesson: ${slug}`,
        videoResource.fields.transcript
          ? 'with transcript'
          : 'without transcript',
      )
      return videoResource
    }

    console.log(`No Course Builder video resource found for lesson: ${slug}`)
    return null
  } catch (error) {
    console.error('Error fetching Course Builder video resource:', error)
    return null
  } finally {
    if (conn) {
      conn.release()
    }
  }
}

/**
 * Loads course metadata from the Course Builder database
 * @param slug - The course slug
 * @returns Promise<CourseBuilderMetadata | null> - The course metadata if available, null otherwise
 */
export async function loadCourseBuilderCourseMetadata(
  slug: string,
): Promise<CourseBuilderCourseMetadata | null> {
  if (!process.env.COURSE_BUILDER_DATABASE_URL) {
    console.warn(
      'COURSE_BUILDER_DATABASE_URL not configured, skipping Course Builder metadata lookup',
    )
    return null
  }

  let conn

  try {
    const pool = getConnectionPool()
    conn = await pool.getConnection()
    const course = await fetchCourseBuilderCourseMetadata(conn, slug)

    if (!course) {
      console.log(`No Course Builder course found for slug: ${slug}`)
      return null
    }

    console.log(`Found Course Builder course metadata for: ${slug}`)
    return convertToSerializeForNextResponse(course)
  } catch (error) {
    console.error('Error fetching Course Builder course metadata:', error)
    return null
  } finally {
    if (conn) {
      conn.release()
    }
  }
}

/**
 * Gets lesson states from Course Builder for a course
 * Returns a map of lesson slugs to their state
 * @param courseSlug - The course slug
 * @returns Promise<Map<string, string> | null> - Map of lesson slug to state
 */
export async function getCourseBuilderLessonStates(
  courseSlug: string,
): Promise<Map<string, string> | null> {
  if (!process.env.COURSE_BUILDER_DATABASE_URL) {
    console.warn(
      'COURSE_BUILDER_DATABASE_URL not configured, skipping lesson state lookup',
    )
    return null
  }

  const {hashFromSlug} = parseSlugForHash(courseSlug)
  let conn

  try {
    const pool = getConnectionPool()
    conn = await pool.getConnection()

    // Get all lessons for the course
    const hasCourseBuilderId = Boolean(hashFromSlug)
    const sql = hasCourseBuilderId
      ? `
        SELECT
          JSON_UNQUOTE(JSON_EXTRACT(cr_lesson.fields, '$.slug')) AS slug,
          JSON_UNQUOTE(JSON_EXTRACT(cr_lesson.fields, '$.state')) AS state
        FROM egghead_ContentResource cr_course
        JOIN egghead_ContentResourceResource crr ON cr_course.id = crr.resourceOfId
        JOIN egghead_ContentResource cr_lesson ON crr.resourceId = cr_lesson.id
        WHERE (
          cr_course.id = ?
          OR JSON_UNQUOTE(JSON_EXTRACT(cr_course.fields, '$.slug')) = ?
          OR cr_course.id LIKE ?
          OR JSON_UNQUOTE(JSON_EXTRACT(cr_course.fields, '$.slug')) LIKE ?
        )
        AND cr_course.type = 'post'
        AND JSON_UNQUOTE(JSON_EXTRACT(cr_course.fields, '$.state')) = 'published'
        AND cr_course.deletedAt IS NULL
        AND JSON_UNQUOTE(JSON_EXTRACT(cr_course.fields, '$.postType')) = 'course'
        AND cr_lesson.type = 'post'
        AND JSON_UNQUOTE(JSON_EXTRACT(cr_lesson.fields, '$.state')) = 'published'
        AND cr_lesson.deletedAt IS NULL
      `
      : `
        SELECT
          JSON_UNQUOTE(JSON_EXTRACT(cr_lesson.fields, '$.slug')) AS slug,
          JSON_UNQUOTE(JSON_EXTRACT(cr_lesson.fields, '$.state')) AS state
        FROM egghead_ContentResource cr_course
        JOIN egghead_ContentResourceResource crr ON cr_course.id = crr.resourceOfId
        JOIN egghead_ContentResource cr_lesson ON crr.resourceId = cr_lesson.id
        WHERE (
          cr_course.id = ?
          OR JSON_UNQUOTE(JSON_EXTRACT(cr_course.fields, '$.slug')) = ?
        )
        AND cr_course.type = 'post'
        AND JSON_UNQUOTE(JSON_EXTRACT(cr_course.fields, '$.state')) = 'published'
        AND cr_course.deletedAt IS NULL
        AND JSON_UNQUOTE(JSON_EXTRACT(cr_course.fields, '$.postType')) = 'course'
        AND cr_lesson.type = 'post'
        AND JSON_UNQUOTE(JSON_EXTRACT(cr_lesson.fields, '$.state')) = 'published'
        AND cr_lesson.deletedAt IS NULL
      `
    const params = hasCourseBuilderId
      ? [courseSlug, courseSlug, `%${hashFromSlug}`, `%${hashFromSlug}`]
      : [courseSlug, courseSlug]
    const [lessonRows] = await conn.execute<RowDataPacket[]>(sql, params)

    if (lessonRows.length === 0) {
      console.log(
        `No Course Builder lessons found for course slug: ${courseSlug}`,
      )
      return null
    }

    const lessonStateMap = new Map<string, string>()
    for (const row of lessonRows) {
      if (row.slug) {
        lessonStateMap.set(row.slug, row.state || 'draft')
      }
    }

    console.log(
      `Found ${lessonStateMap.size} Course Builder lessons for course: ${courseSlug}`,
    )
    return lessonStateMap
  } catch (error) {
    console.error('Error fetching Course Builder lesson states:', error)
    return null
  } finally {
    if (conn) {
      conn.release()
    }
  }
}

/**
 * Type for Course Builder lesson data
 */
type CourseBuilderLesson = {
  title: string
  slug: string
  type: string
  path: string
  duration: number | null
  state: string | null
}

/**
 * Gets all public published Course Builder course slugs.
 */
export async function getAllCourseBuilderPublicCourseSlugs(): Promise<
  string[]
> {
  if (!process.env.COURSE_BUILDER_DATABASE_URL) {
    console.warn(
      'COURSE_BUILDER_DATABASE_URL not configured, skipping Course Builder course slug lookup',
    )
    return []
  }

  let conn

  try {
    const pool = getConnectionPool()
    conn = await pool.getConnection()

    const [rows] = await conn.execute<RowDataPacket[]>(`
      SELECT DISTINCT slug
      FROM (
        SELECT JSON_UNQUOTE(JSON_EXTRACT(cr_course.fields, '$.slug')) AS slug
        FROM egghead_ContentResource cr_course
        WHERE cr_course.deletedAt IS NULL
          AND cr_course.type = 'course'
          AND JSON_UNQUOTE(JSON_EXTRACT(cr_course.fields, '$.state')) = 'published'
          AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(cr_course.fields, '$.visibility')), 'public') NOT IN ('private', 'unlisted')

        UNION

        SELECT JSON_UNQUOTE(JSON_EXTRACT(cr_course.fields, '$.slug')) AS slug
        FROM egghead_ContentResource cr_course
        WHERE cr_course.deletedAt IS NULL
          AND cr_course.type = 'post'
          AND JSON_UNQUOTE(JSON_EXTRACT(cr_course.fields, '$.postType')) = 'course'
          AND JSON_UNQUOTE(JSON_EXTRACT(cr_course.fields, '$.state')) = 'published'
          AND JSON_UNQUOTE(JSON_EXTRACT(cr_course.fields, '$.visibility')) = 'public'
      ) published_courses
      WHERE slug IS NOT NULL
        AND slug <> ''
        AND slug NOT LIKE 'watch-later-%'
      ORDER BY slug ASC
    `)

    return rows
      .map((row) => (typeof row.slug === 'string' ? row.slug.trim() : ''))
      .filter(Boolean)
  } catch (error) {
    console.error('Error fetching Course Builder public course slugs:', error)
    return []
  } finally {
    if (conn) {
      conn.release()
    }
  }
}

/**
 * Finds the parent course for a lesson slug in Course Builder and returns it
 * shaped to match rails' Playlist GraphQL fragment.
 *
 * Single-query strategy chosen via autoresearch benchmarking (see
 * scripts/bench-cb-course.mjs): p50 ~107ms at the planetscale RTT floor,
 * vs ~255ms for the naive 2-query approach and ~372ms for lesson→parent→siblings.
 */
export async function getCourseBuilderLessonCourse(
  slug: string,
): Promise<CourseBuilderLessonCourse | null> {
  if (!process.env.COURSE_BUILDER_DATABASE_URL) {
    console.warn(
      'COURSE_BUILDER_DATABASE_URL not configured, skipping Course Builder lesson-course lookup',
    )
    return null
  }

  const {hashFromSlug} = parseSlugForHash(slug)
  // Match on id OR JSON slug in both branches so we don't silently miss rows
  // whose id doesn't follow post_/lesson_<hash> conventions but whose
  // fields.slug equals the input.
  const targetMatch = hashFromSlug
    ? {
        clause: `(cr_target.id IN (?, ?, ?) OR JSON_UNQUOTE(JSON_EXTRACT(cr_target.fields, '$.slug')) = ?)`,
        params: [slug, `post_${hashFromSlug}`, `lesson_${hashFromSlug}`, slug],
      }
    : {
        clause: `(cr_target.id = ? OR JSON_UNQUOTE(JSON_EXTRACT(cr_target.fields, '$.slug')) = ?)`,
        params: [slug, slug],
      }

  let conn
  try {
    const pool = getConnectionPool()
    conn = await pool.getConnection()

    const [rows] = await conn.execute<RowDataPacket[]>(
      `
        SELECT
          cr_course.id AS course_id,
          cr_course.fields AS course_fields,
          cr_lesson.id AS lesson_id,
          cr_lesson.fields AS lesson_fields,
          crr.position AS position
        FROM egghead_ContentResourceResource crr
        JOIN egghead_ContentResource cr_lesson ON crr.resourceId = cr_lesson.id
        JOIN egghead_ContentResource cr_course ON crr.resourceOfId = cr_course.id
        WHERE crr.resourceOfId = (
          SELECT cr_course_inner.id
          FROM egghead_ContentResource cr_target
          JOIN egghead_ContentResourceResource crr2 ON cr_target.id = crr2.resourceId
          JOIN egghead_ContentResource cr_course_inner ON crr2.resourceOfId = cr_course_inner.id
          WHERE ${targetMatch.clause}
          AND (cr_target.type <> 'post' OR (
            JSON_UNQUOTE(JSON_EXTRACT(cr_target.fields, '$.state')) = 'published'
            AND cr_target.deletedAt IS NULL
          ))
          AND cr_course_inner.deletedAt IS NULL
          AND (
            cr_course_inner.type = 'course'
            OR (cr_course_inner.type = 'post' AND JSON_UNQUOTE(JSON_EXTRACT(cr_course_inner.fields, '$.postType')) = 'course')
          )
          AND JSON_UNQUOTE(JSON_EXTRACT(cr_course_inner.fields, '$.state')) = 'published'
          AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(cr_course_inner.fields, '$.visibility')), 'public') NOT IN ('private', 'unlisted')
          ORDER BY crr2.position ASC, cr_course_inner.createdAt ASC, cr_course_inner.id ASC
          LIMIT 1
        )
        AND (cr_course.type <> 'post' OR (
          JSON_UNQUOTE(JSON_EXTRACT(cr_course.fields, '$.state')) = 'published'
          AND cr_course.deletedAt IS NULL
        ))
        AND cr_lesson.deletedAt IS NULL
        AND (
          cr_lesson.type = 'lesson'
          OR (cr_lesson.type = 'post' AND JSON_UNQUOTE(JSON_EXTRACT(cr_lesson.fields, '$.postType')) = 'lesson'
            AND JSON_UNQUOTE(JSON_EXTRACT(cr_lesson.fields, '$.state')) = 'published')
        )
        AND JSON_UNQUOTE(JSON_EXTRACT(cr_lesson.fields, '$.state')) IN ('published','approved','flagged','revised','retired')
        ORDER BY crr.position ASC, cr_lesson.createdAt ASC, cr_lesson.id ASC
      `,
      targetMatch.params,
    )

    if (rows.length === 0) return null

    const courseFields = parseCourseBuilderCourseFields(rows[0].course_fields)
    const courseSlug =
      typeof courseFields.slug === 'string' && courseFields.slug.length > 0
        ? courseFields.slug
        : rows[0].course_id

    const lessons = rows.map((row) => {
      const f = parseCourseBuilderCourseFields(row.lesson_fields)
      const lessonSlug =
        typeof f.slug === 'string' && f.slug.length > 0
          ? f.slug
          : String(row.lesson_id ?? '')
      return {
        slug: lessonSlug,
        type: 'lesson' as const,
        path: `/lessons/${lessonSlug}`,
        title: typeof f.title === 'string' ? f.title : 'Untitled',
        duration:
          typeof f.duration === 'number'
            ? f.duration
            : f.duration == null
            ? null
            : Number(f.duration),
        thumb_url: null,
      }
    })

    return {
      id: rows[0].course_id,
      type: 'playlist',
      title:
        typeof courseFields.title === 'string'
          ? courseFields.title
          : 'Untitled',
      slug: courseSlug,
      path: `/courses/${courseSlug}`,
      square_cover_480_url:
        typeof courseFields.image === 'string' &&
        /^(https?:\/\/|\/)/.test(courseFields.image)
          ? courseFields.image
          : null,
      lessons,
    }
  } catch (error) {
    console.error('Error fetching Course Builder lesson course:', error)
    return null
  } finally {
    if (conn) conn.release()
  }
}

/**
 * Gets full lesson data from Course Builder for a course
 * Returns lessons in the order they appear in the course
 * @param courseSlug - The course slug
 * @returns Promise<CourseBuilderLesson[] | null> - Array of lessons if available, null otherwise
 */
export async function getCourseBuilderCourseLessons(
  courseSlug: string,
): Promise<CourseBuilderLesson[] | null> {
  if (!process.env.COURSE_BUILDER_DATABASE_URL) {
    console.warn(
      'COURSE_BUILDER_DATABASE_URL not configured, skipping Course Builder lessons lookup',
    )
    return null
  }

  let conn

  try {
    const pool = getConnectionPool()
    conn = await pool.getConnection()

    const course = await fetchCourseBuilderCourseMetadata(conn, courseSlug)

    if (!course) {
      console.log(`No Course Builder course found for slug: ${courseSlug}`)
      return null
    }

    let lessonRows: RowDataPacket[] = []

    if (course.type === 'course') {
      const [relatedLessonRows] = await conn.execute<RowDataPacket[]>(
        `
          SELECT
            cr_lesson.id,
            cr_lesson.fields,
            crr.position
          FROM egghead_ContentResourceResource crr
          JOIN egghead_ContentResource cr_lesson ON crr.resourceId = cr_lesson.id
          WHERE crr.resourceOfId = ?
            AND cr_lesson.deletedAt IS NULL
            AND (
              cr_lesson.type = 'lesson'
              OR (
                cr_lesson.type = 'post'
                AND JSON_UNQUOTE(JSON_EXTRACT(cr_lesson.fields, '$.state')) = 'published'
                AND cr_lesson.deletedAt IS NULL
                AND JSON_UNQUOTE(JSON_EXTRACT(cr_lesson.fields, '$.postType')) = 'lesson'
              )
            )
            AND JSON_UNQUOTE(JSON_EXTRACT(cr_lesson.fields, '$.state')) IN ('published', 'approved', 'flagged', 'revised', 'retired')
          ORDER BY crr.position ASC, cr_lesson.createdAt ASC, cr_lesson.id ASC
        `,
        [course.id],
      )

      if (relatedLessonRows.length > 0) {
        lessonRows = relatedLessonRows
      } else {
        const legacyRailsPlaylistId = Number(
          course.fields.legacyRailsPlaylistId ?? 0,
        )

        if (!legacyRailsPlaylistId) {
          console.log(
            `Course Builder course ${courseSlug} is missing legacyRailsPlaylistId`,
          )
          return null
        }

        const [legacyLessonRows] = await conn.execute<RowDataPacket[]>(
          `
            SELECT
              cr_lesson.id,
              cr_lesson.fields,
              CAST(
                COALESCE(JSON_UNQUOTE(JSON_EXTRACT(cr_lesson.fields, '$.position')), '0') AS UNSIGNED
              ) AS position
            FROM egghead_ContentResource cr_lesson
            WHERE cr_lesson.deletedAt IS NULL
              AND cr_lesson.type = 'lesson'
              AND JSON_UNQUOTE(JSON_EXTRACT(cr_lesson.fields, '$.state')) IN ('published', 'approved', 'flagged', 'revised', 'retired')
              AND JSON_UNQUOTE(JSON_EXTRACT(cr_lesson.fields, '$.courseId')) = ?
            ORDER BY position ASC, cr_lesson.createdAt ASC, cr_lesson.id ASC
          `,
          [String(legacyRailsPlaylistId)],
        )

        lessonRows = legacyLessonRows
      }
    } else {
      const [relatedLessonRows] = await conn.execute<RowDataPacket[]>(
        `
          SELECT
            cr_lesson.id,
            cr_lesson.fields,
            crr.position
          FROM egghead_ContentResourceResource crr
          JOIN egghead_ContentResource cr_lesson ON crr.resourceId = cr_lesson.id
          WHERE crr.resourceOfId = ?
            AND cr_lesson.deletedAt IS NULL
            AND (
              cr_lesson.type = 'lesson'
              OR (
                cr_lesson.type = 'post'
                AND JSON_UNQUOTE(JSON_EXTRACT(cr_lesson.fields, '$.state')) = 'published'
                AND cr_lesson.deletedAt IS NULL
                AND JSON_UNQUOTE(JSON_EXTRACT(cr_lesson.fields, '$.postType')) = 'lesson'
              )
            )
            AND JSON_UNQUOTE(JSON_EXTRACT(cr_lesson.fields, '$.state')) IN ('published', 'approved', 'flagged', 'revised', 'retired')
          ORDER BY crr.position ASC, cr_lesson.createdAt ASC, cr_lesson.id ASC
        `,
        [course.id],
      )

      lessonRows = relatedLessonRows
    }

    if (lessonRows.length === 0) {
      console.log(
        `No Course Builder lessons found for course slug: ${courseSlug}`,
      )
      return null
    }

    const lessons: CourseBuilderLesson[] = lessonRows.map((row) => {
      const fields = parseCourseBuilderCourseFields(row.fields)

      return {
        title:
          typeof fields.title === 'string' && fields.title.length > 0
            ? fields.title
            : 'Untitled',
        slug:
          typeof fields.slug === 'string' && fields.slug.length > 0
            ? fields.slug
            : row.id,
        type: 'lesson',
        path: `/lessons/${
          typeof fields.slug === 'string' && fields.slug.length > 0
            ? fields.slug
            : row.id
        }`,
        duration:
          typeof fields.duration === 'number'
            ? fields.duration
            : fields.duration == null
            ? null
            : Number(fields.duration),
        state:
          typeof fields.state === 'string' || fields.state == null
            ? fields.state ?? null
            : String(fields.state),
      }
    })

    console.log(
      `Found ${lessons.length} published Course Builder lessons for course: ${courseSlug}`,
    )
    return lessons
  } catch (error) {
    console.error('Error fetching Course Builder course lessons:', error)
    return null
  } finally {
    if (conn) {
      conn.release()
    }
  }
}

// Type for Course Builder case study data
export type CourseBuilderCaseStudy = {
  title: string
  slug: string
  description: string | null
  body: string | null
  summary: string | null
  subtitle: string | null
  coverImage: {url?: string; alt?: string; label?: string} | null
  seo: Record<string, string> | null
  featuredInstructors: Array<{name?: string; image?: any; slug?: any}> | null
  resources: any[] | null
  projects: any[] | null
  publishedAt: string | null
  state: string
  author: {name: string | null; image: string | null} | null
}

/**
 * Gets a single case study from Course Builder by slug
 * @param slug - The case study slug
 * @returns Promise<CourseBuilderCaseStudy | null>
 */
export async function getCourseBuilderCaseStudy(
  slug: string,
): Promise<CourseBuilderCaseStudy | null> {
  if (!process.env.COURSE_BUILDER_DATABASE_URL) {
    console.warn(
      'COURSE_BUILDER_DATABASE_URL not configured, skipping case study lookup',
    )
    return null
  }

  const pool = getConnectionPool()
  let conn

  try {
    conn = await pool.getConnection()
    const [rows] = await conn.execute<RowDataPacket[]>(
      `
      SELECT cr.*, u.name AS author_name, u.image AS author_image
      FROM egghead_ContentResource cr
      LEFT JOIN egghead_User u ON cr.createdById = u.id
      WHERE cr.type = 'post'
        AND JSON_UNQUOTE(JSON_EXTRACT(cr.fields, '$.state')) = 'published'
        AND cr.deletedAt IS NULL
        AND JSON_UNQUOTE(JSON_EXTRACT(cr.fields, '$.postType')) = 'case-study'
        AND (
          cr.id = ?
          OR JSON_UNQUOTE(JSON_EXTRACT(cr.fields, '$.slug')) = ?
        )
      LIMIT 1
      `,
      [slug, slug],
    )

    const row = rows[0]
    if (!row) {
      console.log(`No Course Builder case study found for slug: ${slug}`)
      return null
    }

    const fields =
      typeof row.fields === 'string' ? JSON.parse(row.fields) : row.fields

    console.log(`Found Course Builder case study: ${slug}`)
    return {
      title: fields.title || 'Untitled',
      slug: fields.slug || slug,
      description: fields.description || null,
      body: fields.body || null,
      summary: fields.summary || null,
      subtitle: fields.subtitle || null,
      coverImage: fields.coverImage || null,
      seo: fields.seo || null,
      featuredInstructors: fields.featuredInstructors || null,
      resources: fields.resources || null,
      projects: fields.projects || null,
      publishedAt: fields.publishedAt || null,
      state: fields.state || 'draft',
      author:
        row.author_name || row.author_image
          ? {
              name: (row.author_name as string) ?? null,
              image: (row.author_image as string) ?? null,
            }
          : null,
    }
  } catch (error) {
    console.error('Error fetching Course Builder case study:', error)
    return null
  } finally {
    if (conn) {
      conn.release()
    }
  }
}

/**
 * Gets all published case studies from Course Builder
 * @returns Promise<CourseBuilderCaseStudy[] | null>
 */
export async function getCourseBuilderCaseStudies(): Promise<
  CourseBuilderCaseStudy[] | null
> {
  if (!process.env.COURSE_BUILDER_DATABASE_URL) {
    console.warn(
      'COURSE_BUILDER_DATABASE_URL not configured, skipping case studies lookup',
    )
    return null
  }

  const pool = getConnectionPool()
  let conn

  try {
    conn = await pool.getConnection()
    const [rows] = await conn.execute<RowDataPacket[]>(
      `
      SELECT cr.*
      FROM egghead_ContentResource cr
      WHERE cr.type = 'post'
        AND cr.deletedAt IS NULL
        AND JSON_UNQUOTE(JSON_EXTRACT(cr.fields, '$.postType')) = 'case-study'
        AND JSON_UNQUOTE(JSON_EXTRACT(cr.fields, '$.state')) = 'published'
        AND JSON_UNQUOTE(JSON_EXTRACT(cr.fields, '$.visibility')) = 'public'
      ORDER BY cr.createdAt DESC
      `,
    )

    if (rows.length === 0) {
      console.log('No published case studies found in Course Builder')
      return null
    }

    const caseStudies: CourseBuilderCaseStudy[] = rows.map((row) => {
      const fields =
        typeof row.fields === 'string' ? JSON.parse(row.fields) : row.fields

      return {
        title: fields.title || 'Untitled',
        slug: fields.slug || row.id,
        description: fields.description || null,
        body: fields.body || null,
        summary: fields.summary || null,
        subtitle: fields.subtitle || null,
        coverImage: fields.coverImage || null,
        seo: fields.seo || null,
        featuredInstructors: fields.featuredInstructors || null,
        resources: fields.resources || null,
        projects: fields.projects || null,
        publishedAt: fields.publishedAt || null,
        state: fields.state || 'draft',
        author: null,
      }
    })

    console.log(
      `Found ${caseStudies.length} published case studies in Course Builder`,
    )
    return caseStudies
  } catch (error) {
    console.error('Error fetching Course Builder case studies:', error)
    return null
  } finally {
    if (conn) {
      conn.release()
    }
  }
}
