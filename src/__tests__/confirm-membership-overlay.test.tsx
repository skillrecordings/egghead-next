/**
 * @jest-environment jsdom
 */
import * as React from 'react'
import {render, screen, waitFor} from '@testing-library/react'
import axios from 'axios'
import ConfirmMembership from '@/components/pages/lessons/overlay/confirm-membership'

jest.mock('axios')
jest.mock('next/router', () => ({
  useRouter: () => ({query: {}, pathname: '/', replace: jest.fn()}),
}))
jest.mock('@/hooks/use-purchase-and-play', () => ({
  __esModule: true,
  default: () => [false, {matches: () => false}],
}))
jest.mock('@/context/viewer-context', () => ({
  useViewer: () => ({viewer: null, refreshUser: jest.fn()}),
}))
jest.mock('@/utils/analytics', () => ({track: jest.fn()}))

test('an old checkout link says what to do instead of loading forever', async () => {
  ;(axios.get as jest.Mock).mockRejectedValue(new Error('404'))
  render(
    <ConfirmMembership
      sessionId="cs_test_example123"
      viewLesson={jest.fn()}
      lesson={{slug: 'a-lesson'}}
    />,
  )
  await waitFor(() =>
    expect(screen.getByText(/Please check your inbox to/)).toBeTruthy(),
  )
  expect(screen.getByText('support@egghead.io')).toBeTruthy()
})
