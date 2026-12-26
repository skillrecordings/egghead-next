import {ONE_TIME_ADDRESS_SCRIPT} from '@/utils/one-time-address'
import {STORAGE_FALLBACK_SCRIPT} from '@/utils/storage-fallback'

export default function RootLayout({children}: {children: React.ReactNode}) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{__html: ONE_TIME_ADDRESS_SCRIPT}} />
        <script dangerouslySetInnerHTML={{__html: STORAGE_FALLBACK_SCRIPT}} />
        <script
          dangerouslySetInnerHTML={{
            __html: 'window.__DEBUG_LOG = window.__DEBUG_LOG || [];',
          }}
        />
      </head>
      <body>{children}</body>
    </html>
  )
}
