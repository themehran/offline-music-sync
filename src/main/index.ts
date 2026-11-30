import { app, BrowserWindow, shell, session } from 'electron'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import log from 'electron-log/main'
import { AppContext, type EventBus } from './app-context'
import { registerIpcHandlers } from './ipc/register'
import { logger, setLogSink } from './logger'

const isDev = Boolean(process.env.ELECTRON_RENDERER_URL)
const currentDir = dirname(fileURLToPath(import.meta.url))
const appIcon = app.isPackaged
  ? join(process.resourcesPath, 'icon.png')
  : join(currentDir, '../../resources/icon.png')
let context: AppContext | null = null

async function runSmokeCheck(win: BrowserWindow): Promise<void> {
  try {
    const result = await win.webContents.executeJavaScript(`(async () => {
      if (!window.api) throw new Error('window.api is undefined (preload did not run)')
      const settings = await window.api.invoke('settings:get', {})
      if (!settings || typeof settings !== 'object') throw new Error('settings:get did not return an object')
      const info = await window.api.invoke('app:info', {})
      if (!info || typeof info.version !== 'string') throw new Error('app:info did not return an object')
      const logs = await window.api.invoke('logs:tail', {})
      if (!Array.isArray(logs)) throw new Error('logs:tail did not return an array')
      return { settings: typeof settings, logs: logs.length }
    })()`)
    console.log(`OMS_SMOKE_OK ${JSON.stringify(result)}`)
    setTimeout(() => app.quit(), 200)
  } catch (err) {
    console.error('OMS_SMOKE_FAIL', err instanceof Error ? err.message : String(err))
    setTimeout(() => app.quit(), 200)
  }
}

function configureLogging(): void {
  log.initialize()
  log.transports.file.level = 'info'
  log.transports.console.level = isDev ? 'debug' : 'info'
  log.transports.file.maxSize = 5 * 1024 * 1024
  setLogSink({
    write: (level, line) => {
      if (level === 'error') log.error(line)
      else if (level === 'warn') log.warn(line)
      else if (level === 'debug') log.debug(line)
      else log.info(line)
    }
  })
}

function createWindow(): BrowserWindow {
  const windowIcon = process.platform === 'darwin' ? undefined : appIcon
  const win = new BrowserWindow({
    width: 1180,
    height: 820,
    minWidth: 940,
    minHeight: 640,
    show: false,
    title: 'Offline Music Sync',
    backgroundColor: '#0b0d12',
    ...(windowIcon ? { icon: windowIcon } : {}),
    webPreferences: {
      preload: join(currentDir, '../preload/index.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true
    }
  })

  win.once('ready-to-show', () => win.show())

  win.webContents.once('did-finish-load', () => {
    if (process.env.OMS_SMOKE === '1') {
      void runSmokeCheck(win)
    }
  })

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://127.0.0.1') || url.startsWith('https://')) {
      void shell.openExternal(url)
    }
    return { action: 'deny' }
  })

  win.webContents.on('will-navigate', (event, url) => {
    const devUrl = process.env.ELECTRON_RENDERER_URL
    if (devUrl && url.startsWith(devUrl)) return
    if (url.startsWith('file://')) return
    event.preventDefault()
  })

  win.webContents.session.setPermissionRequestHandler((_wc, _permission, callback) => callback(false))
  win.webContents.session.setPermissionCheckHandler(() => false)

  if (isDev && process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void win.loadFile(join(currentDir, '../renderer/index.html'))
  }
  return win
}

function applyCsp(): void {
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const dev = process.env.ELECTRON_RENDERER_URL
    const connectSrc = dev ? `'self' ${dev} ws://localhost:* http://localhost:*` : "'self'"
    const csp = [
      "default-src 'self'",
      dev ? "script-src 'self' 'unsafe-inline'" : "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self' data:",
      `connect-src ${connectSrc}`
    ].join('; ')
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [csp]
      }
    })
  })
}

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const windows = BrowserWindow.getAllWindows()
    if (windows.length > 0) {
      const win = windows[0]
      if (win.isMinimized()) win.restore()
      win.focus()
    }
  })

  app.whenReady().then(async () => {
    configureLogging()
    logger.info('main starting', { version: app.getVersion(), platform: process.platform, dev: isDev })
    applyCsp()
    app.setName('Offline Music Sync')
    if (process.platform === 'darwin') {
      app.setAboutPanelOptions({
        applicationName: 'Offline Music Sync',
        applicationVersion: app.getVersion(),
        copyright: 'Personal use only',
        iconPath: appIcon
      })
    }

    const { safeStorage } = await import('electron')
    const cipherAvailable = safeStorage.isEncryptionAvailable()
    const cipher = {
      available: () => safeStorage.isEncryptionAvailable(),
      encrypt: (plain: string) => safeStorage.encryptString(plain).toString('base64'),
      decrypt: (value: string) => safeStorage.decryptString(Buffer.from(value, 'base64'))
    }

    const bus: EventBus = {
      emit: (event, payload) => {
        for (const win of BrowserWindow.getAllWindows()) {
          if (!win.isDestroyed()) win.webContents.send(event, payload)
        }
      }
    }

    context = new AppContext({
      userDataPath: app.getPath('userData'),
      appVersion: app.getVersion(),
      platform: process.platform,
      openExternal: (url) => shell.openExternal(url),
      cipher: cipherAvailable ? cipher : null,
      bus,
      safeStorageAvailable: cipherAvailable
    })
    logger.info('AppContext ready', { userDataPath: app.getPath('userData') })

    registerIpcHandlers(context)
    logger.info('IPC handlers registered')

    createWindow()
    logger.info('Main window created')

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  app.on('before-quit', () => {
    logger.info('Application quitting')
    context?.close()
    context = null
  })
}
