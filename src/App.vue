<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'

type Risk = '低' | '中' | '高'

type PortItem = {
  pid: number
  process: string
  address: string
  port: number
  command: string
  feature: string
  category: string
  projectName: string
  serviceName: string
  url: string
  healthStatus: '正常' | '异常' | '无响应' | '未知'
  healthLabel: string
  healthLatencyMs: number | null
  healthStatusCode: number | null
  conflict: boolean
  conflictReason: string
  risk: Risk
  riskReason: string
  stoppable: boolean
}

type ProjectGroup = {
  name: string
  items: PortItem[]
  openCount: number
  conflictCount: number
  unhealthyCount: number
}

type LaunchProject = {
  id: string
  name: string
  cwd: string
  command: string
  ports: number[]
  localUrls: string[]
  ipUrls: string[]
  running: boolean
  pid: number | null
  startedAt: string
  lastOutput: string[]
}

declare global {
  interface Window {
    portManager?: {
      listPorts: () => Promise<{ ports: PortItem[]; scannedAt: string }>
      stopProcess: (payload: { pid: number; confirmText: string }) => Promise<{ ok: boolean }>
      openUrl: (payload: { url: string }) => Promise<{ ok: boolean }>
      listProjects: () => Promise<{ projects: LaunchProject[] }>
      saveProject: (payload: {
        id?: string
        name: string
        cwd: string
        command: string
        ports: string
      }) => Promise<{ project: LaunchProject }>
      removeProject: (payload: { id: string }) => Promise<{ ok: boolean }>
      startProject: (payload: { id: string }) => Promise<{ project: LaunchProject }>
      stopProject: (payload: { id: string }) => Promise<{ ok: boolean }>
      selectProjectDirectory: () => Promise<{ canceled: boolean; path: string }>
      onVisible: (callback: () => void) => () => void
      hide: () => Promise<void>
      quit: () => Promise<void>
    }
  }
}

const ports = ref<PortItem[]>([])
const scannedAt = ref('')
const loading = ref(false)
const error = ref('')
const query = ref('')
const showAll = ref(false)
const launcherExpanded = ref(false)
const localServicesExpanded = ref(false)
const expandedKey = ref('')
const expandedGroups = ref<Set<string>>(new Set())
const expandedLaunchProjects = ref<Set<string>>(new Set())
const projects = ref<LaunchProject[]>([])
const projectLoading = ref(false)
const projectError = ref('')
const projectModalOpen = ref(false)
const projectSaving = ref(false)
const projectForm = ref({
  id: '',
  name: '',
  cwd: '',
  command: '',
  ports: '',
})
const stopTarget = ref<PortItem | null>(null)
const stopConfirmText = ref('')
const stopping = ref(false)
const isDesktop = Boolean(window.portManager)

const filteredPorts = computed(() => {
  const keyword = query.value.trim().toLowerCase()
  const source = showAll.value ? ports.value : ports.value.filter((item) => item.category === '开发')
  return source.filter((item) => {
    return (
      !keyword ||
      String(item.port).includes(keyword) ||
      String(item.pid).includes(keyword) ||
      item.process.toLowerCase().includes(keyword) ||
      item.projectName.toLowerCase().includes(keyword) ||
      item.serviceName.toLowerCase().includes(keyword) ||
      item.healthLabel.toLowerCase().includes(keyword) ||
      item.feature.toLowerCase().includes(keyword) ||
      item.command.toLowerCase().includes(keyword)
    )
  })
})

const visiblePorts = computed(() => filteredPorts.value.slice(0, showAll.value ? 80 : 24))

