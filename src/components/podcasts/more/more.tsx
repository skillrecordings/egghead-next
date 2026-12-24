import React, {FunctionComponent} from 'react'
import type {PodcastCardResource} from '@/lib/podcasts'
import PodcastCard from '@/components/podcasts/card/card'

type MorePodcastProps = {
  podcasts: PodcastCardResource[]
}

const MorePodcasts: FunctionComponent<
  React.PropsWithChildren<MorePodcastProps>
> = ({podcasts}) => (
  <div className="w-full bg-gray-100 dark:bg-gray-800 -ml-3 sm:-ml-4 lg:-ml-8 sm:p-8 p-3">
    <div className="max-w-4xl mx-auto text-center">
      <h3 className="text-gray-700 dark:text-white mb-10 text-center font-light text-3xl">
        More Podcasts
      </h3>
      <ul className="mb-10 justify-items-center grid gap-4 grid-cols-1 sm:grid-cols-2 md:grid-cols-3">
        {podcasts.map((podcast: PodcastCardResource) => (
          <PodcastCard podcast={podcast} key={podcast.id} />
        ))}
      </ul>
      <a
        href="/q?type=podcast"
        className="rounded-md transition-colors duration-200 bg-white text-gray-700 hover:bg-black hover:text-white inline-block uppercase text-sm p-4 mx-auto"
      >
        Browse All
      </a>
    </div>
  </div>
)

export default MorePodcasts
