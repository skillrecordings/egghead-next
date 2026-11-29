// The invoice page (/invoices/[stripeTransactionId]) renders only these
// fields. The txn_ id in its URL is a link capability, so the API returns
// nothing more: no customer name, email, address, card or metadata
// (Bastion, after sec-20261129-176).

export type InvoiceLineItem = {
  id: string | null
  description: string | null
  price: {unit_amount: number | null}
  plan: {amount: number | null}
  quantity: number | null
  amount: number | null
}

export type InvoiceDetails = {
  transaction: {created: number; amount: number; source: {id: string}}
  lineItems: InvoiceLineItem[]
}

export function projectInvoice(
  transaction: any,
  rawLineItems: any[],
): InvoiceDetails {
  return {
    transaction: {
      created: transaction.created,
      amount: transaction.amount,
      source: {id: transaction.source?.id ?? transaction.source},
    },
    lineItems: rawLineItems.map((item) => ({
      id: item?.id ?? null,
      description: item?.description ?? null,
      price: {unit_amount: item?.price?.unit_amount ?? null},
      plan: {amount: item?.plan?.amount ?? null},
      quantity: item?.quantity ?? null,
      amount: item?.amount ?? null,
    })),
  }
}
