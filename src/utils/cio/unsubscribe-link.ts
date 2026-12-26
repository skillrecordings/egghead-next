import {isValidCioId} from '@/utils/parse-server-cookie'

// One for each address, so that going back finds the id of that link.
const keyOf = (address: string) => `unsubscribe_link:${address}`

const isUnsubscribePage = (address: string) =>
  address.split('?')[0] === '/unsubscribed'

/**
 * The id in a link to our unsubscribe page, and undefined for any other page.
 *
 * The page's first script takes it out of the address, because analytics read
 * addresses, and puts a random `link` in its place: two people's links can be
 * the same without their ids. This keeps the id for a reload of the same page,
 * in this tab only.
 */
export function keepUnsubscribeLink(address: string, id: unknown) {
  if (!isUnsubscribePage(address) || !isValidCioId(id)) return undefined
  try {
    sessionStorage.setItem(keyOf(address), JSON.stringify({address, id}))
  } catch {
    // Then a reload only knows who is signed in.
  }
  return id
}

/** The id that the link to this address had, if this tab has opened it. */
export function keptUnsubscribeLink(address: string): string | undefined {
  try {
    const link = JSON.parse(sessionStorage.getItem(keyOf(address)) ?? 'null')
    if (link?.address === address && isValidCioId(link.id)) return link.id
  } catch {
    // The same.
  }
  return undefined
}
