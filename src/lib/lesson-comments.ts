import axios from '@/utils/configured-axios'
import {getGraphQLClient} from '../utils/configured-graphql-client'
import getAccessTokenFromCookie from '../utils/get-access-token-from-cookie'
import {logEvent, type LogContext} from '@/utils/structured-log'

export type Comment = {
  title?: string
  comment: string
  role?: string
}

export async function saveCommentForLesson(slug: string, comment: Comment) {
  return await axios
    .post(
      `${process.env.NEXT_PUBLIC_AUTH_DOMAIN}/api/v1/lessons/${slug}/comments`,
      {comment},
    )
    .then(({data}) => data)
}

type GraphQLComment = {
  comment: string
  commentable_id: number
  commentable_type: string
  created_at: string
  id: number
  is_commentable_owner: boolean
  state: string
  user: {
    avatar_url: string
    full_name: string
    instructor: {
      first_name: string
    }
  }
}

export async function loadLessonComments(
  slug: string,
  token?: string,
  logContext: LogContext = {},
  options: {onFailure?: (error: unknown) => void} = {},
): Promise<GraphQLComment[]> {
  token = token || getAccessTokenFromCookie()
  const graphQLClient = getGraphQLClient(token)

  const variables = {
    slug: slug,
  }

  const query = /* GraphQL */ `
    query getLessonComments($slug: String!) {
      lesson_comments(slug: $slug) {
        comment
        commentable_id
        commentable_type
        created_at
        id
        is_commentable_owner
        state
        user {
          avatar_url
          full_name
          instructor {
            first_name
          }
        }
      }
    }
  `

  const start = Date.now()
  try {
    const {lesson_comments} = await graphQLClient.request(query, variables)

    logEvent(
      'info',
      'lesson.loadLessonComments.summary',
      {
        slug,
        comments_count: lesson_comments?.length ?? 0,
        duration_ms: Date.now() - start,
      },
      logContext,
    )
    return lesson_comments
  } catch (e) {
    if (options.onFailure) {
      options.onFailure(e)
    } else {
      logEvent(
        'warn',
        'lesson.loadLessonComments.error',
        {slug, duration_ms: Date.now() - start},
        logContext,
      )
    }

    return []
  }
}
