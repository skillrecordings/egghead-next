import posthog from 'posthog-js'
import {allowsThirdPartyScripts} from '@/utils/one-time-address'

// Clear a saved first address. Not one with `_cio_id`: Customer.io's script needs
// that in the address, and its `utm_*` say where somebody came from.
const FIRST_ADDRESS_KEYS = ['$initial_person_info', '$client_session_props']

export function forgetSignInAddress(client: typeof posthog) {
  for (const key of FIRST_ADDRESS_KEYS) {
    const saved = client.get_property(key)
    if (
      saved &&
      /(access_token|show-as-user|[^_]cio_id|confirm\?email)(=|%3D)/i.test(
        JSON.stringify(saved),
      )
    ) {
      client.unregister(key)
    }
  }
}

class PosthogClient {
  static init() {
    if (allowsThirdPartyScripts()) {
      posthog.init(process.env.NEXT_PUBLIC_POSTHOG_KEY || '', {
        api_host:
          process.env.NEXT_PUBLIC_POSTHOG_HOST || 'https://app.posthog.com',
        // Enable debug mode in development
        loaded: (posthog) => {
          forgetSignInAddress(posthog)
          if (process.env.NODE_ENV === 'development') posthog.debug()
        },
        capture_pageview: false, // Disable automatic pageview capture, as we capture manually
        autocapture: false, // Disable automatic default event capture, as we capture manually
        disable_session_recording: true, // This disables session capture by default. We can still choose to capture sessions manually. See https://posthog.com/docs/session-replay/how-to-control-which-sessions-you-record
      })
    }

    return posthog
  }

  static capture(event: string, params: any) {
    posthog.capture(event, params)
  }
}

export default PosthogClient
