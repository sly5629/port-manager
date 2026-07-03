const { execFile } = require('node:child_process')
const { promisify } = require('node:util')

const execFileAsync = promisify(execFile)
const COMMON_DEV_PORTS = new Map([
  [3000, 'React/Next/Node 默认端口'],
  [5173, 'Vite 默认端口'],
  [5174, 'Vite 备用端口'],
  [5188, 'Ports 开发面板'],
  [7000, '本地 API/开发服务'],
  [8000, 'Python/本地 Web 服务'],
  [8080, 'Java/通用 Web 服务'],
])
const HTTP_CANDIDATE_CATEGORIES = new Set(['Web', '开发'])

function inferFeature(processName, port, command) {
  const text = `${processName} ${command}`.toLowerCase()
  const knownPorts = {
    22: { feature: 'SSH 远程登录', category: '系统' },
    53: { feature: 'DNS 解析/代理', category: '网络' },
    80: { feature: 'HTTP Web 服务', category: 'Web' },
    443: { feature: 'HTTPS Web 服务', category: 'Web' },
    3000: { feature: '前端/Node 开发服务', category: '开发' },
    3306: { feature: 'MySQL 数据库', category: '数据库' },
    5000: { feature: '本地应用/API 服务', category: '开发' },
    5173: { feature: 'Vite 前端开发服务', category: '开发' },
    5174: { feature: 'Vite 前端开发服务', category: '开发' },
    5432: { feature: 'PostgreSQL 数据库', category: '数据库' },
    6379: { feature: 'Redis 缓存/数据库', category: '数据库' },
    7000: { feature: '本地应用/API 服务', category: '开发' },
    7890: { feature: '代理服务', category: '网络' },
    7897: { feature: '代理服务', category: '网络' },
    8080: { feature: 'HTTP 应用/API 服务', category: 'Web' },
    9200: { feature: 'Elasticsearch 服务', category: '数据库' },
    27017: { feature: 'MongoDB 数据库', category: '数据库' },
  }

  if (knownPorts[port]) return knownPorts[port]
  if (text.includes('code helper')) return { feature: '编辑器扩展/后台服务', category: '开发' }
  if (text.includes('codex')) return { feature: 'Codex 本地服务', category: '开发' }
  if (text.includes('idea') || text.includes('intellij')) {
    return { feature: 'JetBrains IDE 本地服务', category: '开发' }
  }
  if (text.includes('baidunetdisk') || text.includes('netdisk')) {
    return { feature: '网盘本地服务', category: '应用' }
  }
  if (text.includes('neteasemusic')) return { feature: '音乐应用本地服务', category: '应用' }
  if (text.includes('wechat') || text.includes('qq')) return { feature: '桌面应用本地服务', category: '应用' }
  if (text.includes('vite')) return { feature: 'Vite 前端开发服务', category: '开发' }
  if (text.includes('node')) return { feature: 'Node.js 本地服务', category: '开发' }
  if (text.includes('python')) return { feature: 'Python 本地服务', category: '开发' }
  if (text.includes('java')) return { feature: 'Java 本地服务', category: '开发' }
  if (text.includes('mysql')) return { feature: 'MySQL 数据库', category: '数据库' }
  if (text.includes('postgres')) return { feature: 'PostgreSQL 数据库', category: '数据库' }
  if (text.includes('redis')) return { feature: 'Redis 缓存/数据库', category: '数据库' }
  if (text.includes('docker')) return { feature: 'Docker 管理的服务', category: '运行时' }
  if (text.includes('clash') || text.includes('mihomo') || text.includes('proxy')) {
    return { feature: '代理/网络服务', category: '网络' }
  }

  return { feature: '未知本地监听服务', category: '未知' }
}

function basename(value) {
  return value.split('/').filter(Boolean).at(-1) || value
}

function inferProject(command, processName) {
  if (!command) return processName

  const viteMatch = command.match(/(?:node\s+)?(.+?)\/node_modules\/\.bin\/vite(?:\s|$)/)
  if (viteMatch?.[1]) return basename(viteMatch[1])

  const nodeModulesMatch = command.match(/(.+?)\/node_modules\//)
  if (nodeModulesMatch?.[1]) return basename(nodeModulesMatch[1])

  const packageManagerMatch = command.match(/(?:npm|pnpm|yarn|bun)(?:\s+\S+)*\s+(?:--prefix\s+)?(\/Users\/\S+)/)
  if (packageManagerMatch?.[1]) return basename(packageManagerMatch[1])

  const userPathMatch = command.match(/\/Users\/[^ ]+/)
  if (userPathMatch) {
    const parts = userPathMatch[0].split('/').filter(Boolean)
    const fileLike = /\.[cm]?[jt]sx?$|\.py$|\.go$|\.jar$|\.rb$|\.php$|\.rs$/.test(parts.at(-1) || '')
    return fileLike ? parts.at(-2) || processName : parts.at(-1) || processName
  }

  return processName
}

function commandName(command, processName) {
  const first = command.split(' ')[0]
  return first ? basename(first) : processName
}

function urlForPort(item) {
  const address = item.address.replace(/^\[|\]$/g, '')
  const localHosts = new Set(['*', '0.0.0.0', '::', '::1', '127.0.0.1', 'localhost'])
  if (!localHosts.has(address)) return ''
  return `http://127.0.0.1:${item.port}`
}

async function checkHttpHealth(url) {
  if (!url) return { healthStatus: '未知', healthLabel: '非本机 HTTP 候选', healthLatencyMs: null, healthStatusCode: null }

  const startedAt = Date.now()
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 900)

  try {
    const response = await fetch(url, {
      method: 'GET',
      redirect: 'manual',
      signal: controller.signal,
    })
    return {
      healthStatus: response.status >= 500 ? '异常' : '正常',
      healthLabel: `HTTP ${response.status}`,
      healthLatencyMs: Date.now() - startedAt,
      healthStatusCode: response.status,
    }
  } catch {
    return {
      healthStatus: '无响应',
      healthLabel: 'HTTP 不通',
      healthLatencyMs: Date.now() - startedAt,
      healthStatusCode: null,
    }
  } finally {
    clearTimeout(timeout)
  }
}

