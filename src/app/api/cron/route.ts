import type {NextRequest} from 'next/server'
import {withAppApiLogging} from '@/lib/logging'
import {isAuthorizedCron} from '@/lib/cron-auth'

async function _GET(req: NextRequest) {
  const authorization = req.headers.get('authorization')
  if (!isAuthorizedCron(authorization, process.env.CRON_SECRET)) {
    return new Response(null, {status: 401})
  }

  await fetch(`${process.env.NEXT_PUBLIC_DEPLOYMENT_URL}/api/inngest`, {
    method: 'PUT',
  })

  return new Response(null, {
    status: 200,
  })
}
export const GET = withAppApiLogging(_GET)
