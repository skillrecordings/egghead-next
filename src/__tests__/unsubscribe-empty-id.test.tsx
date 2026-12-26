/** @jest-environment jsdom */
import * as React from 'react'
import {act, render, screen} from '@testing-library/react'
import Unsubscribed from '@/pages/unsubscribed'
import {CioProvider} from '@/hooks/use-cio'

const mockPost = jest.fn()
jest.mock('axios', () => {
  const axios = {
    create: () => ({}),
    // Nobody is signed in, and there's no cookie.
    get: async () => ({data: ''}),
    post: (...args: unknown[]) => mockPost(...args),
  }
  return {__esModule: true, default: axios, ...axios}
})
jest.mock('@/context/viewer-context', () => ({
  useViewer: () => ({viewer: undefined, loading: false}),
}))
jest.mock('@/lib/logging', () => ({withSSRLogging: (run: unknown) => run}))
jest.mock('@/utils/honeycomb-tracer', () => () => ({}))
jest.mock('@/utils/tracing-js/dist/src/index', () => ({
  setupHttpTracing: jest.fn(),
}))

// Not everybody who gets our mails has an id to put in the link.
test.each(['all', 'genai'])(
  'a link without an id says that it did not work: %s',
  async (from) => {
    window.history.replaceState(null, '', `/unsubscribed?from=${from}&cio_id=`)
    await act(async () => {
      render(
        <CioProvider>
          <Unsubscribed from={from} />
        </CioProvider>,
      )
    })
    expect(screen.getByRole('heading').textContent).toBe(
      "We couldn't unsubscribe you here.",
    )
    expect(
      screen.getAllByRole('link', {name: 'support@egghead.io'}).length,
    ).toBeGreaterThan(0)
    expect(mockPost).not.toHaveBeenCalled()
  },
)
