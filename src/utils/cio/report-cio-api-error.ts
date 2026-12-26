/**
 * Reports CIO API errors with structured logging.
 * Defensive: never throws, even for non-axios errors.
 */
export async function reportCioApiError(error: any) {
  try {
    const isAxiosError = !!error?.response
    // Which call it was, not for whom.
    const path = error?.response?.config?.url
      ?.split('?')[0]
      .replace(/((?:^|\/)customers\/)[^/]+/, '$1[hidden]')

    console.error(
      JSON.stringify({
        event: 'cio_api_error',
        error_message: error?.message || 'unknown',
        error_status: error?.response?.status,
        error_path: path,
        is_axios_error: isAxiosError,
      }),
    )
  } catch {
    // Never let the error reporter itself throw
    console.error('reportCioApiError failed:', error?.message)
  }
}
