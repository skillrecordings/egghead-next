import {isPast} from 'date-fns'
import {useViewer} from '../context/viewer-context'
import {trpc} from '@/app/_trpc/client'
import {isRunningPlan} from '@/utils/running-plan'

export const useAccount = () => {
  const {viewer} = useViewer()
  const {data: userAccounts, status: accountLoadingStatus} =
    trpc.user.accountsForCurrent.useQuery()

  const isInstructor = viewer?.is_instructor

  const isLifetimeMember = viewer?.roles?.includes('lifetime_subscriber')

  const activeMemberAccount = userAccounts?.find(
    (account: {members: {id: number}[]; subscriptions: {status: string}[]}) => {
      const accountMemberFound = account.members?.find(
        (member: {id: number}) => {
          return member.id === viewer.id
        },
      )

      const accountIsActive = account.subscriptions?.some(isRunningPlan)

      return accountMemberFound && accountIsActive
    },
  )
  const isActiveAccountMember = Boolean(activeMemberAccount)
  const isAccountOwner = userAccounts?.some(
    (account: {owner: {id: number}}) => {
      return account.owner?.id === viewer.id
    },
  )

  const isTeamAccountOwner = userAccounts?.some(
    (account: {owner: {id: number}; capacity: number}) => {
      return account.owner?.id === viewer.id && account.capacity > 1
    },
  )

  const account =
    isAccountOwner &&
    userAccounts?.find(
      (account: {owner: {id: number}; subscriptions: {status: string}[]}) => {
        return (
          account.owner?.id === viewer.id &&
          account.subscriptions?.some(isRunningPlan)
        )
      },
    )

  /** Somebody else's team, or a second account of their own, that still runs. */
  const hasOtherRunningAccount = Boolean(
    userAccounts?.some(
      (other: {subscriptions?: {status: string}[]}) =>
        other !== account && other.subscriptions?.some(isRunningPlan),
    ),
  )

  const subscription = account?.subscriptions?.find(isRunningPlan)
  const giftExpiration = subscription?.current_period_end
  const isGiftExpired = isPast(new Date(giftExpiration))
  const isGiftMembership = subscription?.type === 'gift' && !isGiftExpired

  // An ended plan of their own doesn't take them off somebody else's team.
  const isTeamMember = isActiveAccountMember && !account
  const accountOwner = (
    activeMemberAccount ??
    userAccounts?.find((candidate: any) => candidate?.owner)
  )?.owner
  const hasStripeAccount = Boolean(account?.stripe_customer_id)

  let isDisabled = [
    'incomplete',
    'canceled',
    'incomplete_expired',
    'unpaid',
  ].includes(subscription?.status)

  console.debug()
  console.debug('useAccount', {
    account,
    isActiveAccountMember,
    isTeamAccountOwner,
    isAccountOwner,
    isGiftMembership,
    giftExpiration,
    isTeamMember,
    hasStripeAccount,
    isLifetimeMember,
    accountLoading: accountLoadingStatus === 'loading',
    accountOwner,
  })
  console.debug()

  return {
    account,
    hasOtherRunningAccount,
    isActiveAccountMember,
    isTeamAccountOwner,
    isAccountOwner,
    isGiftMembership,
    giftExpiration,
    isTeamMember,
    hasStripeAccount,
    isDisabled,
    isInstructor,
    isLifetimeMember,
    instructorId: viewer?.instructor_id,
    accountLoading: accountLoadingStatus === 'loading',
    accountOwner,
  }
}
