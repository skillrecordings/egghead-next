import * as React from 'react'
import axios from 'axios'
import queryString from 'query-string'
import {get, isEmpty} from 'lodash'
import {saveCioIdFromLink} from '@/utils/cio/save-cio-id-cookie'
import {CIO_IDENTIFIER_KEY} from '@/config'

// Longer than the slowest answer worth waiting for, so nothing waits forever.
const SUBSCRIBER_TIMEOUT_MS = 10000

export const cioIdentify = async (id: string, options?: any) => {
  if (id) {
    return await axios.post(`/api/cio/identify/${id}`, options)
  }
}

// Cookie-only visitors get `{id}` back; attributes, email included, are only
// present for the logged-in egghead user's own subscriber record.
export type CIOSubscriber = {
  id: string
  email?: string
  attributes?: any
}

export const CioContext = React.createContext<{
  subscriber?: CIOSubscriber
  loadingSubscriber: boolean
  cioIdentify: (id: string, options?: any) => void
}>({loadingSubscriber: true, cioIdentify})

export const CioProvider: React.FunctionComponent<
  React.PropsWithChildren<unknown>
> = ({children}) => {
  const [subscriber, setSubscriber] = React.useState<CIOSubscriber>()
  const [loadingSubscriber, setLoadingSubscriber] = React.useState(true)
  React.useEffect(() => {
    if (typeof window !== 'undefined') {
      const queryParams = queryString.parse(window.location.search)
      const cioSubscriberId = get(queryParams, CIO_IDENTIFIER_KEY)
      if (cioSubscriberId) delete queryParams[CIO_IDENTIFIER_KEY]

      const updatedParamns = queryString.stringify(queryParams)

      if (!isEmpty(cioSubscriberId)) {
        saveCioIdFromLink(cioSubscriberId as string)
        setTimeout(() => {
          window.history.replaceState(
            null,
            document.title,
            window.location.pathname +
              `${updatedParamns ? `?${updatedParamns}` : ''}`,
          )
        }, 250)
      }
    }

    axios
      .get(`/api/cio-subscriber`, {timeout: SUBSCRIBER_TIMEOUT_MS})
      .then(({data}) => {
        setSubscriber(data)
        cioIdentify(data.id).catch(() => {})
      })
      .catch(() => {})
      .finally(() => setLoadingSubscriber(false))
  }, [])

  return (
    <CioContext.Provider
      value={{
        subscriber,
        loadingSubscriber,
        cioIdentify: React.useCallback(cioIdentify, []),
      }}
    >
      {children}
    </CioContext.Provider>
  )
}

export default function useCio() {
  return React.useContext(CioContext)
}
