// Runs before the build. Fails it when a patch listed under
// `patchedDependencies` isn't in every installed copy of its package. Vercel
// installs over a restored `node_modules`, and pnpm can report success there
// while a copy is still unpatched.
//
// It reads the patch files themselves, so a new patch needs no change here.
// The same check is in badass-courses/egghead.
const {existsSync, readFileSync, readdirSync, realpathSync} = require('fs')
const path = require('path')

const lines = (text) => text.replace(/\r\n/g, '\n').split('\n')

/** Whether `text` has `block` as whole lines, one after another. */
const has = (text, block) => `\n${text}\n`.includes(`\n${block}\n`)

/** What each patched file must contain: every hunk as it reads afterwards. */
function patchedFiles(diff, name) {
  const files = []
  let left = {old: 0, new: 0}
  let before = []
  let after = []
  for (const line of lines(diff)) {
    if (left.old > 0 || left.new > 0) {
      const mark = line[0] ?? ' '
      if (mark === '\\') continue
      if (mark !== '+') {
        left.old--
        before.push(line.slice(1))
      }
      if (mark !== '-') {
        left.new--
        after.push(line.slice(1))
      }
      if (left.old > 0 || left.new > 0) continue
      const block = after.join('\n')
      if (has(before.join('\n'), block))
        throw new Error(
          `${name} has a hunk that only removes lines, so the check can't tell it from the original. Leave a comment where they were.`,
        )
      files[files.length - 1].blocks.push(block)
      continue
    }
    const target = /^\+\+\+ (.+)$/.exec(line)?.[1]
    if (target) {
      if (!target.startsWith('b/'))
        throw new Error(`${name} removes a file, which isn't checked`)
      files.push({file: target.slice(2), blocks: []})
    }
    const hunk = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(line)
    if (hunk) {
      left = {old: Number(hunk[1] ?? 1), new: Number(hunk[2] ?? 1)}
      before = []
      after = []
    }
  }
  return files
}

/** pnpm's own list, `pnpm.patchedDependencies` in package.json: package and
 * patch file. */
function listedPatches(root) {
  const {pnpm} = JSON.parse(
    readFileSync(path.join(root, 'package.json'), 'utf8'),
  )
  return Object.entries(pnpm?.patchedDependencies ?? {}).map(([id, file]) => ({
    id,
    file,
  }))
}

function readPatches(root) {
  return listedPatches(root).map(({id, file}) => {
    if (!/.@\d+\.\d+\.\d+[^\s|]*$/.test(id))
      throw new Error(
        `${id} is patched without one exact version, so the check can't find it`,
      )
    const files = patchedFiles(
      readFileSync(path.join(root, file), 'utf8'),
      file,
    )
    if (files.length === 0 || files.some((entry) => !entry.blocks.length))
      throw new Error(`${file} has nothing to check`)
    return {id, files}
  })
}

/** Files in `patches/` that pnpm was never told about, so it never applies them. */
function unlistedPatches(root) {
  const folder = path.join(root, 'patches')
  if (!existsSync(folder)) return []
  const listed = new Set(
    listedPatches(root).map(({file}) => path.join(root, file)),
  )
  return readdirSync(folder)
    .filter(
      (file) => file.endsWith('.patch') && !listed.has(path.join(folder, file)),
    )
    .sort()
}

function subfolders(folder) {
  if (!existsSync(folder)) return []
  return readdirSync(folder, {withFileTypes: true})
    .filter(
      (entry) =>
        !entry.name.startsWith('.') &&
        (entry.isDirectory() || entry.isSymbolicLink()),
    )
    .map((entry) => path.join(folder, entry.name))
}

/** Every package folder something links to. pnpm can leave old copies behind in
 * `.pnpm` that nothing links to. Those never reach a build, so they don't count. */
function linkedPackages(root) {
  const found = new Set()
  const seen = new Set()
  const queue = [
    path.join(root, 'node_modules'),
    path.join(root, 'node_modules', '.pnpm', 'node_modules'),
  ]
  for (let folder = queue.pop(); folder; folder = queue.pop()) {
    if (seen.has(folder)) continue
    seen.add(folder)
    const entries = subfolders(folder).flatMap((child) =>
      path.basename(child).startsWith('@') ? subfolders(child) : [child],
    )
    for (const entry of entries) {
      if (!existsSync(entry)) continue
      const real = realpathSync(entry)
      if (found.has(real)) continue
      found.add(real)
      // Its own dependencies: nested, or beside it in pnpm's store folder.
      queue.push(path.join(real, 'node_modules'))
      const beside = real.lastIndexOf(`${path.sep}node_modules${path.sep}`)
      if (beside !== -1)
        queue.push(path.join(real.slice(0, beside), 'node_modules'))
    }
  }
  return found
}

function checkInstalledPatches(folder) {
  const root = realpathSync(folder)
  const patches = readPatches(root)
  const copies = new Map(patches.map((patch) => [patch.id, []]))
  for (const copy of linkedPackages(root)) {
    const file = path.join(copy, 'package.json')
    if (!existsSync(file)) continue
    const {name, version} = JSON.parse(readFileSync(file, 'utf8'))
    copies.get(`${name}@${version}`)?.push(copy)
  }
  const errors = unlistedPatches(root).map(
    (file) =>
      `patches/${file} isn't listed under patchedDependencies, so pnpm never applies it. List it or delete it.`,
  )
  const unpatched = []
  const passed = []
  for (const {id, files} of patches) {
    const folders = copies.get(id)
    if (folders.length === 0)
      errors.push(`${id} has a patch but isn't installed.`)
    const before = unpatched.length
    for (const copy of folders) {
      const missing = files.filter(({file, blocks}) => {
        const installed = path.join(copy, file)
        if (!existsSync(installed)) return true
        const text = lines(readFileSync(installed, 'utf8')).join('\n')
        return blocks.some((block) => !has(text, block))
      })
      if (missing.length > 0)
        unpatched.push(
          `${id} is installed without its patch in ` +
            `${path.relative(root, copy)}: ` +
            missing.map((entry) => entry.file).join(', '),
        )
    }
    if (unpatched.length === before && folders.length > 0)
      passed.push(
        `${id} (${folders.length} ${folders.length === 1 ? 'copy' : 'copies'})`,
      )
  }
  return {errors, passed, unpatched}
}

module.exports = {checkInstalledPatches, patchedFiles}

if (require.main === module) {
  // Another folder can be named, for the tests.
  const {errors, passed, unpatched} = checkInstalledPatches(
    process.argv[2] ?? path.resolve(__dirname, '..'),
  )
  if (errors.length + unpatched.length > 0) {
    console.error(['Patch check failed:', ...errors, ...unpatched].join('\n'))
    if (unpatched.length > 0)
      console.error(
        'Install again from an empty node_modules. On Vercel, redeploy without the build cache: ' +
          "a plain redeploy restores this node_modules, and Next's own cache of the old code.",
      )
    process.exitCode = 1
  } else {
    console.log(`Patch check passed: ${passed.join(', ') || 'no patches'}`)
  }
}
