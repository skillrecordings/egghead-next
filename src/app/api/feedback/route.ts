import {withAppApiLogging} from '@/lib/logging'

// sec-20261130-179: this route rendered visitor text through Liquid in the
// send-feedback-email function, which let an anonymous caller read server
// files. It is closed until the signed-in, plain-text replacement lands.
async function _POST() {
  return new Response('feedback is temporarily unavailable', {status: 410})
}
export const POST = withAppApiLogging(_POST)
