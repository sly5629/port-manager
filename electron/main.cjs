const path = require('node:path')
const { app, BrowserWindow, Tray, Menu, ipcMain, nativeImage, screen, shell, dialog } = require('electron')
const { listListeningPorts, terminateProcess } = require('./port-service.cjs')
const {
  listProjects,
  saveProject,
  removeProject,
  startProject,
  stopProject,
} = require('./project-service.cjs')

let tray = null
let panel = null

function createPanel() {
  panel = new BrowserWindow({
    width: 390,
    height: 560,
    show: false,
    frame: false,
    resizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    transparent: true,
    backgroundColor: '#00000000',
    vibrancy: 'popover',
    visualEffectState: 'active',
    title: 'Ports',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  })

  panel.on('blur', () => {
    if (panel && panel.isVisible()) panel.hide()
  })

  if (process.env.VITE_DEV_SERVER_URL) {
    panel.loadURL(process.env.VITE_DEV_SERVER_URL)
  } else {
    panel.loadFile(path.join(__dirname, '../dist/index.html'))
  }
}

function positionPanel() {
  if (!tray || !panel) return
  const trayBounds = tray.getBounds()
  const panelBounds = panel.getBounds()
  const display = screen.getDisplayNearestPoint({
    x: Math.round(trayBounds.x),
    y: Math.round(trayBounds.y),
  })

  const x = Math.round(trayBounds.x + trayBounds.width / 2 - panelBounds.width / 2)
  const y = Math.round(display.workArea.y + 8)
  panel.setPosition(x, y, false)
}

function togglePanel() {
  if (!panel) return
  if (panel.isVisible()) {
    panel.hide()
    return
  }
  positionPanel()
  panel.show()
  panel.focus()
  panel.webContents.send('ports:visible')
}

function createTray() {
  const iconPath = process.env.VITE_DEV_SERVER_URL
    ? path.join(__dirname, '../public/ports-tray-template.png')
    : path.join(__dirname, '../dist/ports-tray-template.png')
  const icon = nativeImage.createFromPath(iconPath)
  icon.setTemplateImage(true)
  tray = new Tray(icon)
  tray.setToolTip('Ports - localhost 端口监控')
  tray.on('click', togglePanel)
  tray.on('right-click', () => {
    const menu = Menu.buildFromTemplate([
      { label: '显示 Ports', click: togglePanel },
      { type: 'separator' },
      { label: '退出', click: () => app.quit() },
    ])
    tray.popUpContextMenu(menu)
  })
}

app.whenReady().then(() => {
  app.dock?.hide()
  createPanel()
  createTray()
  togglePanel()
})

app.on('activate', () => {
  togglePanel()
})

app.on('window-all-closed', (event) => {
  event.preventDefault()
})

ipcMain.handle('ports:list', async () => {
  const ports = await listListeningPorts()
  return { ports, scannedAt: new Date().toISOString() }
})

ipcMain.handle('ports:stop', async (_event, payload) => {
  await terminateProcess(Number(payload?.pid), String(payload?.confirmText || ''))
  return { ok: true }
})

ipcMain.handle('ports:open-url', async (_event, payload) => {
  const url = String(payload?.url || '')
  if (!/^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]|(?:10|172|192)\.\d{1,3}\.\d{1,3}\.\d{1,3})(?::\d+)?(?:\/.*)?$/.test(url)) {
    throw new Error('只能打开本机 HTTP 服务')
  }
  await shell.openExternal(url)
  return { ok: true }
})

ipcMain.handle('projects:list', async () => {
  const projects = await listProjects(app.getPath('userData'))
  return { projects }
})

ipcMain.handle('projects:save', async (_event, payload) => {
  const project = await saveProject(app.getPath('userData'), payload)
  return { project }
})

ipcMain.handle('projects:remove', async (_event, payload) => {
  await removeProject(app.getPath('userData'), payload?.id)
  return { ok: true }
})

ipcMain.handle('projects:start', async (_event, payload) => {
  const project = await startProject(app.getPath('userData'), payload?.id)
  return { project }
})

ipcMain.handle('projects:stop', async (_event, payload) => {
  await stopProject(app.getPath('userData'), payload?.id)
  return { ok: true }
})

ipcMain.handle('projects:select-directory', async () => {
  const result = await dialog.showOpenDialog(panel, {
    title: '选择项目目录',
    properties: ['openDirectory'],
  })
  return { canceled: result.canceled, path: result.filePaths[0] || '' }
})

ipcMain.handle('window:hide', () => {
  panel?.hide()
})

ipcMain.handle('app:quit', () => {
  app.quit()
})
