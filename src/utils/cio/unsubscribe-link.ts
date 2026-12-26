import {isValidCioId} from '@/utils/cio/cio-id'

// One for each address, so that going back finds the id of that link.
const keyOf = (address: string) => `unsubscribe_link:${address}`

const isUnsubscribePage = (address: string) =>
  address.split('?')[0] === '/unsubscribed'

const usable = (id: unknown) => (isValidCioId(id) ? id : null)

/**
 * The id in a link to our unsubscribe page, and undefined for any other page.
 * Null if it can't be anybody's: then the page must not take somebody else.
 *
 * The page's first script takes it out of the address, because analytics read
 * addresses, and puts a random `link` in its place: two people's links can be
 * the same without their ids. This keeps the id for a reload of the same page,
 * in this tab only.
 */
export function keepUnsubscribeLink(address: string, id: string) {
  if (!isUnsubscribePage(address)) return undefined
  try {
    sessionStorage.setItem(keyOf(address), JSON.stringify({address, id}))
  } catch {
    // Then a reload only knows who is signed in.
  }
  return usable(id)
}

/** The id that the link to this address had, if this tab has opened it. */
export function keptUnsubscribeLink(address: string) {
  try {
    const link = JSON.parse(sessionStorage.getItem(keyOf(address)) ?? 'null')
    if (link?.address === address) return usable(link.id)
  } catch {
    // The same.
  }
  return undefined
}
