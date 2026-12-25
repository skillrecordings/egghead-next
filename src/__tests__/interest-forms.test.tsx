/** @jest-environment jsdom */
import * as React from 'react'
import {fireEvent, render, screen, waitFor} from '@testing-library/react'
import LevelUpForm from '@/components/pages/level-up/email-entry-form'
import OnlinePresenceForm from '@/components/pages/own-your-online-presence/email-entry-form'
import CampaignForm from '@/components/customer-io/email-entry-form'
import TopicForm from '@/components/mdx/topic-interest-form'
import UpcomingSale from '@/components/pricing/lifetime/upcoming-sale'

const mockSubmit = jest.fn()
const mockTrack = jest.fn()
jest.mock('@/utils/cio/submit-interest', () => ({
  submitInterest: (...args: unknown[]) => mockSubmit(...args),
}))
jest.mock('@/utils/analytics', () => ({
  track: (...args: unknown[]) => mockTrack(...args),
}))
const mockIdentify = jest.fn()
let mockSubscriber: {id: string} | undefined
jest.mock('@/hooks/use-cio', () => ({
  __esModule: true,
  default: () => ({subscriber: mockSubscriber, cioIdentify: jest.fn()}),
  cioIdentify: (...args: unknown[]) => mockIdentify(...args),
}))
jest.mock('@/context/viewer-context', () => ({
  useViewer: () => ({viewer: undefined}),
}))
jest.mock('next/router', () => ({
  useRouter: () => ({query: {slug: 'a-page'}}),
}))
jest.mock('@/components/pricing/lifetime/active-sale', () => ({
  PlanTitle: () => null,
}))

const EMAIL = 'someone@example.com'

beforeEach(() => {
  mockSubscriber = undefined
  mockIdentify.mockReset()
  mockSubmit.mockReset()
  mockTrack.mockReset()
})

const fillIn = () => {
  fireEvent.change(screen.getByRole('textbox'), {target: {value: EMAIL}})
  fireEvent.click(screen.getByRole('button'))
}

const forms: [string, React.ReactElement, RegExp, boolean][] = [
  ['level up', <LevelUpForm />, /We've got it/, true],
  ['online presence', <OnlinePresenceForm />, /We've got it/, true],
  [
    'campaign',
    <CampaignForm campaignAttribute="project_club" />,
    /We've got it/,
    true,
  ],
  ['topic', <TopicForm topic="React" />, /We've got it/, false],
]

test.each(forms)('%s: says thanks once it is saved', async (...form) => {
  const [, element, thanks, tracked] = form
  mockSubmit.mockResolvedValueOnce(undefined)
  render(element)
  fillIn()

  expect(await screen.findByText(thanks)).toBeTruthy()
  expect(mockSubmit).toHaveBeenCalledWith(EMAIL, expect.any(Object))
  expect(mockTrack).toHaveBeenCalledTimes(tracked ? 1 : 0)
})

test.each(forms)('%s: says so when it did not work', async (...form) => {
  const [, element, thanks] = form
  mockSubmit.mockRejectedValueOnce(new Error('429'))
  render(element)
  fillIn()

  expect(await screen.findByText('Something went wrong!')).toBeTruthy()
  // The forms sit on a pale box inside white text, so this needs its own colour.
  const message = screen.getByRole('alert')
  expect(message.textContent).toMatch(/try again, or email support@egghead\.io/)
  expect(message.className).toContain('text-gray-600')
  expect(screen.queryByText(thanks)).toBeNull()
  expect(mockTrack).not.toHaveBeenCalled()
})

test("campaign: says so when a person we know can't be saved", async () => {
  mockSubscriber = {id: 'co_someone'}
  mockIdentify.mockRejectedValueOnce({response: {status: 502}})
  render(<CampaignForm campaignAttribute="project_club" />)
  fillIn()

  expect(await screen.findByText('Something went wrong!')).toBeTruthy()
  expect(mockIdentify).toHaveBeenCalledWith('co_someone', {
    email: EMAIL,
    project_club: 'yes',
  })
  expect(mockTrack).not.toHaveBeenCalled()
})

test('lifetime sale: waits for the save before saying thanks', async () => {
  let saved = () => {}
  mockSubmit.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      saved = resolve
    }),
  )
  const {container} = render(<UpcomingSale />)
  const thanks = () =>
    screen.getByText(/been added to the list/).parentElement!.className
  fillIn()

  expect((screen.getByRole('button') as HTMLButtonElement).disabled).toBe(true)
  expect(thanks()).toContain('opacity-0')
  fireEvent.click(screen.getByRole('button'))
  expect(mockSubmit).toHaveBeenCalledTimes(1)

  saved()
  await waitFor(() => expect(thanks()).toContain('opacity-100'))
  expect(container.querySelector('form')!.parentElement!.className).toContain(
    'hidden',
  )
})

test('lifetime sale: says so when it did not work, and can be tried again', async () => {
  mockSubmit.mockRejectedValueOnce(new Error('429'))
  render(<UpcomingSale />)
  fillIn()
  expect((await screen.findByRole('alert')).textContent).toMatch(/try again/)

  mockSubmit.mockResolvedValueOnce(undefined)
  fireEvent.click(screen.getByRole('button'))
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  expect(mockSubmit).toHaveBeenCalledTimes(2)
})
