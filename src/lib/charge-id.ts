// Some payments, by bank for example, have a py_ id.
const CHARGE_ID = /^(ch|py)_[A-Za-z0-9]+$/

/** Could this be a charge at Stripe? The middleware uses it too, so it stands alone. */
export const isChargeId = (id: unknown): id is string =>
  typeof id === 'string' && CHARGE_ID.test(id)
