/** @jest-environment node */
import {mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync} from 'fs'
import {tmpdir} from 'os'
import path from 'path'
import {
  checkInstalledPatches,
  patchedFiles,
} from '../../scripts/check-installed-patches.cjs'

const ORIGINAL = 'start\nif (!seconds) {\nend\n'
const PATCHED = 'start\n// zero is a time\nif (seconds === null) {\nend\n'
const PATCH = `diff --git a/dist/time.js b/dist/time.js
index 1111111..2222222 100644
--- a/dist/time.js
+++ b/dist/time.js
@@ -1,3 +1,4 @@
 start
-if (!seconds) {
+// zero is a time
+if (seconds === null) {
 end
`

const home = (copy: string) =>
  `node_modules/.pnpm/${copy}/node_modules/@scope/time`
/** A pnpm-shaped install: `copies` are folders in `.pnpm`, `links` point at them. */
function install(
  copies: Record<string, string>,
  links: Record<string, string>,
) {
  const root = mkdtempSync(path.join(tmpdir(), 'installed-patches-'))
  const write = (file: string, text: string) => {
    mkdirSync(path.dirname(path.join(root, file)), {recursive: true})
    writeFileSync(path.join(root, file), text)
  }
  write('patches/@scope__time@1.0.0.patch', PATCH)
  for (const [copy, text] of Object.entries(copies)) {
    write(
      `${home(copy)}/package.json`,
      '{"name":"@scope/time","version":"1.0.0"}',
    )
    write(`${home(copy)}/dist/time.js`, text)
  }
  for (const [link, copy] of Object.entries(links)) {
    mkdirSync(path.dirname(path.join(root, link)), {recursive: true})
    symlinkSync(path.join(root, home(copy)), path.join(root, link))
  }
  return root
}
function check(copies: Record<string, string>, links: Record<string, string>) {
  const root = install(copies, links)
  try {
    return checkInstalledPatches(root)
  } finally {
    rmSync(root, {recursive: true})
  }
}
const APP = 'node_modules/@scope/time'

test('a patched install passes, whatever its line endings', () => {
  for (const text of [PATCHED, PATCHED.replace(/\n/g, '\r\n')])
    expect(check({one: text}, {[APP]: 'one'})).toEqual({
      errors: [],
      passed: ['@scope/time@1.0.0 (1 copy)'],
    })
})

test('an unpatched copy fails and is named', () => {
  expect(check({one: ORIGINAL}, {[APP]: 'one'}).errors).toEqual([
    '@scope/time@1.0.0 is installed without its patch in node_modules/.pnpm/one/node_modules/@scope/time: dist/time.js',
  ])
})

test('one unpatched copy fails even when another is patched', () => {
  const {errors} = check(
    {one: PATCHED, two: ORIGINAL},
    {[APP]: 'one', 'node_modules/other-time': 'two'},
  )
  expect(errors).toHaveLength(1)
  expect(errors[0]).toContain('.pnpm/two/')
})

test('a copy only another package depends on is checked too', () => {
  const {errors} = check(
    {one: PATCHED, two: ORIGINAL},
    {[APP]: 'one', 'node_modules/.pnpm/one/node_modules/other-time': 'two'},
  )
  expect(errors).toHaveLength(1)
})

test('an old copy that nothing links to is ignored', () => {
  expect(check({one: PATCHED, old: ORIGINAL}, {[APP]: 'one'}).errors).toEqual(
    [],
  )
})

test("a patch for a package that isn't installed fails", () => {
  expect(check({}, {}).errors).toEqual([
    "@scope/time@1.0.0 has a patch but isn't installed.",
  ])
})

test('a patch with nothing to check is refused', () => {
  expect(patchedFiles('just a note\n')).toEqual([])
  expect(() => patchedFiles('--- a/old.js\n+++ /dev/null\n')).toThrow(
    'removes a file',
  )
})

test("this repo's own install has every patch", () => {
  expect(
    checkInstalledPatches(path.resolve(__dirname, '../..')).errors,
  ).toEqual([])
})
