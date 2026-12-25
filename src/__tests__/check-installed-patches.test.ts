/** @jest-environment node */
import {spawnSync} from 'child_process'
import {mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync} from 'fs'
import {tmpdir} from 'os'
import path from 'path'
import {checkInstalledPatches} from '../../scripts/check-installed-patches.cjs'

const HEAD =
  'diff --git a/dist/time.js b/dist/time.js\n--- a/dist/time.js\n+++ b/dist/time.js\n'
const ORIGINAL = 'start\nif (!seconds) {\nend\n'
const PATCHED = 'start\n// zero is a time\nif (seconds === null) {\nend\n'
const PATCH = `${HEAD}@@ -1,3 +1,4 @@
 start
-if (!seconds) {
+// zero is a time
+if (seconds === null) {
 end
`
const FILE = 'patches/@scope__time@1.0.0.patch'
const listed = (id: string, file: string) =>
  JSON.stringify({pnpm: {patchedDependencies: {[id]: file}}})
const LISTED = listed('@scope/time@1.0.0', FILE)
const APP = 'node_modules/@scope/time'

const home = (copy: string) =>
  `node_modules/.pnpm/${copy}/node_modules/@scope/time`
type Install = {
  /** Folders in `.pnpm`, and what their `dist/time.js` holds. */
  copies?: Record<string, string>
  /** Links to those folders. */
  links?: Record<string, string>
  config?: string
  patches?: Record<string, string>
}
/** A pnpm-shaped install in a folder of its own, reached through a link, as
 * temporary folders are on a Mac. */
function installed<Result>(
  input: Install,
  use: (root: string) => Result,
): Result {
  const {
    copies = {one: PATCHED},
    links = {[APP]: 'one'},
    config = LISTED,
  } = input
  const root = mkdtempSync(path.join(tmpdir(), 'installed-patches-'))
  const link = `${root}-link`
  const write = (file: string, text: string) => {
    mkdirSync(path.dirname(path.join(root, file)), {recursive: true})
    writeFileSync(path.join(root, file), text)
  }
  try {
    write('package.json', config)
    for (const [file, text] of Object.entries(input.patches ?? {[FILE]: PATCH}))
      write(file, text)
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
    symlinkSync(root, link)
    return use(link)
  } finally {
    rmSync(link, {force: true})
    rmSync(root, {recursive: true})
  }
}
const check = (input: Install) => installed(input, checkInstalledPatches)
const refuses = (input: Install, why: RegExp) =>
  expect(() => check(input)).toThrow(why)
const PASSED = {
  errors: [],
  passed: ['@scope/time@1.0.0 (1 copy)'],
  unpatched: [],
}

test('a patched install passes, whatever its line endings', () => {
  for (const text of [PATCHED, PATCHED.replace(/\n/g, '\r\n')])
    expect(check({copies: {one: text}})).toEqual(PASSED)
})

test('an unpatched copy fails and is named', () => {
  expect(check({copies: {one: ORIGINAL}}).unpatched).toEqual([
    '@scope/time@1.0.0 is installed without its patch in node_modules/.pnpm/one/node_modules/@scope/time: dist/time.js',
  ])
})

test('one unpatched copy fails even when another is patched', () => {
  const {unpatched} = check({
    copies: {one: PATCHED, two: ORIGINAL},
    links: {[APP]: 'one', 'node_modules/other-time': 'two'},
  })
  expect(unpatched).toHaveLength(1)
  expect(unpatched[0]).toContain('.pnpm/two/')
})

test('a copy only another package depends on is checked too', () => {
  const {unpatched} = check({
    copies: {one: PATCHED, two: ORIGINAL},
    links: {
      [APP]: 'one',
      'node_modules/.pnpm/one/node_modules/other-time': 'two',
    },
  })
  expect(unpatched).toHaveLength(1)
})

test('an old copy that nothing links to is ignored', () => {
  expect(check({copies: {one: PATCHED, old: ORIGINAL}})).toEqual(PASSED)
})

test('every hunk in a file has to be there', () => {
  const patches = {
    [FILE]: `${PATCH}@@ -8,2 +9,2 @@\n late\n-old end\n+new end\n`,
  }
  expect(
    check({patches, copies: {one: `${PATCHED}middle\nlate\nnew end\n`}}),
  ).toEqual(PASSED)
  for (const text of [
    `${PATCHED}late\nold end\n`,
    `${ORIGINAL}late\nnew end\n`,
  ])
    expect(check({patches, copies: {one: text}}).unpatched).toHaveLength(1)
})

test('only whole lines count', () => {
  const {unpatched} = check({copies: {one: PATCHED.replace('end', 'ending')}})
  expect(unpatched).toHaveLength(1)
})

test("a patch is found where pnpm's list says it is", () => {
  const config = listed('@scope/time@1.0.0', 'fixes/time.patch')
  const patches = {'fixes/time.patch': PATCH}
  expect(check({config, patches})).toEqual(PASSED)
  expect(
    check({config, patches, copies: {one: ORIGINAL}}).unpatched,
  ).toHaveLength(1)
})

test('a patch file pnpm was never told about gets its own message', () => {
  expect(check({config: '{}'})).toEqual({
    errors: [
      "patches/@scope__time@1.0.0.patch isn't listed under patchedDependencies, so pnpm never applies it. List it or delete it.",
    ],
    passed: [],
    unpatched: [],
  })
})

test("a patch for a package that isn't installed fails", () => {
  expect(check({copies: {}, links: {}}).errors).toEqual([
    "@scope/time@1.0.0 has a patch but isn't installed.",
  ])
})

test("a patch it can't judge is refused", () => {
  const patch = (text: string) => ({patches: {[FILE]: text}})
  // The original already reads "start, middle", so this could never fail.
  refuses(
    patch(`${HEAD}@@ -1,3 +1,2 @@\n start\n middle\n-end\n`),
    /only removes lines/,
  )
  refuses(patch('--- a/old.js\n+++ /dev/null\n'), /removes a file/)
  refuses(patch('just a note\n'), /has nothing to check/)
  refuses({config: listed('@scope/time', FILE)}, /without one exact version/)
})

test("the script's exit code stops a build", () => {
  const script = path.resolve(
    __dirname,
    '../../scripts/check-installed-patches.cjs',
  )
  const run = (input: Install) =>
    installed(input, (root) =>
      spawnSync(process.execPath, [script, root], {encoding: 'utf8'}),
    )
  const good = run({})
  expect(good.status).toBe(0)
  expect(good.stdout).toBe('Patch check passed: @scope/time@1.0.0 (1 copy)\n')
  const bad = run({copies: {one: ORIGINAL}})
  expect(bad.status).toBe(1)
  expect(bad.stderr).toMatch(/without its patch[^]*without the build cache/)
  const unlisted = run({config: '{}'})
  expect(unlisted.status).toBe(1)
  expect(unlisted.stderr).not.toMatch(/build cache/)
})

test("this repo's own install has every patch", () => {
  const {errors, unpatched} = checkInstalledPatches(
    path.resolve(__dirname, '../..'),
  )
  expect([...errors, ...unpatched]).toEqual([])
})
