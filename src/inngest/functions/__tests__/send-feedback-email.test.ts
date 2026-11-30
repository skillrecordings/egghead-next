/** @jest-environment node */
import type {FeedbackEmailEvent} from '@/inngest/events/send-feedback-email'
import '../send-feedback-email'

jest.mock('@/inngest/inngest.server', () => ({
  inngest: {createFunction: jest.fn()},
}))

type Handler = (context: {
  event: {data: FeedbackEmailEvent}
  step: {run: <T>(name: string, run: () => Promise<T>) => Promise<T>}
}) => Promise<unknown>

it('sends feedback body and subject as literal text', async () => {
  const [, , handler]: [unknown, unknown, Handler] = jest.requireMock(
    '@/inngest/inngest.server',
  ).inngest.createFunction.mock.calls[0]

  const expression = '{% assign greeting = "hello" %}{{ greeting }}'
  const fetchMock = jest
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(new Response(JSON.stringify({MessageID: 'test'})))
  try {
    await handler({
      event: {
        data: {
          body: `Comment: ${expression}\n<b>ordinary text</b>`,
          subject: `Feedback: ${expression}`,
          to: 'support@egghead.io',
          replyTo: 'viewer@example.com',
          type: 'transactional',
        },
      },
      step: {run: (_name, run) => run()},
    })
    const sent = JSON.parse(String(fetchMock.mock.calls[0][1]?.body))
    expect(sent.Subject).toBe(`Feedback: ${expression}`)
    expect(sent.ReplyTo).toBe('viewer@example.com')
    expect(sent.TextBody).toBe(`Comment: ${expression}\n<b>ordinary text</b>`)
    expect(sent).not.toHaveProperty('HtmlBody')
  } finally {
    fetchMock.mockRestore()
  }
})
