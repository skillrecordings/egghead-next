import {isValidCioId} from '@/utils/parse-server-cookie'

// One for each address, so that going back finds the id of that link.
const keyOf = (address: string) => `unsubscribe_link:${address}`

const isUnsubscribePage = (address: string) =>
  address.split('?')[0] === '/unsubscribed'

/**
 * A random value for the address of our unsubscribe page, in place of the id.
 * Two people's links can be the same without their ids.
 */
export const linkMark = (path: string) =>
  isUnsubscribePage(path) ? {link: Math.random().toString(36).slice(2, 10)} : {}

/**
 * The id in a link to our unsubscribe page, and undefined for any other page.
 *
 * We take it out of the address at once, because analytics read addresses. This
 * keeps it for a reload of the same page, in this tab only.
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
