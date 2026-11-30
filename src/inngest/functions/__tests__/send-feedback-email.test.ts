/** @jest-environment node */
import '../send-feedback-email'

jest.mock('@/inngest/inngest.server', () => ({
  inngest: {createFunction: jest.fn()},
}))

type Handler = (context: {
  event: {data: unknown}
  step: {run: <T>(name: string, run: () => Promise<T>) => Promise<T>}
}) => Promise<unknown>

function runFeedback(data: unknown) {
  const [, , handler]: [unknown, unknown, Handler] = jest.requireMock(
    '@/inngest/inngest.server',
  ).inngest.createFunction.mock.calls[0]
  return handler({event: {data}, step: {run: (_name, run) => run()}})
}

it('sends feedback body and subject as literal text', async () => {
  const expression = '{% assign greeting = "hello" %}{{ greeting }}'
  const fetchMock = jest
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(new Response(JSON.stringify({MessageID: 'test'})))
  try {
    await runFeedback({
      body: `Comment: ${expression}\n<b>ordinary text</b>`,
      subject: `Feedback: ${expression}`,
      to: 'support@egghead.io',
      replyTo: 'viewer@example.com',
      type: 'transactional',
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

it.each([undefined, '', 'not an email'])(
  'does not attempt mail when the authenticated event has invalid Reply-To %j',
  async (replyTo) => {
    const fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('{}'))
    try {
      await runFeedback({
        body: 'Feedback body',
        subject: 'Feedback subject',
        to: 'support@egghead.io',
        type: 'transactional',
        replyTo,
        user: {email: 'ignored@example.com'},
      })
      expect(fetchMock).not.toHaveBeenCalled()
    } finally {
      fetchMock.mockRestore()
    }
  },
)
