import {createHmac, timingSafeEqual} from 'node:crypto'

export function verifyTransloaditSignature(
  payload: unknown,
  signature: unknown,
  secret: string | undefined,
): boolean {
  if (
    !secret ||
    typeof payload !== 'string' ||
    !payload ||
    typeof signature !== 'string'
  ) {
    return false
  }

  // Bare form signatures use SHA-1; stronger webhook headers carry a prefix.
  const separator = signature.indexOf(':')
  const algorithm = separator === -1 ? 'sha1' : signature.slice(0, separator)
  const hex = signature.slice(separator + 1)
  if (
    algorithm !== 'sha1' &&
    algorithm !== 'sha256' &&
    algorithm !== 'sha384'
  ) {
    return false
  }

  const length = algorithm === 'sha1' ? 40 : algorithm === 'sha256' ? 64 : 96
  if (hex.length !== length || /[^0-9a-f]/i.test(hex)) return false

  const expected = createHmac(algorithm, secret)
    .update(payload, 'utf8')
    .digest()
  const received = Buffer.from(hex, 'hex')
  return (
    received.length === expected.length && timingSafeEqual(received, expected)
  )
}
