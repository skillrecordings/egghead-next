'use client'
import React from 'react'
import MuxPlayer, {type MuxPlayerProps} from '@mux/mux-player-react'
import {GenericErrorBoundary} from '@/components/generic-error-boundary'
import './embed-lesson.css'

export type EmbedLessonResource = {
  slug: string
  title?: string
  muxPlaybackId: string
}

export default function EmbedPlayer({
  initialLesson,
}: {
  initialLesson: EmbedLessonResource
}) {
  const playerProps = {
    id: 'mux-player',
    streamType: 'on-demand',
    defaultHiddenCaptions: true,
    thumbnailTime: 0,
  } as MuxPlayerProps

  return (
    <div className="relative flex aspect-video h-full w-full items-center justify-center">
      <div className="h-full w-full">
        <GenericErrorBoundary>
          <MuxPlayer
            playbackId={initialLesson.muxPlaybackId}
            metadata={{
              video_title: initialLesson?.title,
              video_id: initialLesson?.slug,
            }}
            accentColor="#3b82f6"
            className="h-full w-full"
            {...playerProps}
          />
        </GenericErrorBoundary>
      </div>
    </div>
  )
}
