import * as React from 'react'
import {useEggheadPlayerPrefs} from '../EggheadPlayer/use-egghead-player'
import {Tab, TabList, TabPanel, TabPanels, Tabs} from '@reach/tabs'
import {isEmpty} from 'lodash'
import CollectionLessonsList from '@/components/pages/lessons/collection-lessons-list'
import {VideoResource} from '@/types'
import {track} from '@/utils/analytics'
import Link from '@/components/link'
import Image from 'next/legacy/image'
import {GenericErrorBoundary} from '../generic-error-boundary'
import {trpc} from '@/app/_trpc/client'
import {useQuery} from '@tanstack/react-query'
import {useViewer} from '@/context/viewer-context'

const notesEnabled = process.env.NEXT_PUBLIC_NOTES_ENABLED === 'true'

const PlayerSidebar: React.FC<
  React.PropsWithChildren<{
    videoResource: VideoResource
    lessonView?: any
    onAddNote?: any
    relatedResources?: any
  }>
> = ({videoResource, lessonView, relatedResources}) => {
  const {setPlayerPrefs, getPlayerPrefs} = useEggheadPlayerPrefs()
  const {activeSidebarTab} = getPlayerPrefs()
  const videoResourceHasCollection = !isEmpty(videoResource.collection)
  const hasRelatedResources = !isEmpty(relatedResources)
  return (
    <GenericErrorBoundary>
      <div className="relative h-full">
        <Tabs
          index={activeSidebarTab || 0}
          onChange={(tabIndex) => setPlayerPrefs({activeSidebarTab: tabIndex})}
          className="top-0 left-0 flex flex-col w-full h-full text-gray-900 bg-gray-100 shadow-sm lg:absolute dark:bg-gray-1000 dark:text-white"
        >
          {notesEnabled && (
            <TabList className="relative z-[1] flex-shrink-0">
              {videoResourceHasCollection && <Tab>Lessons</Tab>}
            </TabList>
          )}
          <TabPanels className="relative flex-grow">
            <TabPanel className="inset-0 lg:absolute">
              <LessonListTab
                videoResource={videoResource}
                lessonView={lessonView}
                onActiveTab={activeSidebarTab === 0}
              />
            </TabPanel>
            {hasRelatedResources && !videoResourceHasCollection && (
              <div className="flex flex-col w-full space-y-3">
                <h3 className="mt-4 font-semibold text-center text-md md:text-lg">
                  {relatedResources.headline}
                </h3>
                {relatedResources.linksTo.map((content: any) => {
                  return (
                    <Link
                      href={
                        content.slug ? `/${content.type}s/${content.slug}` : '#'
                      }
                      onClick={() => {
                        track('clicked cta content', {
                          from: videoResource.slug,
                          [content.type]: content.slug,
                          location: 'sidebar',
                        })
                      }}
                      className="flex items-center px-3 py-2 ml-4 space-x-2 transition-colors duration-200 ease-in-out hover:underline"
                    >
                      <div className="relative flex-shrink-0 w-12 h-12 ">
                        {content.imageUrl && (
                          <Image
                            src={content.imageUrl}
                            alt={`illustration of ${content.title} course`}
                            width="64"
                            height="64"
                            layout="fill"
                          />
                        )}
                      </div>
                      <div className="relative font-bold">{content.title}</div>
                    </Link>
                  )
                })}
              </div>
            )}
          </TabPanels>
        </Tabs>
      </div>
    </GenericErrorBoundary>
  )
}

export function getCourseToDisplay({
  collectionIsEmpty,
  filteredCourse,
  videoResource,
}: {
  collectionIsEmpty: boolean
  filteredCourse: any
  videoResource: VideoResource
}) {
  if (collectionIsEmpty) return null

  return filteredCourse ?? videoResource.collection
}

export function normalizeCourseForSidebar(fullCourse: any) {
  const sections = (fullCourse?.sections ?? []).filter(
    (section: any) =>
      section && Array.isArray(section.lessons) && section.lessons.length > 0,
  )

  if (sections.length > 0) {
    return {
      ...fullCourse,
      sections,
    }
  }

  return {
    ...fullCourse,
    sections: [],
    lessons:
      fullCourse?.courseBuilderLessons &&
      fullCourse.courseBuilderLessons.length > 0
        ? fullCourse.courseBuilderLessons
        : fullCourse?.lessons && fullCourse.lessons.length > 0
        ? fullCourse.lessons
        : fullCourse?.items?.filter((item: any) =>
            ['lesson', 'talk'].includes(item.type),
          ) || [],
  }
}

// Completion belongs to one viewer. Partition the local query cache without
// putting a viewer identifier in the request or prefetching it at build time.
export function useAssociatedLessons(
  tag: string | undefined,
  currentLessonSlug: string,
) {
  const {viewer, loading} = useViewer()
  const {client} = trpc.useContext()
  return useQuery({
    queryKey: ['associatedLessons', tag, currentLessonSlug, viewer?.id ?? null],
    enabled: typeof window !== 'undefined' && !loading && Boolean(tag),
    queryFn: () =>
      client.lesson.getAssociatedLessonsByTag.query({
        tag: tag!,
        currentLessonSlug,
      }),
    cacheTime: 0,
  })
}

