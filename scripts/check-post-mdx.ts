/**
 * Read-only scan: does every published post body serialize as MDX?
 *
 * Reads published, non-deleted posts from Course Builder and runs each body
 * through the same `serializeMDX` call `src/pages/[post].tsx` makes, with the
 * remote Shiki highlighter off (it needs network and a token). It also tries
 * the page's fallback, the body with `<` neutralized, so you can see which
 * failures readers see as plain text and which as an empty body.
 *
 * Only SELECTs. Point it at a read-only URL:
 *
 *   COURSE_BUILDER_DATABASE_URL='mysql://…' \
 *     pnpm exec ts-node --transpile-only -O '{"module":"commonjs"}' \
 *     scripts/check-post-mdx.ts
 *
 * Output: one tab-separated line per failure (slug, id, fallback, first error
 * line), then a total. Exits 1 when any post fails, 0 when all pass, 2 when
 * the scan itself could not run.
 */
import {createPool, type RowDataPacket} from 'mysql2/promise'
import {getCourseBuilderConnectionOptions} from '../src/lib/course-builder-db'
import serializeMDX from '../src/markdown/serialize-mdx'

type PostRow = RowDataPacket & {
  id: string
  slug: string | null
  body: string | null
}

type Failure = {
  id: string
  slug: string
  error: string
  fallback: 'neutralized' | 'empty'
}

// next-mdx-remote prefixes every compile error with a generic header line;
// skip it so the line we print says what is actually wrong.
const MDX_REMOTE_HEADER = /^\[next-mdx-remote\] error compiling MDX:?$/

const firstLine = (error: unknown) => {
  const message = error instanceof Error ? error.message : String(error)
  return (
    message
      .split('\n')
      .map((line) => line.trim())
      .find((line) => line && !MDX_REMOTE_HEADER.test(line)) ?? '(no message)'
  )
}

// Same options as [post].tsx minus syntaxHighlighterOptions, which turns the
// remote Shiki plugin off while keeping the rehype-raw parse path.
const serialize = (body: string) =>
  serializeMDX(body, {useShikiTwoslash: true})

export async function scanPosts(rows: PostRow[]) {
  const failures: Failure[] = []
  for (const row of rows) {
    const body = row.body ?? ''
    try {
      await serialize(body)
    } catch (error) {
      let fallback: Failure['fallback'] = 'neutralized'
      try {
        await serialize(body.replace(/</g, '&lt;'))
      } catch {
        fallback = 'empty'
      }
      failures.push({
        id: row.id,
        slug: row.slug ?? '(no slug)',
        error: firstLine(error),
        fallback,
      })
    }
  }
  return failures
}

async function loadPublishedPosts() {
  const pool = createPool({
    ...getCourseBuilderConnectionOptions(),
    connectionLimit: 1,
  })
  try {
    const [rows] = await pool.query<PostRow[]>(`
      SELECT
        id,
        JSON_UNQUOTE(JSON_EXTRACT(fields, '$.slug')) AS slug,
        JSON_UNQUOTE(JSON_EXTRACT(fields, '$.body')) AS body
      FROM egghead_ContentResource
      WHERE type = 'post'
        AND deletedAt IS NULL
        AND JSON_UNQUOTE(JSON_EXTRACT(fields, '$.state')) = 'published'
      ORDER BY id
    `)
    return rows
  } finally {
    await pool.end()
  }
}

async function main() {
  const rows = await loadPublishedPosts()
  const failures = await scanPosts(rows)

  for (const f of failures) {
    console.log([f.slug, f.id, f.fallback, f.error].join('\t'))
  }

  const emptyCount = failures.filter((f) => f.fallback === 'empty').length
  console.log(
    `\nscanned ${rows.length} published posts: ${failures.length} failed first serialize ` +
      `(${failures.length - emptyCount} render with neutralized '<', ${emptyCount} render empty)`,
  )
  process.exitCode = failures.length > 0 ? 1 : 0
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`check-post-mdx: ${firstLine(error)}`)
    process.exitCode = 2
  })
}
