import * as React from 'react'
import {notFound} from 'next/navigation'
import {
  LessonMetadataUnavailableError,
  isLessonNotFoundError,
  isOpenLesson,
  loadLesson,
} from '@/lib/lessons'
import {getCourseBuilderLesson} from '@/lib/get-course-builder-metadata'
import Embed from './_components/embed-lesson'

export const revalidate = 3600

export async function generateStaticParams() {
  return []
}

type Props = {
  params: Promise<{slug: string}>
}

/**
 * Other sites put this page in an iframe. An open lesson plays there; any other
 * lesson links to its own page, which knows who is watching. Whatever we pass to
 * `Embed` is in the page for everyone, so pass only what the player needs.
 */
export default async function LessonEmbedPage({params}: Props) {
  const {slug} = await params

  // Course Builder may hold the video, but it doesn't mark every open lesson as
  // free. `loadLesson` has Rails' answer and Course Builder's together.
  // The Course Builder lookup answers null when its database is down.
  let railsUnavailable = false
  const [courseBuilderLesson, lesson] = await Promise.all([
    getCourseBuilderLesson(slug),
    loadLesson(
      slug,
      undefined,
      false,
      {},
      {
        includeComments: false,
        allowRuntimeCaches: false,
        // Not called when Rails says the lesson doesn't exist. Anything else,
        // GraphQL errors in a 200 included, may be over in a minute.
        onMetadataDegraded: () => {
          railsUnavailable = true
        },
      },
    ).catch((error: unknown) => {
      // A missing lesson is a 404. Anything else (network, 5xx, DB) still
      // throws so it surfaces as a real error.
      if (isLessonNotFoundError(error)) notFound()
      throw error
    }),
  ])

  if (!lesson) {
    notFound()
  }

  const isOpen = isOpenLesson(lesson)
  // Without Rails, an open lesson can look paid. Throw, so the last good page
  // stays up instead of an hour of links where a video used to play.
  // The cost: a deploy starts with no saved pages, so if Rails is down right
  // after one, embeds that Course Builder doesn't mark free are errors until
  // Rails is back.
  if (!isOpen && railsUnavailable) throw new LessonMetadataUnavailableError()

  const playbackId = isOpen
    ? courseBuilderLesson?.muxPlaybackId ?? getPlaybackId(lesson.hls_url)
    : undefined

  return (
    <div className="h-full w-full">
      {playbackId ? (
        <Embed
          initialLesson={{
            slug: lesson.slug,
            title: lesson.title,
            muxPlaybackId: playbackId,
          }}
        />
      ) : (
        <div className="flex aspect-video h-full w-full flex-col items-center justify-center gap-3 bg-gray-900 p-4 text-center text-white">
          <p>{lesson.title}</p>
          <a
            className="underline"
            href={`/lessons/${encodeURIComponent(lesson.slug)}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            Watch this lesson on egghead
          </a>
        </div>
      )}
    </div>
  )
}

const getPlaybackId = (hlsUrl?: string | null) =>
  hlsUrl?.match(/stream\.mux\.com\/([^/.]+)\.m3u8/i)?.[1]
