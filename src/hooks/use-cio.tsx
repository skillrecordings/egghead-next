import * as React from 'react'
import axios from 'axios'
import queryString from 'query-string'
import {get, isEmpty} from 'lodash'
import {saveCioIdFromLink} from '@/utils/cio/save-cio-id-cookie'
import {CIO_IDENTIFIER_KEY} from '@/config'

// Before `useEmailPreference` gives up, so those pages hear the lookup failed.
const SUBSCRIBER_TIMEOUT_MS = 7000

export const cioIdentify = async (id: string, options?: any) => {
  if (id) {
    return await axios.post(`/api/cio/identify/${id}`, options)
  }
}

// For the callers that don't wait: they have nothing to do about a failure.
const identifyQuietly = (id: string, options?: any) => {
  cioIdentify(id, options).catch(() => {})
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
  lookupFailed: boolean
  cioIdentify: (id: string, options?: any) => void
}>({
  loadingSubscriber: true,
  lookupFailed: false,
  cioIdentify: identifyQuietly,
})

export const CioProvider: React.FunctionComponent<
  React.PropsWithChildren<unknown>
> = ({children}) => {
  const [subscriber, setSubscriber] = React.useState<CIOSubscriber>()
  const [loadingSubscriber, setLoadingSubscriber] = React.useState(true)
  const [lookupFailed, setLookupFailed] = React.useState(false)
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
        identifyQuietly(data.id)
      })
      .catch(() => setLookupFailed(true))
      .finally(() => setLoadingSubscriber(false))
  }, [])

  return (
    <CioContext.Provider
      value={{
        subscriber,
        loadingSubscriber,
        lookupFailed,
        cioIdentify: identifyQuietly,
      }}
    >
      {children}
    </CioContext.Provider>
  )
}

export default function useCio() {
  return React.useContext(CioContext)
}
