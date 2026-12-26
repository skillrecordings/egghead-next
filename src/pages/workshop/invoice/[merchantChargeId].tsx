import {WorkshopInvoice} from '@/components/workshop/shared/invoices/workshop-invoice'
import {withSSRLogging} from '@/lib/logging'
import {workshopInvoiceProps} from '@/lib/workshop-invoice'

export const getServerSideProps = withSSRLogging(workshopInvoiceProps)

export default WorkshopInvoice
