/** @jest-environment node */
import {createHmac} from 'node:crypto'
import '../handle-transloadit-notification'

jest.mock('@/inngest/inngest.server', () => ({
  inngest: {createFunction: jest.fn()},
}))

type Handler = (context: {
  event: {data: {transloadit: string; signature: string}}
  step: {
    run: <T>(name: string, run: () => Promise<T>) => Promise<T>
    sendEvent: (name: string, event: unknown) => Promise<void>
  }
}) => Promise<unknown>

const secret = 'test-only-worker-secret'
const transloadit = '{"assembly_id":"fixture"}'

async function runWorker(signature: string) {
  const [, , handler]: [unknown, unknown, Handler] = jest.requireMock(
    '@/inngest/inngest.server',
  ).inngest.createFunction.mock.calls[0]
  const sendEvent = jest.fn().mockResolvedValue(undefined)
  await handler({
    event: {data: {transloadit, signature}},
    step: {run: (_name, run) => run(), sendEvent},
  })
  return sendEvent
}

const env = process.env
beforeEach(() => {
  process.env = {...env, TRANSLOADIT_SECRET: secret}
})
afterEach(() => {
  process.env = env
})

it('rechecks a documented prefixed signature before emitting a verified event', async () => {
  const signature = `sha384:${createHmac('sha384', secret)
    .update(transloadit)
    .digest('hex')}`
  expect(await runWorker(signature)).toHaveBeenCalledWith(
    'send-verified-transloadit-notification-event',
    {name: 'transloadit/notification-verified', data: {transloadit, signature}},
  )
})

it('does not emit a verified event when the signature does not match the configured secret', async () => {
  const signature = createHmac('sha1', 'wrong-key')
    .update(transloadit)
    .digest('hex')
  expect(await runWorker(signature)).not.toHaveBeenCalled()
})

it('does not treat a missing secret as a usable verification key', async () => {
  delete process.env.TRANSLOADIT_SECRET
  const signature = createHmac('sha1', '').update(transloadit).digest('hex')
  expect(await runWorker(signature)).not.toHaveBeenCalled()
})
