// The old checkout is closed, and the message says so in Rails' words. Any other
// checkout error can hold something that isn't written for the buyer.
export class CheckoutClosed extends Error {
  static readonly reason = 'checkout_closed'
}
