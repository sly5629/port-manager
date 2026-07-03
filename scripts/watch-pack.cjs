const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')

const root = path.resolve(__dirname, '..')
const watchTargets = [
  'electron',
  'src',
  'public',
  'index.html',
  'package.json',
  'package-lock.json',
  'vite.config.ts',
  'tsconfig.json',
  'tsconfig.app.json',
  'tsconfig.node.json',
].map((item) => path.join(root, item))

let timer = null
let packing = false
let pending = false

function timestamp() {
  return new Date().toLocaleTimeString('zh-CN', { hour12: false })
}

function runPack(reason) {
  if (packing) {
    pending = true
    console.log(`[${timestamp()}] Change queued while packing: ${reason}`)
    return
  }

  packing = true
  pending = false
  console.log(`[${timestamp()}] Running npm run pack (${reason})`)

  const child = spawn('npm', ['run', 'pack'], {
    cwd: root,
    stdio: 'inherit',
    shell: false,
  })

  child.on('exit', (code) => {
    packing = false
    console.log(`[${timestamp()}] npm run pack exited with code ${code}`)
    if (pending) runPack('queued changes')
  })
}

function schedulePack(reason) {
  clearTimeout(timer)
  timer = setTimeout(() => runPack(reason), 600)
}

for (const target of watchTargets) {
  if (!fs.existsSync(target)) continue
  fs.watch(target, { recursive: fs.statSync(target).isDirectory() }, (_event, filename) => {
    const changed = filename ? path.join(path.basename(target), filename.toString()) : path.basename(target)
    schedulePack(changed)
  })
}

console.log(`[${timestamp()}] Watching project changes. Run Ctrl+C to stop.`)
