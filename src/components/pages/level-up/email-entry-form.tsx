import * as React from 'react'
import {track} from '@/utils/analytics'
import EmailForm from '../../cta/email/email-form'
import useCio from '@/hooks/use-cio'
import {useViewer} from '@/context/viewer-context'
import {submitInterest} from '@/utils/cio/submit-interest'

const EmailEntryForm: React.FC<React.PropsWithChildren<unknown>> = () => {
  const {subscriber, cioIdentify} = useCio()
  const {viewer} = useViewer()

  const onSubmit = async (values: any) => {
    const {email} = values

    const id = subscriber?.id || viewer?.contact_id
    const answer = {career_chat: 'yes'}

    if (id) {
      cioIdentify(id, {
        email: subscriber?.email || viewer?.email || email,
        ...answer,
      })
    } else {
      await submitInterest(email, answer)
    }
    track('submitted email', {
      location: 'level-up',
    })
  }

  return (
    <div className="flex flex-col items-center p-16 my-16 bg-gray-100 dark:bg-gray-800 rounded-lg">
      <EmailForm
        className="w-full mx-auto flex flex-col items-center justify-center text-white"
        label="Email address"
        formClassName="max-w-xs md:max-w-sm mx-auto w-full"
        button="chat with egghead"
        onSubmit={onSubmit}
      >
        <div className="text-center">
          <h1 className="text-black dark:text-white text-2xl leading-tighter tracking-tight font-light text-center max-w-xl mx-auto">
            Let's chat about <strong className="font-bold">your career</strong>.
          </h1>
          <p className="font-normal text-blue-600 dark:text-blue-300 sm:text-lg text-base mt-4">
            Enter your email and we'll be in touch.
          </p>
        </div>
      </EmailForm>
    </div>
  )
}

export default EmailEntryForm