const LessonListTab: React.FC<
  React.PropsWithChildren<{
    videoResource: VideoResource
    lessonView?: any
    onActiveTab: boolean
  }>
> = ({videoResource, lessonView, onActiveTab}) => {
  const collectionIsEmpty: boolean = isEmpty(videoResource.collection)
  const [filteredCourse, setFilteredCourse] = React.useState<any>(null)

  // accounts for data coming from multiple metadata sources. Sometimes there will be an array of tags instead of a single primary tag
  const primaryTag = videoResource.primary_tag
    ? videoResource.primary_tag
    : videoResource.tags
    ? videoResource.tags[0]
    : null

  const {data: lessonsFromTag} = useAssociatedLessons(
    collectionIsEmpty ? primaryTag?.name : undefined,
    videoResource.slug,
  )

  // Memoize the callback to prevent infinite loops
  const handleCourseLoaded = React.useCallback((fullCourse: any) => {
    setFilteredCourse(fullCourse)
  }, [])

  // For collection lessons, show the initial course lessons immediately and replace
  // them with the filtered course once it loads to avoid a blank sidebar on first render.
  // For non-collection lessons, the sidebar uses lessonsFromTag instead.
  const courseToDisplay = getCourseToDisplay({
    collectionIsEmpty,
    filteredCourse,
    videoResource,
  })

  return !collectionIsEmpty || lessonsFromTag ? (
    <div className="w-full h-full bg-gray-100 dark:bg-gray-1000">
      <div className="flex flex-col h-full">
        {!collectionIsEmpty && (
          <div className="flex-shrink-0 p-4 border-gray-100 sm:border-b dark:border-gray-800">
            <CourseHeader
              course={videoResource.collection}
              currentLessonSlug={videoResource.slug}
              onCourseLoaded={handleCourseLoaded}
            />
          </div>
        )}
        {collectionIsEmpty && primaryTag?.name && (
          <div className="flex-shrink-0 p-4 border-gray-100 sm:border-b dark:border-gray-800">
            <TagHeader
              tag={primaryTag}
              currentLessonSlug={videoResource.slug}
            />
          </div>
        )}
        <div className="flex-grow overflow-hidden">
          <CollectionLessonsList
            course={courseToDisplay}
            currentLessonSlug={videoResource.slug}
            progress={lessonView?.collection_progress}
            lessons={lessonsFromTag}
            onActiveTab={onActiveTab}
          />
        </div>
      </div>
    </div>
  ) : null
}

const CourseHeader: React.FunctionComponent<
  React.PropsWithChildren<{
    course: {
      title: string
      square_cover_480_url: string
      slug: string
      path: string
    }
    currentLessonSlug: string
    onCourseLoaded?: (fullCourse: any) => void
  }>
> = ({course, currentLessonSlug, onCourseLoaded}) => {
  const {data: fullCourse} = trpc.course.getCourse.useQuery({
    slug: course.slug,
  })

  React.useEffect(() => {
    if (fullCourse && onCourseLoaded) {
      onCourseLoaded(normalizeCourseForSidebar(fullCourse))
    }
    // Only depend on fullCourse, not onCourseLoaded (which is memoized)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fullCourse])
  const courseImageSrc =
    fullCourse?.square_cover_480_url || course.square_cover_480_url
  return course ? (
    <div className="flex items-center">
      <div className="relative flex-shrink-0 block w-12 h-12 lg:w-16 lg:h-16 xl:w-20 xl:h-20">
        {courseImageSrc && (
          <Image
            src={courseImageSrc}
            alt={`illustration for ${course.title}`}
            layout="fill"
          />
        )}
      </div>
      <div className="ml-2 lg:ml-4">
        <span className="mb-px text-xs font-semibold text-gray-700 uppercase dark:text-gray-100">
          Course
        </span>
        <Link
          href={course.path}
          onClick={() => {
            track(`clicked open course`, {
              lesson: currentLessonSlug,
            })
          }}
          className="hover:underline"
        >
          <h2 className="font-bold leading-tighter 2xl:text-lg">
            {course.title}
          </h2>
        </Link>
      </div>
    </div>
  ) : null
}

const TagHeader: React.FunctionComponent<
  React.PropsWithChildren<{
    tag: {
      name: string
      label: string
      http_url: string
      image_url: string
    }
    currentLessonSlug: string
  }>
> = ({tag, currentLessonSlug}) => {
  return tag ? (
    <div className="flex items-center">
      <div className="relative flex-shrink-0 block w-12 h-12 lg:w-16 lg:h-16 xl:w-20 xl:h-20">
        {tag.image_url && (
          <Image
            src={tag.image_url}
            alt={`illustration for ${tag.name}`}
            layout="fill"
          />
        )}
      </div>
      <div className="ml-2 lg:ml-4">
        <span className="mb-px text-xs font-semibold text-gray-700 uppercase dark:text-gray-100">
          Tag
        </span>
        <Link
          href={`/q/${tag.name}`}
          onClick={() => {
            track(`clicked open tag`, {
              lesson: currentLessonSlug,
            })
          }}
          className="hover:underline"
        >
          <h2 className="font-bold leading-tighter 2xl:text-lg">
            Lessons Related to {tag.label}
          </h2>
        </Link>
      </div>
    </div>
  ) : null
}

export default PlayerSidebar
