/** Plans Rails and Stripe still count as a membership. A failed payment makes a
 * plan `past_due`: the member still has it, and needs a way to pay or cancel. */
const RUNNING_PLAN_STATUSES = ['active', 'trialing', 'past_due']

export const isRunningPlan = (
  plan: {status?: string | null} | null | undefined,
): boolean => RUNNING_PLAN_STATUSES.includes(plan?.status ?? '')
