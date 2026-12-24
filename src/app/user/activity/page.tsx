import {redirect} from 'next/navigation'
import {ActivityTabContent} from '@/components/pages/user'
import {loadUserCompletedCourses, loadUserProgress} from '@/lib/users'
import {logEvent} from '@/utils/structured-log'
import {accountErrorFields, getAccountViewer} from '../account-viewer'

const unavailable = (
  <p role="alert">
    We couldn’t load your activity.{' '}
    <a className="underline" href="/user/activity">
      Try again
    </a>
  </p>
)

const Activity = async () => {
  const viewer = await getAccountViewer()
  if (viewer.status === 'guest') redirect('/login')
  if (viewer.status === 'unavailable') return unavailable

  const {user, token: eggheadToken} = viewer
  const activity = await Promise.all([
    loadUserCompletedCourses(eggheadToken),
    loadUserProgress(user.id, 1, 5, eggheadToken),
  ]).catch((error: unknown) => {
    logEvent('warn', 'account.activity.unavailable', accountErrorFields(error))
    return null
  })
  if (!activity) return unavailable
  const [courses, userProgress] = activity

  if (
    !Array.isArray(courses?.completeCourses) ||
    !Array.isArray(userProgress?.progress?.data)
  ) {
    logEvent('warn', 'account.activity.unavailable', {
      http_status: null,
      error_name: 'InvalidActivityResponse',
    })
    return unavailable
  }

  return (
    <div className="w-full">
      <ActivityTabContent
        completeCourses={courses.completeCourses}
        userProgress={userProgress}
      />
    </div>
  )
}

export default Activity
