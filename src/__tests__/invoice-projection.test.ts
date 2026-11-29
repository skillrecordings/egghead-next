import {projectInvoice} from '@/lib/invoice-projection'

const transaction = {
  id: 'txn_1',
  created: 1700000000,
  amount: 2500,
  source: {
    id: 'ch_1',
    billing_details: {name: 'Private Name', email: 'private@example.com'},
    invoice: {customer_email: 'private@example.com', customer_address: {}},
  },
}

describe('projectInvoice', () => {
  it('keeps only what the invoice page renders', () => {
    const out = projectInvoice(transaction, [
      {
        id: 'il_1',
        description: 'egghead Pro',
        price: {unit_amount: 2500, product: 'prod_x'},
        plan: {amount: 2500},
        quantity: 1,
        amount: 2500,
        metadata: {secret: 'x'},
      },
    ])
    expect(out).toEqual({
      transaction: {created: 1700000000, amount: 2500, source: {id: 'ch_1'}},
      lineItems: [
        {
          id: 'il_1',
          description: 'egghead Pro',
          price: {unit_amount: 2500},
          plan: {amount: 2500},
          quantity: 1,
          amount: 2500,
        },
      ],
    })
  })

  it('never carries customer details', () => {
    const json = JSON.stringify(projectInvoice(transaction, []))
    expect(json).not.toContain('private@example.com')
    expect(json).not.toContain('Private Name')
  })

  it('handles a charge line with no plan', () => {
    const out = projectInvoice(transaction, [
      {description: 'workshop', price: {unit_amount: 9900}, quantity: 1, amount: 9900},
    ])
    expect(out.lineItems[0].plan).toEqual({amount: null})
  })
})
