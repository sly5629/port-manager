const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { execFile, spawn } = require('node:child_process')
const { promisify } = require('node:util')

const runningProjects = new Map()
const execFileAsync = promisify(execFile)
const STARTUP_TIMEOUT_MS = 15000
const STARTUP_POLL_MS = 350
const FALLBACK_PATHS = [
  '/opt/homebrew/bin',
  '/opt/homebrew/sbin',
  '/usr/local/bin',
  '/usr/local/sbin',
  '/usr/bin',
  '/bin',
  '/usr/sbin',
  '/sbin',
]
let loginShellPathPromise = null

function projectsFile(userDataPath) {
  return path.join(userDataPath, 'projects.json')
}

function normalizePorts(value) {
  if (Array.isArray(value)) return value.map(Number).filter((port) => Number.isInteger(port) && port > 0)
  return String(value || '')
    .split(',')
    .map((item) => Number(item.trim()))
    .filter((port) => Number.isInteger(port) && port > 0)
}

function normalizeProject(payload) {
  const id = String(payload?.id || randomUUID())
  const name = String(payload?.name || '').trim()
  const cwd = String(payload?.cwd || '').trim()
  const command = String(payload?.command || '').trim()
  const ports = normalizePorts(payload?.ports)

  if (!name) throw new Error('项目名称不能为空')
  if (!cwd) throw new Error('项目目录不能为空')
  if (!command) throw new Error('启动命令不能为空')
  if (!path.isAbsolute(cwd)) throw new Error('项目目录必须是绝对路径')

  return { id, name, cwd, command, ports }
}

function localIpAddress() {
  const interfaces = os.networkInterfaces()
  for (const entries of Object.values(interfaces)) {
    for (const item of entries || []) {
      if (item.family === 'IPv4' && !item.internal) return item.address
    }
  }
  return ''
}

function uniquePath(value) {
  return [...new Set(String(value || '').split(':').filter(Boolean))].join(':')
}

function loginShellPath() {
  if (!loginShellPathPromise) {
    const shell = process.env.SHELL || os.userInfo().shell || '/bin/zsh'
    loginShellPathPromise = execFileAsync(shell, ['-lc', 'printf %s "$PATH"'], {
      timeout: 2500,
      maxBuffer: 1024 * 16,
    })
      .then(({ stdout }) => stdout.trim())
      .catch(() => '')
  }
  return loginShellPathPromise
}

async function launchEnv() {
  const shellPath = await loginShellPath()
  const pathValue = uniquePath([process.env.PATH, shellPath, ...FALLBACK_PATHS].filter(Boolean).join(':'))
  return {
    ...process.env,
    PATH: pathValue,
  }
}

function parsePortFromLsofName(name) {
  const match = name.match(/:(\d+)(?:\s|$)/)
  return match ? Number(match[1]) : null
}

function parseAddressFromLsofName(name) {
  const port = parsePortFromLsofName(name)
  if (!port) return name
  return name.replace(new RegExp(`:${port}(?:\\s.*)?$`), '')
}

async function listConfiguredListeners(ports) {
  if (!ports.length) return []

  try {
    const { stdout } = await execFileAsync('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-F', 'pcn'], {
      timeout: 2500,
      maxBuffer: 1024 * 512,
    })
    const wanted = new Set(ports)
    const rows = []
    let pid = 0
    let processName = ''

    for (const line of stdout.split('\n').filter(Boolean)) {
      const type = line[0]
      const value = line.slice(1)
      if (type === 'p') pid = Number(value)
      if (type === 'c') processName = value
      if (type === 'n') {
        const port = parsePortFromLsofName(value)
        if (pid && processName && port && wanted.has(port)) {
          rows.push({ pid, process: processName, address: parseAddressFromLsofName(value), port })
        }
      }
    }

    return Array.from(new Map(rows.map((row) => [`${row.pid}-${row.address}-${row.port}`, row])).values())
  } catch {
    return []
  }
}

function urlsForListeners(listeners) {
  const ip = localIpAddress()
  const localHosts = new Set(['*', '0.0.0.0', '::', '[::]', '::1', '[::1]', '127.0.0.1', 'localhost'])
  const publicHosts = new Set(['*', '0.0.0.0', '::', '[::]'])
  const localUrls = new Set()
  const ipUrls = new Set()

  for (const item of listeners) {
    const address = item.address.replace(/^\[|\]$/g, '')
    if (localHosts.has(item.address) || localHosts.has(address)) {
      localUrls.add(`http://localhost:${item.port}`)
    }
    if (ip && (publicHosts.has(item.address) || publicHosts.has(address) || address === ip)) {
      ipUrls.add(`http://${ip}:${item.port}`)
    }
  }

  return {
    localUrls: [...localUrls],
    ipUrls: [...ipUrls],
  }
}

function listenerSummary(listeners) {
  const ports = [...new Set(listeners.map((item) => item.port))].sort((a, b) => a - b)
  const pids = [...new Set(listeners.map((item) => item.pid))].sort((a, b) => a - b)
  return {
    pid: pids[0] || null,
    pids,
    text: ports.length ? `已检测到配置端口运行中：${ports.map((port) => `:${port}`).join(' / ')}` : '',
  }
}

function delay(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}

