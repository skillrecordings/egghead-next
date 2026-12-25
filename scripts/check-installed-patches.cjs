// Runs before the build. Fails it when a patch in `patches/` isn't in every
// installed copy of its package. Vercel installs over a restored
// `node_modules`, and pnpm can report success there while a copy is still
// unpatched.
//
// It reads the patch files themselves, so a new patch needs no change here.
// The same check is in badass-courses/egghead.
const {existsSync, readFileSync, readdirSync, realpathSync} = require('fs')
const path = require('path')

const lines = (text) => text.replace(/\r\n/g, '\n').split('\n')

/** What each patched file must contain: every hunk as it reads afterwards. */
function patchedFiles(diff) {
  const files = []
  let left = {old: 0, new: 0}
  let block = []
  for (const line of lines(diff)) {
    if (left.old > 0 || left.new > 0) {
      const mark = line[0] ?? ' '
      if (mark === '\\') continue
      if (mark !== '+') left.old--
      if (mark !== '-') {
        left.new--
        block.push(line.slice(1))
      }
      if (left.old === 0 && left.new === 0)
        files[files.length - 1].blocks.push(block.join('\n'))
      continue
    }
    const target = /^\+\+\+ (.+)$/.exec(line)?.[1]
    if (target) {
      if (!target.startsWith('b/'))
        throw new Error(`Can't check a patch that removes a file`)
      files.push({file: target.slice(2), blocks: []})
    }
    const hunk = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(line)
    if (hunk) {
      left = {old: Number(hunk[1] ?? 1), new: Number(hunk[2] ?? 1)}
      block = []
    }
  }
  return files
}

/** pnpm names a patch file after its package: `@scope__name@1.2.3.patch`. */
function readPatches(root) {
  const folder = path.join(root, 'patches')
  if (!existsSync(folder)) return []
  return readdirSync(folder)
    .filter((file) => file.endsWith('.patch'))
    .sort()
    .map((file) => {
      const files = patchedFiles(readFileSync(path.join(folder, file), 'utf8'))
      if (files.length === 0 || files.some((entry) => !entry.blocks.length))
        throw new Error(`patches/${file} has nothing to check`)
      return {id: file.slice(0, -'.patch'.length).replace('__', '/'), files}
    })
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

function checkInstalledPatches(root) {
  const patches = readPatches(root)
  const copies = new Map(patches.map((patch) => [patch.id, []]))
  for (const folder of linkedPackages(root)) {
    const file = path.join(folder, 'package.json')
    if (!existsSync(file)) continue
    const {name, version} = JSON.parse(readFileSync(file, 'utf8'))
    copies.get(`${name}@${version}`)?.push(folder)
  }
  const errors = []
  const passed = []
  for (const {id, files} of patches) {
    const folders = copies.get(id)
    if (folders.length === 0)
      errors.push(`${id} has a patch but isn't installed.`)
    const before = errors.length
    for (const folder of folders) {
      const missing = files.filter(({file, blocks}) => {
        const installed = path.join(folder, file)
        if (!existsSync(installed)) return true
        const text = lines(readFileSync(installed, 'utf8')).join('\n')
        return blocks.some((block) => !text.includes(block))
      })
      if (missing.length > 0)
        errors.push(
          `${id} is installed without its patch in ` +
            `${path.relative(root, folder)}: ` +
            missing.map((entry) => entry.file).join(', '),
        )
    }
    if (errors.length === before && folders.length > 0)
      passed.push(
        `${id} (${folders.length} ${folders.length === 1 ? 'copy' : 'copies'})`,
      )
  }
  return {errors, passed}
}

module.exports = {checkInstalledPatches, patchedFiles}

if (require.main === module) {
  const {errors, passed} = checkInstalledPatches(path.resolve(__dirname, '..'))
  if (errors.length > 0) {
    console.error(
      `Patch check failed:\n${errors.join('\n')}\n` +
        'Install again from an empty node_modules. On Vercel, redeploy without the build cache.',
    )
    process.exitCode = 1
  } else {
    console.log(`Patch check passed: ${passed.join(', ') || 'no patches'}`)
  }
}
