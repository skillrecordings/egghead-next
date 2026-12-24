import {execFileSync} from 'node:child_process'
import {NextRequest} from 'next/server'
import {middleware} from '@/middleware'

// Use Node's ESM loader for next.config.mjs, which Jest doesn't transform.
test('the articles index takes precedence over legacy article slugs on production only', () => {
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
    for (const [url, location] of [
      ['https://egghead.io/articles', 'https://egghead.io/q?type=article'],
      ['https://egghead.io/articles/', 'https://egghead.io/articles'],
      ['https://egghead.io/articles/recording-a-great-coding-screencast', 'https://app.egghead.io/articles/recording-a-great-coding-screencast'],
      ['https://beta.egghead.io/articles', null],
    ]) {
      const response = await resolve({url, nextConfig, headers: {host: new URL(url).host}})
      assert.equal(response.status, location ? 308 : 200, url)
      assert.equal(response.headers.get('location'), location, url)
    }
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

test('beta sends the original articles path to production temporarily', async () => {
  const response = await middleware(
    new NextRequest('https://beta.egghead.io/articles'),
  )
  expect(response.status).toBe(307)
  expect(response.headers.get('location')).toBe('https://egghead.io/articles')
})
