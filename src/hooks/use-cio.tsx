import * as React from 'react'
import axios from 'axios'
import queryString from 'query-string'
import {get, isEmpty} from 'lodash'
import {saveCioIdFromLink} from '@/utils/cio/save-cio-id-cookie'
import {
  keepUnsubscribeLink,
  keptUnsubscribeLink,
  linkMark,
} from '@/utils/cio/unsubscribe-link'
import {CIO_IDENTIFIER_KEY} from '@/config'

export const cioIdentify = async (id: string, options?: any) => {
  if (id) {
    return await axios.post(`/api/cio/identify/${id}`, options)
  }
}

// Cookie-only visitors get `{id}` back; email and attributes are only
// present for the logged-in egghead user's own subscriber record.
export type CIOSubscriber = {
  id: string
  email?: string
  attributes?: any
}

export const CioContext = React.createContext<{
  subscriber?: CIOSubscriber
  /** From the link that opened our unsubscribe page. `subscriber` can be somebody else. */
  linkId?: string
  loadingSubscriber: boolean
  cioIdentify: (id: string, options?: any) => void
}>({loadingSubscriber: true, cioIdentify})

export const CioProvider: React.FunctionComponent<
  React.PropsWithChildren<unknown>
> = ({children}) => {
  const [subscriber, setSubscriber] = React.useState<CIOSubscriber>()
  const [linkId, setLinkId] = React.useState<string>()
  const [loadingSubscriber, setLoadingSubscriber] = React.useState(true)
  React.useEffect(() => {
    if (typeof window !== 'undefined') {
      const queryParams = queryString.parse(window.location.search)
      // An address can have it twice.
      const [cioSubscriberId] = [get(queryParams, CIO_IDENTIFIER_KEY)].flat()
      if (cioSubscriberId) {
        delete queryParams[CIO_IDENTIFIER_KEY]
        Object.assign(queryParams, linkMark(window.location.pathname))
      }

      const updatedParamns = queryString.stringify(queryParams)
      const address =
        window.location.pathname + (updatedParamns ? `?${updatedParamns}` : '')

      if (!isEmpty(cioSubscriberId)) {
        saveCioIdFromLink(cioSubscriberId as string)
        setLinkId(keepUnsubscribeLink(address, cioSubscriberId))
        setTimeout(() => {
          window.history.replaceState(null, document.title, address)
        }, 250)
      } else {
        setLinkId(keptUnsubscribeLink(address))
      }
    }

    axios
      .get(`/api/cio-subscriber`)
      .then(({data}) => {
        setSubscriber(data)
        cioIdentify(data.id)
      })
      .catch(() => {})
      .finally(() => setLoadingSubscriber(false))
  }, [])

  return (
    <CioContext.Provider
      value={{
        subscriber,
        linkId,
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
