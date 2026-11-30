import {honeycombConfig} from '@/utils/honeycomb-tracer'

describe('honeycombConfig', () => {
  it('disables libhoney when the Honeycomb vars are unset', () => {
    expect(honeycombConfig({} as NodeJS.ProcessEnv)).toEqual({
      writeKey: 'disabled',
      dataset: 'disabled',
      disabled: true,
    })
  })

  it('disables libhoney when only one var is set or the dataset is the placeholder', () => {
    expect(
      honeycombConfig({HONEYCOMB_WRITE_KEY: 'k'} as NodeJS.ProcessEnv).disabled,
    ).toBe(true)
    expect(
      honeycombConfig({HONEYCOMB_DATASET: 'd'} as NodeJS.ProcessEnv).disabled,
    ).toBe(true)
    expect(
      honeycombConfig({
        HONEYCOMB_WRITE_KEY: 'k',
        HONEYCOMB_DATASET: 'disabled',
      } as NodeJS.ProcessEnv).disabled,
    ).toBe(true)
  })

  it('keeps sending when both vars are set', () => {
    expect(
      honeycombConfig({
        HONEYCOMB_WRITE_KEY: 'k',
        HONEYCOMB_DATASET: 'd',
      } as NodeJS.ProcessEnv),
    ).toEqual({writeKey: 'k', dataset: 'd', disabled: false})
  })

  it('builds a tracer whose spans finish without throwing or logging when disabled', () => {
    const errors = jest.spyOn(console, 'error').mockImplementation(() => {})
    const prev = {...process.env}
    delete process.env.HONEYCOMB_WRITE_KEY
    delete process.env.HONEYCOMB_DATASET
    try {
      const getTracer = jest.requireActual('@/utils/honeycomb-tracer').default
      const span = getTracer('test-service').startSpan('probe')
      span.finish()
      expect(errors).not.toHaveBeenCalled()
    } finally {
      process.env = prev
      errors.mockRestore()
    }
  })
})
