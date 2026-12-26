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

  const isActiveAccountMember = userAccounts?.some(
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

  const subscription = account?.subscriptions?.find(isRunningPlan)
  const giftExpiration = subscription?.current_period_end
  const isGiftExpired = isPast(new Date(giftExpiration))
  const isGiftMembership = subscription?.type === 'gift' && !isGiftExpired

  const isTeamMember = isActiveAccountMember && !isAccountOwner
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
    accountOwner: userAccounts?.find((account: any) => account?.owner)?.owner,
  })
  console.debug()

  return {
    account,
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
    accountOwner: userAccounts?.find((account: any) => account?.owner)?.owner,
  }
}
