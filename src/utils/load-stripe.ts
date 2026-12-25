import {loadStripe} from '@stripe/stripe-js/pure'

let script: Promise<void> | null = null

/**
 * Adds Stripe's script to the page once, whoever asks. A failed load is
 * forgotten, so the next one tries again. `loadStripe` remembers a failure
 * for good, so it's only called once the script is there.
 */
export function loadStripeScript(): Promise<void> {
  if (window.Stripe) return Promise.resolve()
  if (!script) {
    const tag = document.createElement('script')
    tag.src = 'https://js.stripe.com/v3'
    script = new Promise<void>((resolve, reject) => {
      const fail = () => {
        script = null
        tag.remove()
        reject(new Error('Failed to load Stripe.js'))
      }
      tag.onload = () => (window.Stripe ? resolve() : fail())
      tag.onerror = fail
      document.head.appendChild(tag)
    })
  }
  return script
}

let stripe: ReturnType<typeof loadStripe> | null = null

export async function getStripe() {
  const publicKey = process.env.NEXT_PUBLIC_STRIPE_PUBLIC_KEY

  if (!publicKey) {
    throw new Error('no Stripe public key found')
  }

  await loadStripeScript()
  stripe = stripe ?? loadStripe(publicKey)
  return stripe
}
