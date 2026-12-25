let sentTo = ''

/** Tells the "check your inbox" page who the link went to, not its address. */
export function setSignInEmail(email: string) {
  sentTo = email
}

export function getSignInEmail() {
  return sentTo
}
