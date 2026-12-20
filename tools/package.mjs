/**
 * Build the stand-alone package: the game plus a launcher, for players who do
 * not have Node.
 *
 * Run from the repo root (npm run package builds first):
 *
 *   node tools/package.mjs
 *
 * It writes release/ABGate.zip (git-ignored): the contents of dist/ under one
 * ABGate/ folder, with serve.ps1 and 启动游戏.bat from tools/launcher/ next to
 * index.html. Players unzip it anywhere and double-click the .bat, which runs
 * the static server in serve.ps1 and opens the browser. A server is needed
 * because browsers refuse module scripts and fetch() over file://.
 *
 * dist/ keeps Vite's root base, so the launcher has to serve the package from
 * the server root, as it does. Hosting dist/ under a sub-path instead (a
 * GitHub Pages project site) needs `base: './'` in a vite.config.ts first.
 */

import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { strToU8, zipSync } from 'fflate'

const repoRoot = fileURLToPath(new URL('../', import.meta.url))
const distDir = path.join(repoRoot, 'dist')
const launcherDir = path.join(repoRoot, 'tools', 'launcher')

// The one folder inside the zip, so that unzipping never spills files.
const FOLDER = 'ABGate'
// Shipped with Windows line endings: the repository keeps LF, cmd.exe was
// written for CRLF.
const BATCH_FILE = '启动游戏.bat'

/** Every file under `dir` as [path relative to dir, contents], depth first. */
async function readTree(dir, prefix = '') {
  const files = []
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const relative = prefix + entry.name
    if (entry.isDirectory()) {
      files.push(...(await readTree(path.join(dir, entry.name), `${relative}/`)))
    } else {
      files.push([relative, await readFile(path.join(dir, entry.name))])
    }
  }
  return files
}

function fail(message) {
  console.error(message)
  process.exit(1)
}

const site = await readTree(distDir).catch((error) =>
  fail(`Cannot read dist/: run npm run build first (${error.message})`),
)
if (!site.some(([name]) => name === 'index.html')) {
  fail('dist/ has no index.html: run npm run build first.')
}

const batch = (await readFile(path.join(launcherDir, BATCH_FILE), 'utf8')).replace(/\r?\n/g, '\r\n')
const server = await readFile(path.join(launcherDir, 'serve.ps1'))

const entries = Object.fromEntries([
  ...site.map(([name, data]) => [`${FOLDER}/${name}`, data]),
  [`${FOLDER}/serve.ps1`, server],
  [`${FOLDER}/${BATCH_FILE}`, strToU8(batch)],
])
const outPath = path.join(repoRoot, 'release', `${FOLDER}.zip`)
const zip = zipSync(entries)
await mkdir(path.dirname(outPath), { recursive: true })
await writeFile(outPath, zip)

const count = site.length + 2
console.log(
  `wrote ${path.relative(repoRoot, outPath).split(path.sep).join('/')} ` +
    `(${count} files, ${(zip.length / 1024 / 1024).toFixed(1)} MB): ` +
    `unzip and double-click ${BATCH_FILE}`,
)
