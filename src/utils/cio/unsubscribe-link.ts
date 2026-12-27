import {isValidCioId} from '@/utils/cio/cio-id'
import {saveCioIdFromLink} from '@/utils/cio/save-cio-id-cookie'
import {isPageForOne, mailLinkId} from '@/utils/one-time-address'

declare global {
  interface Window {
    /** For a browser that keeps nothing. */
    __unsubscribeLink?: {address: string; id: string}
  }
}

// One for each address, so that going back finds the id of that link.
const keyOf = (address: string) => `unsubscribe_link:${address}`

/**
 * Takes over who the email link that opened this page was sent to. Whoever
 * needs it first calls this, and after that it does nothing.
 *
 * The page's first script takes the id out of the address, because analytics
 * read addresses. On /unsubscribed and /confirmed it puts a random `link` in its
 * place: two people's links can be the same without their ids. This keeps the id
 * for that address, in this tab only.
 */
export function takeMailLink() {
  const id = mailLinkId()
  if (!isValidCioId(id)) return
  saveCioIdFromLink(id)

  const {pathname, search} = window.location
  if (!isPageForOne(pathname)) return
  const link = {address: pathname + search, id}
  window.__unsubscribeLink = link
  try {
    sessionStorage.setItem(keyOf(link.address), JSON.stringify(link))
  } catch {
    // Then a reload doesn't know it.
  }
}

/**
 * Who the link to this address was for, on /unsubscribed or /confirmed.
 * Undefined if it never said, and null if we don't know: the id was empty or
 * can't be anybody's, or another browser opened the link. Then the page must not
 * take somebody else.
 */
export function unsubscribeLinkId(address: string) {
  let link = window.__unsubscribeLink
  try {
    link = JSON.parse(sessionStorage.getItem(keyOf(address)) ?? 'null') ?? link
  } catch {
    // The same.
  }
  if (link?.address === address && isValidCioId(link.id)) return link.id
  return /[?&](?:link|cio_id)=/.test(address) ? null : undefined
}

const backKeyOf = (address: string) => `unsubscribe_back:${address}`

/**
 * Remembers that somebody wants our newsletters again after all, so that a
 * reload or going back doesn't undo it. Opening the email link once more gives
 * the page another `link`, and that counts again. Without a `link` we couldn't
 * tell the two apart.
 */
export function keepTakenBack(address: string, id: string) {
  if (!/[?&]link=/.test(address)) return
  try {
    sessionStorage.setItem(backKeyOf(address), id)
  } catch {
    // Then a reload counts as opening the link again.
  }
}

/** Who took it back at this address, if anybody did. */
export function takenBackBy(address: string) {
  try {
    return sessionStorage.getItem(backKeyOf(address))
  } catch {
    return null
  }
}
