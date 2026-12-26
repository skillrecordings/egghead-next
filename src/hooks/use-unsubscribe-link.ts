import * as React from 'react'
import {useRouter} from 'next/router'
import {takeMailLink, unsubscribeLinkId} from '@/utils/cio/unsubscribe-link'

/**
 * Who the link to this page was for, as `unsubscribeLinkId` says. Undefined
 * until we've looked.
 *
 * It always asks by the page's own address. Going back can bring the page up
 * without loading it, long after `CioProvider` has started.
 */
export default function useUnsubscribeLink() {
  const address = useRouter().asPath.split('#')[0]
  const [link, setLink] = React.useState<{
    address: string
    id: string | null | undefined
  }>()

  React.useEffect(() => {
    // Our effects run before those of `CioProvider`.
    takeMailLink()
    setLink({address, id: unsubscribeLinkId(address)})
  }, [address])

  return link?.address === address ? link : undefined
}
