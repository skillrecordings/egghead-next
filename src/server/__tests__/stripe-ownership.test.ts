jest.mock('@/lib/users', () => ({
  loadCurrentUser: jest.fn(),
  loadUserAccounts: jest.fn(),
}))

import {
  assertOwnsStripeCustomer,
  stripeIdOf,
  viewerStripeCustomers,
} from '../stripe-ownership'

const loaders = (user: unknown, accounts: unknown, fail = false) => ({
  loadCurrentUser: jest.fn(async () => {
    if (fail) throw new Error('401')
    return user
  }) as any,
  loadUserAccounts: jest.fn(async () => accounts) as any,
})

describe('viewerStripeCustomers', () => {
  it('refuses a missing token without calling Rails', async () => {
    const l = loaders({id: 1}, [])
    await expect(viewerStripeCustomers(undefined, l)).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    })
    expect(l.loadCurrentUser).not.toHaveBeenCalled()
  })

  it('refuses a token Rails rejects', async () => {
    await expect(
      viewerStripeCustomers('tok', loaders(null, [], true)),
    ).rejects.toMatchObject({code: 'UNAUTHORIZED'})
  })

  it('refuses when Rails returns no user id', async () => {
    await expect(
      viewerStripeCustomers('tok', loaders({}, [])),
    ).rejects.toMatchObject({code: 'UNAUTHORIZED'})
  })

  it("collects the caller's own account customers", async () => {
    const l = loaders({id: 42}, [
      {stripe_customer_id: 'cus_own'},
      {stripe_customer_id: 'cus_team'},
      {stripe_customer_id: null},
    ])
    const viewer = await viewerStripeCustomers('tok', l)
    expect(viewer.userId).toBe(42)
    expect([...viewer.customerIds].sort()).toEqual(['cus_own', 'cus_team'])
    expect(l.loadUserAccounts).toHaveBeenCalledWith({token: 'tok', user_id: 42})
  })
})

describe('assertOwnsStripeCustomer', () => {
  const viewer = {userId: 42, customerIds: new Set(['cus_own'])}

  it('allows an owned customer', () => {
    expect(() => assertOwnsStripeCustomer(viewer, 'cus_own')).not.toThrow()
  })

  it('answers NOT_FOUND for anyone else, or nothing', () => {
    for (const id of ['cus_other', '', null, undefined]) {
      expect(() => assertOwnsStripeCustomer(viewer, id)).toThrow(
        expect.objectContaining({code: 'NOT_FOUND'}),
      )
    }
  })
})

describe('stripeIdOf', () => {
  it('reads ids from strings and expanded objects', () => {
    expect(stripeIdOf('cus_1')).toBe('cus_1')
    expect(stripeIdOf({id: 'cus_2'})).toBe('cus_2')
    expect(stripeIdOf(null)).toBeNull()
  })
})
