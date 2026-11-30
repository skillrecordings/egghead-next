import {Tracer} from '@/utils/tracing-js/dist/src/index'

// Honeycomb is retired for egghead-next. Without both env vars the tracer is
// built with libhoney `disabled: true`, so spans still work for callers but
// nothing is validated or sent (no ".dataset must be a non-empty string" noise).
export const honeycombConfig = (env: NodeJS.ProcessEnv = process.env) => {
  const writeKey = env.HONEYCOMB_WRITE_KEY?.trim()
  const dataset = env.HONEYCOMB_DATASET?.trim()
  const enabled = Boolean(writeKey && dataset && dataset !== 'disabled')
  return enabled
    ? {writeKey: writeKey as string, dataset: dataset as string, disabled: false}
    : {writeKey: 'disabled', dataset: 'disabled', disabled: true}
}

const getTracer = (serviceName: string) => {
  return new Tracer(
    {serviceName: serviceName, environment: process.env.ENVIRONMENT},
    honeycombConfig(),
  )
}

export default getTracer
