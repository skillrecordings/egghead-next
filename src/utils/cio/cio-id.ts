// Customer.io ids seen in practice: alphanumerics plus `-`, `_`, `@`, `.`.
// Require at least one alphanumeric so `.`/`..` can never act as a path segment.
const CIO_ID_PATTERN = /^[A-Za-z0-9_\-@.]{1,100}$/

// The ids Customer.io makes up itself, as in the `_cio_id` of its links, and as
// its API takes them. Those from Rails start with `co_`. A few old ones are
// something else, so this only names what can't be ours.
const CUSTOMER_IO_OWN_ID = /^(?:cio_[^@]*|[0-9a-f]{16,20})$/i

// What a template or a script writes when it has none.
const NO_ID = /^(?:undefined|null)$/i

export const isCustomerIoOwnId = (id: string) => CUSTOMER_IO_OWN_ID.test(id)

/** An id that can be one of ours. */
export function isValidCioId(id: unknown): id is string {
  return (
    typeof id === 'string' &&
    CIO_ID_PATTERN.test(id) &&
    /[A-Za-z0-9]/.test(id) &&
    !NO_ID.test(id) &&
    !isCustomerIoOwnId(id)
  )
}
