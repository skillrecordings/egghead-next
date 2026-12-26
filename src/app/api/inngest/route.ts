import {serve} from 'inngest/next'
import {inngestConfig} from '@/inngest/inngest.config'

// The same as the project's setting. Here so that a lower one can't cut a step
// short: one that saves a signup can take 18 seconds.
export const maxDuration = 60

export const {GET, POST, PUT} = serve({
  client: inngestConfig.client,
  functions: inngestConfig.functions,
})
