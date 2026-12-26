import * as React from 'react'

const EmailConfirmation: React.FunctionComponent<
  React.PropsWithChildren<{
    className?: string
  }>
> = ({
  children,
  className = 'flex flex-col items-center justify-center max-w-screen-md min-h-screen py-32 mx-auto sm:py-40',
}) => (
  <div className="container">
    <div className={className}>
      <div className="prose dark:prose-dark dark:prose-a:text-blue-300 prose-a:text-blue-500 hide-toc">
        {children}
      </div>
    </div>
  </div>
)

export default EmailConfirmation
