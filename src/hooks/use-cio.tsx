import * as React from 'react'
import axios from 'axios'
import {saveCioIdFromLink} from '@/utils/cio/save-cio-id-cookie'
import {
  keepUnsubscribeLink,
  keptUnsubscribeLink,
} from '@/utils/cio/unsubscribe-link'
import {isValidCioId} from '@/utils/cio/cio-id'
import {mailLinkId} from '@/utils/one-time-address'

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
  /**
   * From the link that opened our unsubscribe page. `subscriber` can be somebody
   * else. Null if the link had an id that can't be anybody's.
   */
  linkId?: string | null
  loadingSubscriber: boolean
  cioIdentify: (id: string, options?: any) => void
}>({loadingSubscriber: true, cioIdentify})

export const CioProvider: React.FunctionComponent<
  React.PropsWithChildren<unknown>
> = ({children}) => {
  const [subscriber, setSubscriber] = React.useState<CIOSubscriber>()
  const [linkId, setLinkId] = React.useState<string | null>()
  const [loadingSubscriber, setLoadingSubscriber] = React.useState(true)
  React.useEffect(() => {
    if (typeof window !== 'undefined') {
      const id = mailLinkId()
      const address = window.location.pathname + window.location.search

      if (isValidCioId(id)) saveCioIdFromLink(id)
      setLinkId(
        id === undefined
          ? keptUnsubscribeLink(address)
          : keepUnsubscribeLink(address, id),
      )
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
