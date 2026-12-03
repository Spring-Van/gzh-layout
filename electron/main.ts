import { app, BrowserWindow, ipcMain, nativeTheme, net, protocol } from 'electron'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
// ⚠️ 必须是第一个业务 import：服务模块的构造函数会读取 userData 路径，晚一步就绑死到系统默认位置
import { activeUserDataPath } from './dev-user-data'
import { registerFileIpc } from './ipc/file'
import { registerImageIpc } from './ipc/image'
import { registerDatabaseIpc } from './ipc/database'
import { registerWechatIpc } from './ipc/wechat'
import { registerExtractIpc } from './ipc/extract'
import { registerComicIpc } from './ipc/comic'
import { registerStorageIpc } from './ipc/storage'
import { registerPromptStudioIpc } from './ipc/promptStudio'
import { registerImageRequestLogIpc } from './ipc/imageLog'
import { pruneHistoryImagesOnStartup } from './services/image-storage.service'
import { dbService } from './services/database.service'
import { comicDbService } from './services/comic-database.service'
import { imageHistoryService } from './services/image-history.service'
import { projectImageStore } from './services/project-image-store'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

process.env.APP_ROOT = path.join(__dirname, '..')

export const VITE_DEV_SERVER_URL = process.env['VITE_DEV_SERVER_URL']
export const MAIN_DIST = path.join(process.env.APP_ROOT, 'dist-electron')
export const RENDERER_DIST = path.join(process.env.APP_ROOT, 'dist')

process.env.VITE_PUBLIC = VITE_DEV_SERVER_URL ? path.join(process.env.APP_ROOT, 'public') : RENDERER_DIST

// 注：userData 的切换已在 ./dev-user-data 的模块顶层完成（它必须是第一个业务 import）。

let win: BrowserWindow | null

/**
 * 应用内主题 → 原生 UI 主题。
 *
 * 页面里的暗色是由 <html class="dark"> + CSS 变量控制的，但**窗口非网页区域**不受 CSS 管：
 * 顶部菜单栏（File / Edit / …）、标题栏、右键菜单、DevTools、系统文件对话框，
 * 这些是 Chromium 的 Views / 系统绘制，只认 nativeTheme。
 * 不设的话它们跟着 Windows 系统主题走 —— 系统是浅色时，应用切到暗色后上面那条菜单栏仍然是白的。
 *
 * 渲染层（src/theme/useTheme.ts）在主题变化时通过 `app:set-theme` 把当前主题同步过来。
 */
const WINDOW_BG = { dark: '#12161f', light: '#ffffff' } as const

function applyNativeTheme(theme: 'light' | 'dark') {
  nativeTheme.themeSource = theme === 'dark' ? 'dark' : 'light'
  win?.setBackgroundColor(WINDOW_BG[theme])
}

protocol.registerSchemesAsPrivileged([{
  scheme: 'app-image',
  privileges: {
    secure: true,
    standard: true,
    supportFetchAPI: true,
    corsEnabled: true,
  },
}])

const IMAGE_EXTENSION_RE = /\.(?:avif|gif|jpe?g|png|svg|webp)$/i

function registerImageProtocol() {
  protocol.handle('app-image', async request => {
    try {
      const url = new URL(request.url)
      const decodedPath = decodeURIComponent(url.pathname.slice(1))
      // comic 分支的路径由库数据拼成（可能被手工编辑过），三段白名单校验都在 resolveImagePath 里
      const filePath = url.hostname === 'history'
        ? imageHistoryService.resolveImagePath(decodedPath)
        : url.hostname === 'comic'
          ? projectImageStore.resolveImagePath(decodedPath)
          : url.hostname === 'local' && path.isAbsolute(decodedPath)
            ? path.normalize(decodedPath)
            : null

      if (!filePath || !IMAGE_EXTENSION_RE.test(filePath)) {
        return new Response('Not found', { status: 404 })
      }
      // 渲染层有几处必须把图片**读回来**（参考图发给第三方模型前的归一化、
      // 封面裁剪、长图拼接），它们走 fetch —— 页面 origin 与 app-image:// 不同源，
      // 响应里没有 CORS 头就会被浏览器拦掉；<img> 显示不受影响，所以只会在
      // 「读取」时暴露。显式补一个允许所有来源的头（该协议只服务本机文件）。
      const response = await net.fetch(pathToFileURL(filePath).toString())
      const headers = new Headers(response.headers)
      headers.set('Access-Control-Allow-Origin', '*')
      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      })
    } catch {
      return new Response('Not found', { status: 404 })
    }
  })
}

function createWindow() {
  win = new BrowserWindow({
    width: 1400,
    height: 900,
    icon: path.join(process.env.VITE_PUBLIC, 'electron-vite.svg'),
    // 首帧还没画出来时露出的窗口底色：跟当前主题一致，避免暗色下闪一下白屏
    backgroundColor: nativeTheme.shouldUseDarkColors ? WINDOW_BG.dark : WINDOW_BG.light,
    webPreferences: {
      preload: path.join(__dirname, 'preload.mjs'),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
    },
  })

  if (VITE_DEV_SERVER_URL) {
    win.loadURL(VITE_DEV_SERVER_URL)
  } else {
    win.loadFile(path.join(RENDERER_DIST, 'index.html'))
  }
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
    win = null
  }
})

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow()
  }
})

app.whenReady().then(async () => {
  // 放在 ready 之后打印：import 顶层的 stdout 还没和终端接上，容易丢
  console.log(`[user-data] 数据目录：${activeUserDataPath}`)
  // 应用默认主题是暗色（见 src/theme/useTheme.ts）：先按暗色建窗口，
  // 渲染层挂载后如果用户存的是浅色，会立刻通过 app:set-theme 纠正回来。
  applyNativeTheme('dark')
  ipcMain.on('app:set-theme', (_event, theme: string) => {
    applyNativeTheme(theme === 'light' ? 'light' : 'dark')
  })
  registerImageProtocol()
  await Promise.all([dbService.init(), comicDbService.init()])
  // 生图工作台的历史图片是另一套目录（image-studio/images），不归 project-image-store 管
  pruneHistoryImagesOnStartup()
  createWindow()
  registerFileIpc()
  registerImageIpc()
  registerDatabaseIpc()
  registerWechatIpc()
  registerExtractIpc()
  registerComicIpc()
  registerStorageIpc()
  registerPromptStudioIpc()
  registerImageRequestLogIpc()
})