async function waitForProjectListeners(project, runtime) {
  const startedAt = Date.now()
  while (Date.now() - startedAt < STARTUP_TIMEOUT_MS) {
    const listeners = await listConfiguredListeners(project.ports)
    if (listeners.length) return listeners
    if (runtime.exited) break
    await delay(STARTUP_POLL_MS)
  }
  return []
}

async function readProjects(userDataPath) {
  try {
    const text = await fs.readFile(projectsFile(userDataPath), 'utf8')
    const data = JSON.parse(text)
    return Array.isArray(data) ? data.map(normalizeProject) : []
  } catch (err) {
    if (err?.code === 'ENOENT') return []
    throw err
  }
}

async function writeProjects(userDataPath, projects) {
  await fs.mkdir(userDataPath, { recursive: true })
  await fs.writeFile(projectsFile(userDataPath), JSON.stringify(projects, null, 2), 'utf8')
}

async function withRuntime(project) {
  const runtime = runningProjects.get(project.id)
  const listeners = await listConfiguredListeners(project.ports)
  if (runtime && !listeners.length && runtime.exited) {
    runningProjects.delete(project.id)
  }
  const activeRuntime = listeners.length && runtime ? runtime : null
  const detected = listenerSummary(listeners)
  const urls = urlsForListeners(listeners)

  return {
    ...project,
    ...urls,
    running: listeners.length > 0,
    pid: activeRuntime?.pid || detected.pid,
    startedAt: activeRuntime?.startedAt || '',
    lastOutput: activeRuntime?.lastOutput?.length ? activeRuntime.lastOutput : detected.text ? [detected.text] : [],
  }
}

async function listProjects(userDataPath) {
  const projects = await readProjects(userDataPath)
  return Promise.all(projects.map(withRuntime))
}

async function saveProject(userDataPath, payload) {
  const project = normalizeProject(payload)
  await fs.access(project.cwd)
  const projects = await readProjects(userDataPath)
  const next = [...projects.filter((item) => item.id !== project.id), project].sort((a, b) =>
    a.name.localeCompare(b.name),
  )
  await writeProjects(userDataPath, next)
  return withRuntime(project)
}

async function removeProject(userDataPath, id) {
  const projectId = String(id || '')
  if (runningProjects.has(projectId)) throw new Error('项目运行中，请先停止')
  const projects = await readProjects(userDataPath)
  await writeProjects(
    userDataPath,
    projects.filter((item) => item.id !== projectId),
  )
  return { ok: true }
}

function appendOutput(runtime, chunk) {
  const lines = String(chunk)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  runtime.lastOutput.push(...lines)
  runtime.lastOutput = runtime.lastOutput.slice(-20)
}

async function startProject(userDataPath, id) {
  const projectId = String(id || '')
  const projects = await readProjects(userDataPath)
  const project = projects.find((item) => item.id === projectId)
  if (!project) throw new Error('项目不存在')
  if (runningProjects.has(projectId)) return withRuntime(project)
  if (!project.ports.length) throw new Error('请先配置项目启动后会监听的端口')

  await fs.access(project.cwd)
  const occupied = await listConfiguredListeners(project.ports)
  if (occupied.length) {
    return withRuntime(project)
  }

  const child = spawn(project.command, {
    cwd: project.cwd,
    shell: true,
    detached: true,
    env: await launchEnv(),
  })

  const runtime = {
    child,
    pid: child.pid,
    startedAt: new Date().toISOString(),
    lastOutput: [],
    exited: false,
    exitCode: null,
  }
  runningProjects.set(project.id, runtime)

  child.stdout?.on('data', (chunk) => appendOutput(runtime, chunk))
  child.stderr?.on('data', (chunk) => appendOutput(runtime, chunk))
  child.on('exit', (code) => {
    runtime.exited = true
    runtime.exitCode = code
  })

  const listeners = await waitForProjectListeners(project, runtime)
  if (!listeners.length) {
    runningProjects.delete(project.id)
    if (!runtime.exited) {
      try {
        process.kill(-runtime.pid, 'SIGTERM')
      } catch {
        runtime.child.kill('SIGTERM')
      }
    }
    const detail = runtime.lastOutput.at(-1)
    throw new Error(detail ? `项目未监听配置端口：${detail}` : '项目启动后未监听配置端口')
  }

  return withRuntime(project)
}

async function stopProject(userDataPath, id) {
  const projectId = String(id || '')
  const projects = await readProjects(userDataPath)
  const project = projects.find((item) => item.id === projectId)
  const runtime = runningProjects.get(projectId)
  if (!runtime && !project) return { ok: true }

  if (runtime) {
    try {
      process.kill(-runtime.pid, 'SIGTERM')
    } catch {
      runtime.child.kill('SIGTERM')
    }
    runningProjects.delete(projectId)
    return { ok: true }
  }

  const listeners = await listConfiguredListeners(project.ports)
  for (const pid of new Set(listeners.map((item) => item.pid))) {
    try {
      process.kill(pid, 'SIGTERM')
    } catch {
      // Process may have exited between detection and stop.
    }
  }
  return { ok: true }
}

module.exports = {
  listProjects,
  saveProject,
  removeProject,
  startProject,
  stopProject,
}
