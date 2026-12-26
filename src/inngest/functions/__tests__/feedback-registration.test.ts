/** @jest-environment node */
import {inngestConfig} from '@/inngest/inngest.config'
import {sendFeedbackEmail} from '../send-feedback-email'

// Keep the real function registrations; stub unrelated integrations and renderers.
jest.mock('@/emails/basic-email', () => jest.fn())
jest.mock('@/emails/specific-product-email', () => jest.fn())
jest.mock('@/emails/lifetime-promo-email', () => ({
  LifetimePromoEmail: jest.fn(),
}))
jest.mock('@/lib/search', () => ({syncWithSearchProvider: jest.fn()}))
jest.mock('typesense', () => ({Client: jest.fn()}))
jest.mock('customerio-node', () => ({
  TrackClient: jest.fn(),
  APIClient: jest.fn(),
}))
jest.mock('googleapis', () => ({google: {auth: {JWT: jest.fn()}}}))

it('serves only the authenticated feedback event, not legacy feedback', () => {
  expect(inngestConfig.functions).toContain(sendFeedbackEmail)
  expect(sendFeedbackEmail.opts).toEqual(
    expect.objectContaining({
      triggers: [{event: 'email/feedback.authenticated'}],
    }),
  )
  for (const fn of inngestConfig.functions) {
    expect(fn.opts).not.toMatchObject({
      triggers: expect.arrayContaining([
        expect.objectContaining({event: 'email/feedback'}),
      ]),
    })
  }
})

it.each(['identify-customer-io-user', 'customer-io-interest'])(
  'serves the job of a signup form: %s',
  (id) => {
    expect(inngestConfig.functions.map((fn) => fn.id())).toContain(id)
  },
)

it.each(['send-feedback-email', 'handle-transloadit-notification'])(
  'does not serve retired function %s',
  (id) => {
    expect(inngestConfig.functions.map((fn) => fn.id())).not.toContain(id)
  },
)

it.each([
  'transloadit/notification-received',
  'transloadit/notification-verified',
])('does not serve any function for the retired event %s', (event) => {
  for (const fn of inngestConfig.functions) {
    expect(fn.opts).not.toMatchObject({
      triggers: expect.arrayContaining([expect.objectContaining({event})]),
    })
  }
})