function inferConflict(item) {
  const expected = COMMON_DEV_PORTS.get(item.port)
  if (!expected) return { conflict: false, conflictReason: '' }
  if (!item.stoppable) return { conflict: false, conflictReason: `${expected} 正在被受保护进程使用` }
  return {
    conflict: true,
    conflictReason: `${expected} 已被 ${item.projectName || item.process} 占用`,
  }
}

function inferRisk(item) {
  const command = item.command.toLowerCase()
  const isPublicListener = item.address === '*' || item.address === '0.0.0.0' || item.address === '[::]'
  const isSystemProcess = command.startsWith('/system/') || command.startsWith('/usr/libexec/')
  const isUnknown = item.category === '未知'

  if (isUnknown && isPublicListener) return { risk: '高', riskReason: '未知服务正在对所有网卡监听' }
  if (isUnknown) return { risk: '中', riskReason: '未识别的本地监听服务' }
  if (isPublicListener && item.category !== '网络') return { risk: '中', riskReason: '服务对所有网卡开放监听' }
  if (isSystemProcess) return { risk: '低', riskReason: '系统或系统组件监听' }
  return { risk: '低', riskReason: '已识别的本地监听服务' }
}

function canStopProcess(item) {
  const command = item.command.toLowerCase()
  if (item.pid === process.pid) return false
  if (command.startsWith('/system/') || command.startsWith('/usr/libexec/')) return false
  return true
}

function parsePortFromName(name) {
  const match = name.match(/:(\d+)(?:\s|$)/)
  return match ? Number(match[1]) : null
}

function parseAddressFromName(name) {
  const port = parsePortFromName(name)
  if (!port) return name
  return name.replace(new RegExp(`:${port}(?:\\s.*)?$`), '')
}

async function commandForPid(pid) {
  try {
    const { stdout } = await execFileAsync('ps', ['-p', String(pid), '-o', 'command='], {
      timeout: 1500,
      maxBuffer: 1024 * 64,
    })
    return stdout.trim()
  } catch {
    return ''
  }
}

async function listListeningPorts() {
  const { stdout } = await execFileAsync('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-F', 'pcn'], {
    timeout: 5000,
    maxBuffer: 1024 * 1024,
  })
  const lines = stdout.split('\n').filter(Boolean)
  const rows = []
  let pid = 0
  let processName = ''

  for (const line of lines) {
    const type = line[0]
    const value = line.slice(1)
    if (type === 'p') pid = Number(value)
    if (type === 'c') processName = value
    if (type === 'n') {
      const port = parsePortFromName(value)
      if (pid && processName && port) {
        rows.push({ pid, process: processName, address: parseAddressFromName(value), port })
      }
    }
  }

  const commandMap = new Map()
  await Promise.all(
    [...new Set(rows.map((row) => row.pid))].map(async (rowPid) => {
      commandMap.set(rowPid, await commandForPid(rowPid))
    }),
  )

  const uniqueRows = Array.from(
    new Map(rows.map((row) => [`${row.pid}-${row.address}-${row.port}`, row])).values(),
  )

  const enriched = uniqueRows
    .map((row) => {
      const command = commandMap.get(row.pid) || ''
      const inferred = inferFeature(row.process, row.port, command)
      const base = { ...row, command, ...inferred }
      const risk = inferRisk(base)
      const projectName = inferProject(command, row.process)
      const serviceName = commandName(command, row.process)
      const withRisk = { ...base, ...risk }
      const stoppable = canStopProcess(withRisk)
      const localUrl = urlForPort(row)
      const openUrl = HTTP_CANDIDATE_CATEGORIES.has(inferred.category) ? localUrl : ''
      const withMeta = {
        ...withRisk,
        projectName,
        serviceName,
        url: openUrl,
        stoppable,
      }
      return { ...withMeta, ...inferConflict(withMeta) }
    })
    .sort((a, b) => a.port - b.port || a.process.localeCompare(b.process))

  const healthMap = new Map()
  await Promise.all(
    enriched.map(async (item) => {
      const key = `${item.pid}-${item.address}-${item.port}`
      if (!item.url) {
        healthMap.set(key, {
          healthStatus: '未知',
          healthLabel: '非 HTTP 服务',
          healthLatencyMs: null,
          healthStatusCode: null,
        })
        return
      }
      healthMap.set(key, await checkHttpHealth(item.url))
    }),
  )

  return enriched.map((item) => ({
    ...item,
    ...healthMap.get(`${item.pid}-${item.address}-${item.port}`),
  }))
}

async function terminateProcess(pid, confirmText) {
  if (!Number.isInteger(pid) || pid <= 1) throw new Error('PID 无效')
  if (pid === process.pid) throw new Error('不能停止端口管理工具自身进程')
  if (confirmText !== `停止 ${pid}`) throw new Error(`确认文本必须是：停止 ${pid}`)

  const command = await commandForPid(pid)
  const lowerCommand = command.toLowerCase()
  if (lowerCommand.startsWith('/system/') || lowerCommand.startsWith('/usr/libexec/')) {
    throw new Error('系统进程已被保护，不能从此工具停止')
  }

  process.kill(pid, 'SIGTERM')
}

module.exports = {
  listListeningPorts,
  terminateProcess,
}
