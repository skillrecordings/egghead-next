import {execFileSync} from 'node:child_process'
import {NextRequest} from 'next/server'
import {middleware} from '@/middleware'

// Use Node's ESM loader for next.config.mjs, which Jest doesn't transform.
test('the articles index and known articles take precedence over the legacy wildcard except on beta', () => {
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
      ['https://egghead.io/articles/unknown-slug', 'https://app.egghead.io/articles/unknown-slug'],
      ['https://beta.egghead.io/articles', null],
    ]) {
      const response = await resolve({url, nextConfig, headers: {host: new URL(url).host}})
      assert.equal(response.status, location ? 308 : 200, url)
      assert.equal(response.headers.get('location'), location, url)
    }
    const check = (host, path) => resolve({url: 'https://' + host + path, nextConfig, headers: {host}})
    for (const [slug, destination, status = 307] of [
      ['new-to-angularjs-start-learning-here', '/q/angularjs'],
      ['recording-a-great-coding-screencast', '/q?q=screencast'],
      ['an-introduction-to-the-angularjs-directive-part-1', '/q/angularjs'],
      ['gentle-introduction-to-the-react-flux-architecture', '/q/flux'],
      ['angularjs-core-services-directive-definition-object-and-ui-router-cheat-sheets', '/q/angularjs'],
      ['get-started-contributing-to-javascript-open-source', '/get-started-contributing-to-java-script-open-source~wxufb', 308],
      ['mastering-react-on-egghead-io', '/q/react'],
      ['comparing-callbags-to-rxjs-for-reactive-programming', '/q/rxjs'],
      ['async-actions-with-redux-sagas', '/q/redux'],
      ['what-is-state-why-do-i-need-to-manage-it', '/q?q=state+management&sortBy=popular'],
    ]) {
      const path = '/articles/' + slug
      const response = await check('egghead.io', path)
      assert.equal(response.status, status, slug)
      assert.equal(response.headers.get('location'), 'https://egghead.io' + destination, slug)
      assert.equal((await check('egghead.io', destination)).headers.get('location'), null, slug)
      assert.equal((await check('beta.egghead.io', path)).headers.get('location'), null, slug)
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