const projectGroups = computed<ProjectGroup[]>(() => {
  const groups = new Map<string, PortItem[]>()
  for (const item of visiblePorts.value) {
    const name = item.projectName || item.process
    groups.set(name, [...(groups.get(name) || []), item])
  }

  return [...groups.entries()]
    .map(([name, items]) => ({
      name,
      items,
      openCount: items.filter((item) => item.url).length,
      conflictCount: items.filter((item) => item.conflict).length,
      unhealthyCount: items.filter((item) => item.healthStatus === '异常' || item.healthStatus === '无响应').length,
    }))
    .sort((a, b) => b.conflictCount - a.conflictCount || b.unhealthyCount - a.unhealthyCount || a.name.localeCompare(b.name))
})

const riskSummary = computed(() => {
  return ports.value.reduce<Record<Risk, number>>(
    (summary, item) => {
      summary[item.risk] += 1
      return summary
    },
    { 低: 0, 中: 0, 高: 0 },
  )
})

const stopConfirmExpected = computed(() => (stopTarget.value ? `停止 ${stopTarget.value.pid}` : ''))

const runningProjectCount = computed(() => projects.value.filter((project) => project.running).length)

function itemKey(item: PortItem) {
  return `${item.pid}-${item.address}-${item.port}`
}

function projectSummary(project: LaunchProject) {
  const ports = project.ports.length ? project.ports.map((port) => `:${port}`).join(' / ') : '未配置端口'
  const output = project.lastOutput.at(-1)?.trim()
  return output ? `${ports} · ${output}` : ports
}

function toggleLauncher() {
  launcherExpanded.value = !launcherExpanded.value
}

function toggleLocalServices() {
  localServicesExpanded.value = !localServicesExpanded.value
}

function isLaunchProjectExpanded(projectId: string) {
  return expandedLaunchProjects.value.has(projectId)
}

function toggleLaunchProject(projectId: string) {
  const next = new Set(expandedLaunchProjects.value)
  if (next.has(projectId)) {
    next.delete(projectId)
  } else {
    next.add(projectId)
  }
  expandedLaunchProjects.value = next
}

function isGroupExpanded(groupName: string) {
  return expandedGroups.value.has(groupName)
}

function toggleGroup(groupName: string) {
  const next = new Set(expandedGroups.value)
  if (next.has(groupName)) {
    next.delete(groupName)
  } else {
    next.add(groupName)
  }
  expandedGroups.value = next
}

async function refreshPorts() {
  loading.value = true
  error.value = ''
  try {
    if (window.portManager) {
      const data = await window.portManager.listPorts()
      ports.value = data.ports
      scannedAt.value = data.scannedAt
      return
    }

    const response = await fetch('/api/ports')
    const data = await response.json()
    if (!response.ok) throw new Error(data.message || '端口扫描失败')
    ports.value = data.ports
    scannedAt.value = data.scannedAt
  } catch (err) {
    error.value = err instanceof Error ? err.message : '端口扫描失败'
  } finally {
    loading.value = false
  }
}

async function loadProjects() {
  projectLoading.value = true
  projectError.value = ''
  try {
    const data = await window.portManager?.listProjects()
    projects.value = data?.projects || []
  } catch (err) {
    projectError.value = err instanceof Error ? err.message : '项目配置读取失败'
  } finally {
    projectLoading.value = false
  }
}

function openProjectModal() {
  projectForm.value = { id: '', name: '', cwd: '', command: '', ports: '' }
  projectError.value = ''
  projectModalOpen.value = true
}

function editLaunchProject(project: LaunchProject) {
  projectForm.value = {
    id: project.id,
    name: project.name,
    cwd: project.cwd,
    command: project.command,
    ports: project.ports.join(', '),
  }
  projectError.value = ''
  projectModalOpen.value = true
}

async function saveLaunchProject() {
  projectSaving.value = true
  projectError.value = ''
  try {
    await window.portManager?.saveProject({
      id: projectForm.value.id || undefined,
      name: projectForm.value.name.trim(),
      cwd: projectForm.value.cwd.trim(),
      command: projectForm.value.command.trim(),
      ports: projectForm.value.ports.trim(),
    })
    projectModalOpen.value = false
    await loadProjects()
  } catch (err) {
    projectError.value = err instanceof Error ? err.message : '项目保存失败'
  } finally {
    projectSaving.value = false
  }
}

