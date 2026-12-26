import {reportCioApiError} from '@/utils/cio/report-cio-api-error'

test.each([
  [
    'https://track.customer.io/api/v1/customers/SECRET',
    'https://track.customer.io/api/v1/customers/[hidden]',
  ],
  ['/customers/SECRET/attributes?a=SECRET', '/customers/[hidden]/attributes'],
  ['customers/SECRET', 'customers/[hidden]'],
  ['/customers?email=SECRET', '/customers'],
])('says which call failed, not for whom: %s', async (url, path) => {
  const log = jest.spyOn(console, 'error').mockImplementation(() => {})
  await reportCioApiError({
    message: 'Request failed with status code 500',
    response: {status: 500, config: {url}},
  })
  const line = log.mock.calls[0][0]
  log.mockRestore()

  expect(line).not.toContain('SECRET')
  expect(JSON.parse(line)).toMatchObject({
    event: 'cio_api_error',
    error_status: 500,
    error_path: path,
  })
})

test('an error without an answer', async () => {
  const log = jest.spyOn(console, 'error').mockImplementation(() => {})
  await reportCioApiError(new Error('No answer'))
  expect(JSON.parse(log.mock.calls[0][0])).toEqual({
    event: 'cio_api_error',
    error_message: 'No answer',
    is_axios_error: false,
  })
  log.mockRestore()
})
