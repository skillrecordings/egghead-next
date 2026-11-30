/** @jest-environment node */
import {createHmac} from 'node:crypto'
import {NextRequest} from 'next/server'
import {inngest} from '@/inngest/inngest.server'
import {POST} from '../route'

jest.mock('@/inngest/inngest.server', () => ({inngest: {send: jest.fn()}}))

const payload =
  '{\n  "assembly_id": "fixture", "label": "café & tea + biscuits"\n}'
const secret = 'test-only-transloadit-signing-secret'
const sign = (algorithm: string, key = secret) =>
  createHmac(algorithm, key).update(payload).digest('hex')

function submit(signature?: string, header?: string, transloadit = payload) {
  const body = new URLSearchParams({transloadit})
  if (signature !== undefined) body.set('signature', signature)
  return POST(
    new NextRequest('https://egghead.example/api/webhooks/transloadit', {
      method: 'POST',
      headers: header === undefined ? {} : {'Transloadit-Signature': header},
      body,
    }),
  )
}

const env = process.env
const send = jest.mocked(inngest.send)

beforeEach(() => {
  process.env = {
    ...env,
    TRANSLOADIT_SECRET: secret,
    TRANSLOADIT_BOT_TOKEN: 'test-only-bot-token',
    NEXT_PUBLIC_AUTH_DOMAIN: 'https://rails.example',
  }
  send.mockClear()
  jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}'))
})

afterEach(() => {
  process.env = env
  jest.restoreAllMocks()
})

function expectNoSideEffects() {
  expect(fetch).not.toHaveBeenCalled()
  expect(send).not.toHaveBeenCalled()
}

it('rejects an unsigned webhook without calling Rails or Inngest', async () => {
  expect((await submit()).status).toBe(401)
  expectNoSideEffects()
})

it.each([
  () => 'not-hex',
  () => sign('sha1', 'wrong-key'),
  () => `${sign('sha1')}00`,
  () => `${sign('sha1')} invalid`,
])(
  'rejects an invalid signature without calling Rails or Inngest',
  async (signature) => {
    expect((await submit(signature())).status).toBe(401)
    expectNoSideEffects()
  },
)

it('rejects a webhook if the signed field is changed', async () => {
  expect(
    (await submit(sign('sha1'), undefined, payload.trimEnd() + ' ')).status,
  ).toBe(401)
  expectNoSideEffects()
})

it('rejects a webhook with no configured signing secret', async () => {
  delete process.env.TRANSLOADIT_SECRET
  expect((await submit(sign('sha1', ''))).status).toBe(401)
  expectNoSideEffects()
})

it.each(['{broken', 'null', '[]', '42', '"text"'])(
  'rejects the signed non-object payload %j without calling Rails or Inngest',
  async (raw) => {
    const signature = createHmac('sha1', secret).update(raw).digest('hex')
    expect((await submit(signature, undefined, raw)).status).toBe(400)
    expectNoSideEffects()
  },
)

it('checks the signature before rejecting invalid JSON', async () => {
  expect((await submit(sign('sha1'), undefined, '{broken')).status).toBe(401)
  expectNoSideEffects()
})

it.each([
  ['sha1', '', false],
  ['sha1', 'sha1:', false],
  ['sha1', 'sha1:', true],
  ['sha384', 'sha384:', false],
  ['sha384', 'sha384:', true],
  ['sha256', 'sha256:', true],
] as const)(
  'forwards an authenticated %s webhook once (prefix %s, header %s)',
  async (algo, prefix, header) => {
    const signature = `${prefix}${sign(algo)}`
    expect(
      (await (header ? submit(sign('sha1'), signature) : submit(signature)))
        .status,
    ).toBe(200)
    expect(send).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledWith({
      name: 'transloadit/notification-received',
      data: {transloadit: payload, signature},
    })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledWith(
      'https://rails.example/transloadit_events.json',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        },
        body: new URLSearchParams({
          transloadit: payload,
          api_key: 'test-only-bot-token',
        }),
      },
    )
  },
)

it('does not fall back to the form signature when the stronger header is invalid', async () => {
  expect(
    (await submit(sign('sha1'), `sha384:${sign('sha384', 'wrong-key')}`))
      .status,
  ).toBe(401)
  expectNoSideEffects()
})
