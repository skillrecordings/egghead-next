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
