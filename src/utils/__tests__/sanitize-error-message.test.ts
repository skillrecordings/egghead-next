import {sanitizeErrorMessage} from '@/utils/sanitize-error-message'

const TOKEN = '0a1b2c3d'.repeat(8)

test.each([
  [
    'a bearer token',
    `Sent Bearer abc-1.2_3/4+5= to Rails`,
    'Sent Bearer [redacted] to Rails',
  ],
  [
    'a lower-case bearer token',
    'header bearer abc123, refused',
    'header Bearer [redacted], refused',
  ],
  [
    'a token on its own',
    `No session for ${TOKEN}.`,
    'No session for [redacted_token].',
  ],
  [
    'an email',
    'No user named some.one+x@example.co.uk here',
    'No user named [redacted_email] here',
  ],
  [
    'an encoded email',
    'GET /users?email=some.one%40example.com failed',
    'GET /users?email=[redacted_email] failed',
  ],
  ['a Stripe key', 'Invalid key sk_test_abc123', 'Invalid key [redacted_key]'],
  [
    "a GraphQL request's variables",
    'Not allowed: {"response":{"status":403},"request":{"query":"q",\n"variables":{"name":"Someone"}}}',
    'Not allowed',
  ],
  ['line breaks', 'one\n  two\tthree ', 'one two three'],
])('cleans %s', (_what, message, logged) => {
  expect(sanitizeErrorMessage(message)).toBe(logged)
})

test.each([
  'Request failed with status code 500',
  'GraphQL Error (Code: 403)',
  'Missing bearer token',
  'No checkout cs_live_a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6',
  "Cannot read properties of undefined (reading 'id')",
  'No lesson at /lessons/supabase-implement-authorization-using-row-level-security-and-policies',
  'No charge ch_3NfYkL2eZvKYlo2C1a2B3c4D for guid 6f1c2f6e-6a0f-4a55-9c1b-0d9a4a0f9b7e',
])('leaves "%s" alone', (message) => {
  expect(sanitizeErrorMessage(message)).toBe(message)
})

test('cuts a long message and has nothing to say about none', () => {
  expect(sanitizeErrorMessage('ab '.repeat(200))).toHaveLength(303)
  expect(sanitizeErrorMessage(' '.repeat(10_000) + 'too far in')).toBeNull()
  expect(sanitizeErrorMessage(null)).toBeNull()
  expect(sanitizeErrorMessage('  ')).toBeNull()
})
