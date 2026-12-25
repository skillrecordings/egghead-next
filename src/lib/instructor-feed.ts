import {normalizeInstructorSlug} from './instructor-slug-aliases'
import {pgQuery} from '@/db'
import Typesense from 'typesense'
import {Feed} from 'feed'
import removeMarkdown from 'remove-markdown'
import {TYPESENSE_COLLECTION_NAME} from '@/utils/typesense'
import {getTypesenseNodes} from '@/utils/typesense-host'
import {logEvent} from '@/utils/structured-log'

export async function getInstructorFeed(slug: string) {
  if (typeof slug !== 'string' || !slug || /[^a-z0-9-]/.test(slug)) {
    logEvent('warn', 'instructor.feed.invalid_slug', {})
    return null
  }
  // Feed readers keep old addresses for years.
  const canonicalSlug = normalizeInstructorSlug(slug)
  const siteURL = 'https://egghead.io'
  const date = new Date()

  const instructorResources = await pgQuery(
    `
      SELECT
        first_name,
        last_name,
        slug
      FROM instructors
      WHERE slug = $1
    `,
    [canonicalSlug],
  )

  const instructor = instructorResources.rows[0]

  if (!instructor) {
    return null
  }

  const typesensePort = Number(process.env.NEXT_PUBLIC_TYPESENSE_PORT) || 443

  let client = new Typesense.Client({
    nearestNode: {
      host: process.env.NEXT_PUBLIC_TYPESENSE_HOST!,
      port: typesensePort,
      protocol: 'https',
    },
    nodes: getTypesenseNodes(typesensePort),
    // The search-only key. The feed never writes.
    apiKey: process.env.NEXT_PUBLIC_TYPESENSE_API_KEY!,
    connectionTimeoutSeconds: 2,
  })

  const stuff = await client
    .collections(TYPESENSE_COLLECTION_NAME)
    .documents()
    .search({
      q: '',
      query_by: 'title,description,_tags,instructor_name,contributors',
      filter_by: `instructor.slug:=${canonicalSlug}`,
      sort_by: 'published_at_timestamp:desc',
      per_page: 100,
    })

  const allPosts = stuff.hits || []

  // Public feed: never publish the instructor's email address (sec-20261201-002).
  const author = {
    name: `${instructor.first_name} ${instructor.last_name}'s egghead.io Feed`,
    link: `https://egghead.io/q/resources-by-${instructor.slug}`,
  }
  const feed = new Feed({
    title: `${instructor.first_name} ${instructor.last_name}'s egghead.io Feed`,
    description: '',
    id: siteURL || 'ds',
    link: siteURL,
    image: `${siteURL}/logo.svg`,
    favicon: `${siteURL}/favicon.png`,
    copyright: `All rights reserved ${date.getFullYear()}, egghead.io & ${
      instructor.first_name
    } ${instructor.last_name}`,
    updated: date,
    generator: 'Feed for Node.js',
    feedLinks: {
      rss2: `${siteURL}/i/${instructor.slug}/rss.xml`,
      json: `${siteURL}/i/${instructor.slug}/feed.json`,
      atom: `${siteURL}/i/${instructor.slug}/atom.xml`,
    },
    author,
  })

  allPosts.map(async ({document: post}: any) => {
    const url = `${siteURL}${post.path}`
    return feed.addItem({
      title: post.title,
      id: url,
      link: url,
      description: removeMarkdown(post.summary),
      content: removeMarkdown(post.description),
      author: [author],
      contributor: [author],
      date: new Date(
        Number(post.updated_at_timestamp) < 17256758682
          ? Number(post.published_at_timestamp * 1000)
          : Number(post.published_at_timestamp),
      ),
    })
  })

  return feed
}
