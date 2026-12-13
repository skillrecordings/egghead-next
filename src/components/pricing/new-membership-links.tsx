import * as React from 'react'
import {membershipSite} from '@/lib/individual-checkout'

export default function NewMembershipLinks({lesson}: {lesson?: string}) {
  const path = lesson ? '/lessons/' + encodeURIComponent(lesson) : '/courses'
  return (
    <p className="mx-auto my-4 max-w-sm text-center text-sm">
      Joined on the new egghead?{' '}
      <a className="underline" href={membershipSite + path}>
        {lesson ? 'Watch this lesson' : 'Watch courses'}
      </a>{' '}
      or{' '}
      <a className="underline" href={membershipSite + '/profile'}>
        manage your membership
      </a>{' '}
      there.
    </p>
  )
}
