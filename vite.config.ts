import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { execFile } from 'node:child_process'
import type { IncomingMessage } from 'node:http'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

type PortItem = {
  pid: number
  process: string
  address: string
  port: number
  command: string
  feature: string
  category: string
  risk: '低' | '中' | '高'
  riskReason: string
  stoppable: boolean
}

function inferFeature(processName: string, port: number, command: string) {
  const text = `${processName} ${command}`.toLowerCase()
  const knownPorts: Record<number, { feature: string; category: string }> = {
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

function inferRisk(item: Omit<PortItem, 'risk' | 'riskReason' | 'stoppable'>) {
  const command = item.command.toLowerCase()
  const isPublicListener = item.address === '*' || item.address === '0.0.0.0' || item.address === '[::]'
  const isSystemProcess = command.startsWith('/system/') || command.startsWith('/usr/libexec/')
  const isUnknown = item.category === '未知'

  if (isUnknown && isPublicListener) {
    return { risk: '高' as const, riskReason: '未知服务正在对所有网卡监听' }
  }

  if (isUnknown) {
    return { risk: '中' as const, riskReason: '未识别的本地监听服务' }
  }

  if (isPublicListener && item.category !== '网络') {
    return { risk: '中' as const, riskReason: '服务对所有网卡开放监听' }
  }

  if (isSystemProcess) {
    return { risk: '低' as const, riskReason: '系统或系统组件监听' }
  }

  return { risk: '低' as const, riskReason: '已识别的本地监听服务' }
}

function canStopProcess(item: Omit<PortItem, 'stoppable'>) {
  const command = item.command.toLowerCase()
  if (item.pid === process.pid) return false
  if (command.startsWith('/system/') || command.startsWith('/usr/libexec/')) return false
  return true
}

function parsePortFromName(name: string) {
  const match = name.match(/:(\d+)(?:\s|$)/)
  return match ? Number(match[1]) : null
}

function parseAddressFromName(name: string) {
  const port = parsePortFromName(name)
  if (!port) return name
  return name.replace(new RegExp(`:${port}(?:\\s.*)?$`), '')
}

async function commandForPid(pid: number) {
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

async function listListeningPorts(): Promise<PortItem[]> {
  const { stdout } = await execFileAsync('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-F', 'pcn'], {
    timeout: 5000,
    maxBuffer: 1024 * 1024,
  })
  const lines = stdout.split('\n').filter(Boolean)
  const rows: Array<{ pid: number; process: string; address: string; port: number }> = []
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
        rows.push({
          pid,
          process: processName,
          address: parseAddressFromName(value),
          port,
        })
      }
    }
  }

  const commandMap = new Map<number, string>()
  await Promise.all(
    [...new Set(rows.map((row) => row.pid))].map(async (rowPid) => {
      commandMap.set(rowPid, await commandForPid(rowPid))
    }),
  )

  const uniqueRows = Array.from(
    new Map(rows.map((row) => [`${row.pid}-${row.address}-${row.port}`, row])).values(),
  )

  return uniqueRows
    .map((row) => {
      const command = commandMap.get(row.pid) ?? ''
      const inferred = inferFeature(row.process, row.port, command)
      const base = { ...row, command, ...inferred }
      const risk = inferRisk(base)
      return { ...base, ...risk, stoppable: canStopProcess({ ...base, ...risk }) }
    })
    .sort((a, b) => a.port - b.port || a.process.localeCompare(b.process))
}

async function readJsonBody(req: IncomingMessage) {
  const chunks: Buffer[] = []
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  }
  const body = Buffer.concat(chunks).toString('utf8')
  return body ? JSON.parse(body) : {}
}

async function terminateProcess(pid: number, confirmText: string) {
  if (!Number.isInteger(pid) || pid <= 1) {
    throw new Error('PID 无效')
  }
  if (pid === process.pid) {
    throw new Error('不能停止端口管理工具自身进程')
  }
  if (confirmText !== `停止 ${pid}`) {
    throw new Error(`确认文本必须是：停止 ${pid}`)
  }

  const command = await commandForPid(pid)
  const lowerCommand = command.toLowerCase()
  if (lowerCommand.startsWith('/system/') || lowerCommand.startsWith('/usr/libexec/')) {
    throw new Error('系统进程已被保护，不能从此工具停止')
  }

  process.kill(pid, 'SIGTERM')
}

// https://vite.dev/config/
export default defineConfig({
  base: './',
  plugins: [
    vue(),
    {
      name: 'local-port-scanner',
      configureServer(server) {
        server.middlewares.use('/api/ports', async (_req, res) => {
          try {
            if (_req.url?.startsWith('/kill')) {
              if (_req.method !== 'POST') {
                res.statusCode = 405
                res.setHeader('Content-Type', 'application/json; charset=utf-8')
                res.end(JSON.stringify({ message: 'Method Not Allowed' }))
                return
              }

              const body = await readJsonBody(_req)
              await terminateProcess(Number(body.pid), String(body.confirmText ?? ''))
              res.setHeader('Content-Type', 'application/json; charset=utf-8')
              res.end(JSON.stringify({ ok: true }))
              return
            }

            if (_req.method !== 'GET') {
              res.statusCode = 405
              res.setHeader('Content-Type', 'application/json; charset=utf-8')
              res.end(JSON.stringify({ message: 'Method Not Allowed' }))
              return
            }

            const ports = await listListeningPorts()
            res.setHeader('Content-Type', 'application/json; charset=utf-8')
            res.end(JSON.stringify({ ports, scannedAt: new Date().toISOString() }))
          } catch (error) {
            res.statusCode = 500
            res.setHeader('Content-Type', 'application/json; charset=utf-8')
            res.end(
              JSON.stringify({
                message: error instanceof Error ? error.message : 'Failed to scan ports',
              }),
            )
          }
        })
      },
    },
  ],
  server: {
    host: '127.0.0.1',
  },
})
