import {fetchRequestHandler} from '@trpc/server/adapters/fetch'
import type {NextRequest} from 'next/server'
import {appRouter} from '@/server/routers/_app'
import {prisma} from '@/server/prisma'
import {ACCESS_TOKEN_KEY} from '@/utils/auth'
import {logEvent} from '@/utils/structured-log'

type Prisma = typeof prisma

export type TrpcContext = {
  links?: any
  transformer?: any
  prisma: Prisma
  req?: NextRequest | null
  userId?: number | undefined
  userToken?: string | undefined
}

const handler = (req: NextRequest) =>
  fetchRequestHandler({
    endpoint: '/api/trpc',
    req,
    router: appRouter,
    createContext: () => {
      return {
        prisma,
        req,
        userId: JSON.parse(req?.cookies?.get('eh_user')?.value || '{}').id,
        userToken: req?.cookies?.get(ACCESS_TOKEN_KEY)?.value,
      }
    },
    // A signed-in answer can hold what only that person may see.
    responseMeta: ({ctx}) =>
      ctx?.userToken ? {headers: {'cache-control': 'private, no-store'}} : {},
    onError({error, path}) {
      if (error.code === 'INTERNAL_SERVER_ERROR') {
        // Only these fields: the error itself can hold the caller's request, and
        // its message can quote their cookies.
        const cause = error.cause as
          | {name?: string; code?: unknown; response?: {status?: number}}
          | undefined
        const causeCode = cause?.code
        logEvent('error', 'trpc.internal_error', {
          code: error.code,
          path,
          error_name: cause?.name,
          error_code:
            typeof causeCode === 'string' && causeCode.length <= 40
              ? causeCode
              : undefined,
          upstream_status: cause?.response?.status,
        })
      }
    },
  })

export {handler as GET, handler as POST}
