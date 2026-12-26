import UserLayout from '@/components/pages/user/components/user-layout'
import {redirect} from 'next/navigation'
import {getAccountViewer} from './account-viewer'
import {isRunningPlan} from '@/utils/running-plan'
import {Providers} from '../providers'
import ServerHeaderShell from '@/components/app/header/server-header-shell'
import Main from '@/components/app/app-main'
import Footer from '@/components/app/app-footer'
import '@/styles/index.css'

export default async function UserPageLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const viewer = await getAccountViewer()
  // The client viewer gate hides child redirects when Rails refuses a login.
  if (viewer.status === 'guest') redirect('/login')
  const user = viewer.status === 'member' ? viewer.user : undefined

  const isTeamAccountOwner = user?.memberships?.some(
    (membership: {owner: {email: string}; status: string}) => {
      return (
        membership?.owner?.email === user.email && isRunningPlan(membership)
      )
    },
  )

  return (
    <html>
      <body>
        <div className="flex flex-col min-h-screen">
          <Providers>
            <ServerHeaderShell route="/user" />
            <Main>
              <UserLayout
                isTeamAccountOwner={isTeamAccountOwner}
                isInstructor={user?.is_instructor}
                requireViewer
              >
                {children}
              </UserLayout>
            </Main>
            <Footer />
          </Providers>
        </div>
      </body>
    </html>
  )
}
