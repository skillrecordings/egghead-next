import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {
  QueryClient,
  QueryClientProvider,
  dehydrate,
} from '@tanstack/react-query'
import {
  getCourseToDisplay,
  normalizeCourseForSidebar,
  useAssociatedLessons,
} from './player-sidebar'

jest.mock('@/context/viewer-context', () => ({
  useViewer: () => ({viewer: {id: 1}, loading: false}),
}))
jest.mock('@/app/_trpc/client', () => ({
  trpc: {useContext: () => ({client: {}})},
}))

test('a server render cannot fetch or dehydrate viewer completion into a prebuilt page', () => {
  const client = new QueryClient()
  function Sidebar() {
    const query = useAssociatedLessons('react', 'current')
    return createElement('span', null, query.fetchStatus)
  }
  const html = renderToStaticMarkup(
    createElement(QueryClientProvider, {client}, createElement(Sidebar)),
  )
  expect(html).toBe('<span>idle</span>')
  expect(dehydrate(client).queries).toEqual([])
  client.clear()
})

describe('getCourseToDisplay', () => {
  const initialCourse = {
    slug: 'simplify-react-apps-with-react-hooks',
    lessons: [{slug: 'intro-hooks'}],
  }

  const videoResource = {
    collection: initialCourse,
  } as any

  test('uses initial course lessons before filtered course loads', () => {
    expect(
      getCourseToDisplay({
        collectionIsEmpty: false,
        filteredCourse: null,
        videoResource,
      }),
    ).toEqual(initialCourse)
  })

  test('uses filtered course once it has loaded', () => {
    const filteredCourse = {
      slug: 'simplify-react-apps-with-react-hooks',
      lessons: [{slug: 'published-lesson-only'}],
    }

    expect(
      getCourseToDisplay({
        collectionIsEmpty: false,
        filteredCourse,
        videoResource,
      }),
    ).toEqual(filteredCourse)
  })

  test('returns null for non-collection lessons', () => {
    expect(
      getCourseToDisplay({
        collectionIsEmpty: true,
        filteredCourse: null,
        videoResource: {collection: null} as any,
      }),
    ).toBeNull()
  })
})

describe('normalizeCourseForSidebar', () => {
  test('filters out null sections and falls back to lessons when none are valid', () => {
    const course = {
      sections: [null, null],
      courseBuilderLessons: [],
      lessons: [],
      items: [
        {type: 'lesson', slug: 'intro-hooks'},
        {type: 'playlist', slug: 'nested-module'},
      ],
    }

    expect(normalizeCourseForSidebar(course)).toEqual({
      ...course,
      sections: [],
      lessons: [{type: 'lesson', slug: 'intro-hooks'}],
    })
  })

  test('keeps valid sections for sectioned courses', () => {
    const course = {
      sections: [
        null,
        {
          title: 'Module 1',
          lessons: [{slug: 'intro-hooks'}],
        },
      ],
      lessons: [{slug: 'flat-lesson'}],
    }

    expect(normalizeCourseForSidebar(course)).toEqual({
      ...course,
      sections: [
        {
          title: 'Module 1',
          lessons: [{slug: 'intro-hooks'}],
        },
      ],
    })
  })

  test('drops section shells that have no lessons and falls back to flat lessons', () => {
    const course = {
      sections: [
        {title: 'Lesson pretending to be a section', lessons: []},
        {title: 'Another fake section', lessons: []},
      ],
      lessons: [{slug: 'intro-hooks'}, {slug: 'use-effect'}],
      items: [{type: 'lesson', slug: 'intro-hooks'}],
    }

    expect(normalizeCourseForSidebar(course)).toEqual({
      ...course,
      sections: [],
      lessons: [{slug: 'intro-hooks'}, {slug: 'use-effect'}],
    })
  })
})