async function selectProjectDirectory() {
  projectError.value = ''
  try {
    const result = await window.portManager?.selectProjectDirectory()
    if (result && !result.canceled && result.path) {
      projectForm.value.cwd = result.path
      if (!projectForm.value.name) {
        projectForm.value.name = result.path.split('/').filter(Boolean).at(-1) || ''
      }
    }
  } catch (err) {
    projectError.value = err instanceof Error ? err.message : '目录选择失败'
  }
}

async function startLaunchProject(project: LaunchProject) {
  projectError.value = ''
  try {
    await window.portManager?.startProject({ id: project.id })
    await loadProjects()
    await refreshPorts()
  } catch (err) {
    projectError.value = err instanceof Error ? err.message : '项目启动失败'
  }
}

async function stopLaunchProject(project: LaunchProject) {
  projectError.value = ''
  try {
    await window.portManager?.stopProject({ id: project.id })
    await loadProjects()
    await refreshPorts()
  } catch (err) {
    projectError.value = err instanceof Error ? err.message : '项目停止失败'
  }
}

async function removeLaunchProject(project: LaunchProject) {
  projectError.value = ''
  try {
    await window.portManager?.removeProject({ id: project.id })
    await loadProjects()
  } catch (err) {
    projectError.value = err instanceof Error ? err.message : '项目删除失败'
  }
}

function formatTime(value: string) {
  if (!value) return '未扫描'
  return new Intl.DateTimeFormat('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(new Date(value))
}

function toggleExpanded(item: PortItem) {
  const key = itemKey(item)
  expandedKey.value = expandedKey.value === key ? '' : key
}

function openStopDialog(item: PortItem) {
  stopTarget.value = item
  stopConfirmText.value = ''
}

function fillStopConfirm() {
  stopConfirmText.value = stopConfirmExpected.value
}

async function openService(item: PortItem) {
  if (!item.url) return
  error.value = ''
  try {
    if (window.portManager) {
      await window.portManager.openUrl({ url: item.url })
      return
    }
    window.open(item.url, '_blank', 'noopener,noreferrer')
  } catch (err) {
    error.value = err instanceof Error ? err.message : '打开本地服务失败'
  }
}

async function openProjectUrl(url: string) {
  projectError.value = ''
  try {
    await window.portManager?.openUrl({ url })
  } catch (err) {
    projectError.value = err instanceof Error ? err.message : '打开访问地址失败'
  }
}

async function copyProjectUrl(url: string) {
  if (!url) return
  projectError.value = ''
  try {
    await navigator.clipboard.writeText(url)
  } catch {
    projectError.value = '复制失败，请手动复制链接'
  }
}

async function stopProcess() {
  if (!stopTarget.value) return
  stopping.value = true
  error.value = ''
  try {
    if (window.portManager) {
      await window.portManager.stopProcess({
        pid: stopTarget.value.pid,
        confirmText: stopConfirmText.value,
      })
    } else {
      const response = await fetch('/api/ports/kill', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pid: stopTarget.value.pid,
          confirmText: stopConfirmText.value,
        }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.message || '停止进程失败')
    }

    stopTarget.value = null
    stopConfirmText.value = ''
    await refreshPorts()
  } catch (err) {
    error.value = err instanceof Error ? err.message : '停止进程失败'
  } finally {
    stopping.value = false
  }
}

function quitApp() {
  window.portManager?.quit()
}

let removeVisibleListener: (() => void) | undefined

async function refreshVisibleState() {
  refreshPorts()
  loadProjects()
}

onMounted(() => {
  refreshVisibleState()
  removeVisibleListener = window.portManager?.onVisible(refreshVisibleState)
})

onUnmounted(() => {
  removeVisibleListener?.()
})
</script>

