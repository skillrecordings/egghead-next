/** @jest-environment jsdom */
import React from 'react'
import {QueryClient, QueryClientProvider} from '@tanstack/react-query'
import {renderHook, waitFor} from '@testing-library/react'
import {useAssociatedLessons} from './player-sidebar'

let mockViewerId: number | undefined
const mockQuery = jest.fn()
jest.mock('@/context/viewer-context', () => ({
  useViewer: () => ({viewer: {id: mockViewerId}, loading: false}),
}))
jest.mock('@/app/_trpc/client', () => ({
  trpc: {
    useContext: () => ({
      client: {lesson: {getAssociatedLessonsByTag: {query: mockQuery}}},
    }),
  },
}))

test('a viewer change cannot reuse a fresh completion response for the same sidebar', async () => {
  const client = new QueryClient({
    defaultOptions: {queries: {staleTime: 60_000}},
  })
  mockViewerId = 1
  mockQuery
    .mockResolvedValueOnce([{completed: true}])
    .mockResolvedValueOnce([{completed: false}])
  const {result, rerender, unmount} = renderHook(
    () => useAssociatedLessons('react', 'current'),
    {
      wrapper: ({children}) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  )
  await waitFor(() => expect(result.current.data).toEqual([{completed: true}]))
  mockViewerId = 2
  rerender()
  expect(result.current.data).toBeUndefined()
  await waitFor(() => expect(result.current.data).toEqual([{completed: false}]))
  expect(mockQuery.mock.calls).toEqual(
    Array(2).fill([{tag: 'react', currentLessonSlug: 'current'}]),
  )
  unmount()
  client.clear()
})
