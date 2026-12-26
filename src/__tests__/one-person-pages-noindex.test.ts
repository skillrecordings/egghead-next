import {execFileSync} from 'node:child_process'

// Use Node's ESM loader for next.config.mjs, which Jest doesn't transform.
test('pages for one person ask search engines not to list them, and no others', () => {
  execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
    import assert from 'node:assert/strict'
    import configure from './next.config.mjs'
    import {unstable_getResponseFromNextConfig as resolve} from 'next/experimental/testing/server.js'
    const nextConfig = configure('phase-production-build', {defaultConfig: {}})
    const robots = async (path) =>
      (await resolve({url: 'https://egghead.io' + path, nextConfig})).headers.get('x-robots-tag')
    for (const path of [
      '/workshop/invoice/ch_1',
      '/workshop/cursor/invoice/ch_1',
      '/workshop/claude-code/invoice/ch_1',
      '/invoices/ch_1',
      '/invoices',
      '/gifts/claim/a',
      '/team-invite/a',
      '/account-ownership-transfer/a',
      '/email-change-request/a',
      '/editor_invites/a/accept',
      '/discord/callback',
      '/redirect',
    ])
      assert.equal(await robots(path), 'noindex', path)
    for (const path of [
      '/',
      '/workshop/cursor',
      '/workshop/invoices-explained',
      '/redirects-in-react',
      '/gifts',
      '/discord',
      '/courses/invoices',
    ])
      assert.equal(await robots(path), null, path)
  `,
    ],
    {
      env: {
        ...process.env,
        NEXT_PUBLIC_DEPLOYMENT_URL: 'https://egghead.io',
        NEXT_PUBLIC_AUTH_DOMAIN: 'https://app.egghead.io',
      },
    },
  )
})