<template>
  <main class="panel">
    <header class="panel-header">
      <div>
        <h1>Ports</h1>
        <p>开发工作台 · {{ formatTime(scannedAt) }}</p>
      </div>
    </header>

    <section class="feature-list" aria-label="功能列表">
      <article class="feature-item">
        <button
          class="feature-header"
          type="button"
          :aria-expanded="launcherExpanded"
          @click="toggleLauncher"
        >
          <div>
            <h2>项目启动器</h2>
            <p>
              {{ projects.length }} 个项目配置
              <span v-if="runningProjectCount"> · {{ runningProjectCount }} 个运行中</span>
            </p>
          </div>
          <span class="feature-meta">
            <span v-if="projectLoading" class="group-alert warn">加载中</span>
            <span v-else-if="runningProjectCount" class="group-alert ok">运行 {{ runningProjectCount }}</span>
            <span class="group-chevron">{{ launcherExpanded ? '⌄' : '›' }}</span>
          </span>
        </button>

        <div v-if="launcherExpanded" class="feature-body">
          <section class="launcher-toolbar">
            <span>快捷启动常用本地项目</span>
            <button type="button" @click="openProjectModal">添加项目</button>
          </section>

          <p v-if="projectError" class="error">{{ projectError }}</p>

          <section class="launcher-list" aria-label="项目启动器列表">
            <article
              v-for="project in projects"
              :key="project.id"
              class="launcher-row"
              :class="{ expanded: isLaunchProjectExpanded(project.id) }"
            >
              <button
                class="launcher-row-head"
                type="button"
                :aria-expanded="isLaunchProjectExpanded(project.id)"
                @click="toggleLaunchProject(project.id)"
              >
                <div class="launcher-main">
                  <strong>{{ project.name }}</strong>
                  <small>{{ projectSummary(project) }}</small>
                </div>
                <span class="launcher-meta">
                  <span v-if="project.running" class="state-pill running">PID {{ project.pid }}</span>
                  <span v-else class="state-pill">未运行</span>
                  <span class="group-chevron">{{ isLaunchProjectExpanded(project.id) ? '⌄' : '›' }}</span>
                </span>
              </button>

              <div v-if="isLaunchProjectExpanded(project.id)" class="launcher-detail">
                <div class="launcher-main">
                  <span v-if="project.localUrls.length" class="url-line">
                    <button
                      v-for="url in project.localUrls"
                      :key="url"
                      type="button"
                      @click="openProjectUrl(url)"
                    >
                      {{ url }}
                    </button>
                  </span>
                  <small v-if="project.ipUrls.length" class="url-line">
                    <span v-for="url in project.ipUrls" :key="url" class="url-copy-row">
                      <button type="button" @click="openProjectUrl(url)">
                        {{ url }}
                      </button>
                      <button class="copy-icon" type="button" title="复制 IP 访问地址" @click="copyProjectUrl(url)">
                        ⧉
                      </button>
                    </span>
                  </small>
                  <small v-if="!project.localUrls.length">未配置端口</small>
                  <small v-if="project.lastOutput.length">{{ project.lastOutput.at(-1) }}</small>
                </div>
                <div class="launcher-actions">
                  <button
                    v-if="project.running"
                    type="button"
                    class="danger-lite"
                    @click="stopLaunchProject(project)"
                  >
                    停止
                  </button>
                  <button v-else type="button" @click="startLaunchProject(project)">启动</button>
                  <button type="button" :disabled="project.running" @click="editLaunchProject(project)">
                    编辑
                  </button>
                  <button type="button" :disabled="project.running" @click="removeLaunchProject(project)">
                    删除
                  </button>
                </div>
              </div>
            </article>

            <div v-if="!projectLoading && projects.length === 0" class="empty">还没有项目配置</div>
          </section>
        </div>
      </article>

      <article class="feature-item">
        <button
          class="feature-header"
          type="button"
          :aria-expanded="localServicesExpanded"
          @click="toggleLocalServices"
        >
          <div>
            <h2>本地服务监控</h2>
            <p>
              {{ ports.length }} 个监听端口 · {{ filteredPorts.length }} 个显示
              <span v-if="riskSummary['高']"> · 高 {{ riskSummary['高'] }}</span>
              <span v-if="riskSummary['中']"> · 中 {{ riskSummary['中'] }}</span>
            </p>
          </div>
          <span class="feature-meta">
            <span v-if="loading" class="group-alert warn">扫描中</span>
            <span v-else-if="riskSummary['高']" class="group-alert">高 {{ riskSummary['高'] }}</span>
            <span v-else-if="riskSummary['中']" class="group-alert warn">中 {{ riskSummary['中'] }}</span>
            <span class="group-chevron">{{ localServicesExpanded ? '⌄' : '›' }}</span>
          </span>
        </button>

        <div v-if="localServicesExpanded" class="feature-body">
          <section class="status-strip" aria-label="端口状态">
            <span><strong>{{ filteredPorts.length }}</strong> 显示</span>
            <span class="risk-text high">高 {{ riskSummary['高'] }}</span>
            <span class="risk-text medium">中 {{ riskSummary['中'] }}</span>
            <label class="switch compact">
              <span>全部</span>
              <input v-model="showAll" type="checkbox" />
            </label>
            <button type="button" :disabled="loading" @click.stop="refreshPorts">
              {{ loading ? '扫描' : '刷新' }}
            </button>
          </section>

          <label class="quick-search">
            <input v-model="query" type="search" placeholder="搜索端口、进程、命令" autocomplete="off" />
          </label>

          <p v-if="error" class="error">{{ error }}</p>

          <section class="port-list" aria-label="开发服务列表">
            <section v-for="group in projectGroups" :key="group.name" class="project-group">
              <button
                class="project-header"
                type="button"
                :aria-expanded="isGroupExpanded(group.name)"
                @click="toggleGroup(group.name)"
              >
                <div>
                  <h2>{{ group.name }}</h2>
                  <p>
                    {{ group.items.length }} 个服务
                    <span v-if="group.openCount"> · {{ group.openCount }} 个可打开</span>
                  </p>
                </div>
                <span class="project-meta">
                  <span v-if="group.conflictCount" class="group-alert">冲突 {{ group.conflictCount }}</span>
                  <span v-else-if="group.unhealthyCount" class="group-alert warn">异常 {{ group.unhealthyCount }}</span>
                  <span class="group-chevron">{{ isGroupExpanded(group.name) ? '⌄' : '›' }}</span>
                </span>
              </button>

              <div v-if="isGroupExpanded(group.name)" class="project-services">
                <article
                  v-for="item in group.items"
                  :key="itemKey(item)"
                  class="port-row"
                  :class="{ expanded: expandedKey === itemKey(item), conflict: item.conflict }"
                >
                  <button class="row-main" type="button" @click="toggleExpanded(item)">
                    <span class="port-number">:{{ item.port }}</span>
                    <span class="port-body">
                      <strong>{{ item.feature }}</strong>
                      <span>
                        {{ item.serviceName }} · PID {{ item.pid }} · {{ item.address }}
                      </span>
                    </span>
                    <span class="health-pill" :class="`health-${item.healthStatus}`">
                      {{ item.healthLabel }}
                    </span>
                    <span class="chevron">{{ expandedKey === itemKey(item) ? '⌄' : '›' }}</span>
                  </button>

                  <div class="quick-actions">
                    <button type="button" :disabled="!item.url" @click="openService(item)">打开</button>
                    <span v-if="item.conflict" class="conflict-text">{{ item.conflictReason }}</span>
                    <span v-else-if="item.healthLatencyMs !== null" class="latency-text">
                      {{ item.healthLatencyMs }}ms
                    </span>
                  </div>

                  <div v-if="expandedKey === itemKey(item)" class="row-detail">
                    <dl>
                      <div>
                        <dt>入口</dt>
                        <dd>{{ item.url || '非 HTTP 本地服务' }}</dd>
                      </div>
                      <div>
                        <dt>健康</dt>
                        <dd>{{ item.healthStatus }} · {{ item.healthLabel }}</dd>
                      </div>
                      <div>
                        <dt>风险</dt>
                        <dd>{{ item.riskReason }}</dd>
                      </div>
                      <div>
                        <dt>命令</dt>
                        <dd>{{ item.command || '-' }}</dd>
                      </div>
                    </dl>
                    <button
                      class="stop-inline"
                      type="button"
                      :disabled="!item.stoppable"
                      @click="openStopDialog(item)"
                    >
                      停止进程
                    </button>
                  </div>
                </article>
              </div>
            </section>

            <div v-if="!loading && projectGroups.length === 0" class="empty">没有匹配的端口</div>
          </section>
        </div>
      </article>
    </section>

    <footer class="panel-footer">
      <span>Mac 开发工作台</span>
      <button v-if="isDesktop" type="button" @click="quitApp">退出</button>
    </footer>

    <div v-if="stopTarget" class="modal-backdrop" role="presentation" @click="stopTarget = null">
      <section class="modal" role="dialog" aria-modal="true" aria-label="停止进程确认" @click.stop>
        <h2>停止 :{{ stopTarget.port }}</h2>
        <p>
          将向 {{ stopTarget.process }} 的 PID {{ stopTarget.pid }} 发送 SIGTERM。请输入
          <strong>{{ stopConfirmExpected }}</strong>
          确认。
        </p>
        <input
          v-model="stopConfirmText"
          type="text"
          :placeholder="stopConfirmExpected"
          autocomplete="off"
          @keydown.tab.prevent="fillStopConfirm"
        />
        <div class="modal-actions">
          <button type="button" @click="stopTarget = null">取消</button>
          <button
            class="danger"
            type="button"
            :disabled="stopping || stopConfirmText !== stopConfirmExpected"
            @click="stopProcess"
          >
            {{ stopping ? '停止中' : '确认停止' }}
          </button>
        </div>
      </section>
    </div>

    <div v-if="projectModalOpen" class="modal-backdrop" role="presentation" @click="projectModalOpen = false">
      <section class="modal" role="dialog" aria-modal="true" aria-label="添加项目配置" @click.stop>
        <h2>{{ projectForm.id ? '编辑项目' : '添加项目' }}</h2>
        <p>配置项目目录和启动命令，之后可以在菜单栏里一键启动。</p>
        <label class="form-field">
          <span>名称</span>
          <input v-model="projectForm.name" type="text" placeholder="port-manager" autocomplete="off" />
        </label>
        <label class="form-field">
          <span>目录</span>
          <span class="path-picker">
            <input
              v-model="projectForm.cwd"
              type="text"
              placeholder="/Users/sunliuyang/Desktop/my/port-manager"
              autocomplete="off"
            />
            <button type="button" @click="selectProjectDirectory">选择</button>
          </span>
        </label>
        <label class="form-field">
          <span>命令</span>
          <input v-model="projectForm.command" type="text" placeholder="npm run dev" autocomplete="off" />
        </label>
        <label class="form-field">
          <span>端口</span>
          <input v-model="projectForm.ports" type="text" placeholder="5188, 3000" autocomplete="off" />
        </label>
        <p v-if="projectError" class="error modal-error">{{ projectError }}</p>
        <div class="modal-actions">
          <button type="button" @click="projectModalOpen = false">取消</button>
          <button
            class="primary"
            type="button"
            :disabled="projectSaving || !projectForm.name || !projectForm.cwd || !projectForm.command"
            @click="saveLaunchProject"
          >
            {{ projectSaving ? '保存中' : projectForm.id ? '保存修改' : '保存' }}
          </button>
        </div>
      </section>
    </div>
  </main>
</template>
