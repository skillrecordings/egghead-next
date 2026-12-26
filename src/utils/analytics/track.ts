import {isFunction, isPlainObject, isUndefined, mapValues} from 'lodash'
import {Viewer} from '@/types'
import Auth from '../auth'
import mixpanel from 'mixpanel-browser'
import {identify} from './identify'
import PosthogClient from '@/lib/posthog-client'
import {allowsThirdPartyScripts} from '@/utils/one-time-address'
const DEBUG_ANALYTICS = true

if (allowsThirdPartyScripts()) {
  mixpanel.init(process.env.NEXT_PUBLIC_MIXPANEL_TOKEN || '')
}

// Not logo@2x.png.
const EMAIL =
  /[^\s@"'<>()=&?/:,]{1,100}(?:@|%40)(?!\d+(?:\.\d+)?x\.(?:png|jpe?g|gif|webp|avif|svg)(?!\.?[\w-]))[^\s@"'<>()=&?/:,]{1,100}\.[a-z]{2,20}/gi

/** What someone typed, in a search or in feedback, can hold an address. */
function withoutEmails(value: any): any {
  if (typeof value === 'string') return value.replace(EMAIL, '[email]')
  if (Array.isArray(value)) return value.map(withoutEmails)
  if (isPlainObject(value)) return mapValues(value, withoutEmails)
  return value
}

export const track = (
  event: string,
  paramsOrCallback?: any,
  callback?: any,
) => {
  const auth = new Auth()

  return new Promise(async (resolve) => {
    try {
      DEBUG_ANALYTICS && console.debug(`TRACKING: ${event}`)

      let wasCalled = false

      const viewer: Viewer = auth.getLocalUser()

      function politelyExit() {
        if (isFunction(callback) && !wasCalled) {
          wasCalled = true
          callback.apply(null, [event, wasCalled])
        }
        resolve(true)
      }

      const timeout = 1250

      if (isUndefined(callback) && isFunction(paramsOrCallback)) {
        callback = paramsOrCallback
      }

      const store = console.error

      console.error = () => {}

      setTimeout(politelyExit, timeout)

      console.error = store

      const params = isFunction(paramsOrCallback)
        ? {}
        : withoutEmails(paramsOrCallback)

      if (window.ga) {
        window.ga('send', {
          hitType: 'event',
          eventAction: event,
        })
      }

      if (window.gtag) {
        window.gtag('event', event, params)
      }

      if (allowsThirdPartyScripts()) {
        mixpanel.track(event, params)
        PosthogClient.capture(event, params)
      }

      if (
        viewer &&
        !viewer.opted_out &&
        viewer.contact_id &&
        viewer.email &&
        window._cio &&
        isFunction(window._cio.track)
      ) {
        identify(viewer)
        try {
          window._cio.track(event, params)
        } catch (e) {
          // console.error('caught error', e)
        }
      }

      politelyExit()
    } catch (e) {
      // console.error('caught error', e)
      resolve(false)
    }
  })
}
