/**
 * 开发态把 userData 从 `%APPDATA%\<app>` 挪到项目内的 `.app-data/`。
 *
 * ⚠️ 这个模块在**顶层立即执行**，并且必须是 main.ts 的**第一个业务 import**：
 * ESM 的 import 会按顺序在模块体之前执行，而 `ComicDatabaseService` 等服务的构造函数里
 * 就会调用 `app.getPath('userData')` 把路径绑死，晚一步 setPath 就不生效了。
 *
 * 路径是**相对项目根目录**的（`<项目根>/.app-data/`），跟着代码走：
 * 换一台电脑 clone 下来，数据目录就在那台电脑的项目目录下，互不干扰，也不需要迁移。
 *
 * 为什么：部分企业终端安全软件（本机是奇安信天擎的 HIPS / 勒索防护）会拦截
 * **无签名的 `electron.exe`** 对用户 profile 目录的写入，表现为所有落库都报
 * `EPERM: operation not permitted, open '…\comic-gen.json.tmp'`，而同一个目录用
 * `node.exe` 写就放行；项目目录下的写入则完全不受影响（实测）。
 * 打包后的正式版有代码签名、`app.isPackaged` 为 true，完全不走这段逻辑，
 * 正式版的数据仍存在系统默认的 `%APPDATA%\<app>`。
 *
 * 可用 `GZH_USER_DATA` 环境变量覆盖：
 *   - 不设置        → 开发态自动用项目内 `.app-data/`
 *   - 设为 `default` → 保持系统默认位置（`%APPDATA%\<app>`）
 *   - 设为其它路径  → 用该绝对路径
 */
import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const DEV_USER_DATA_DIR_NAME = '.app-data'

const moduleDir = path.dirname(fileURLToPath(import.meta.url))
const appRoot = path.join(moduleDir, '..')

export const activeUserDataPath: string = (() => {
  const override = process.env['GZH_USER_DATA']
  if (app.isPackaged || override === 'default') return app.getPath('userData')

  const target = override ? path.resolve(override) : path.join(appRoot, DEV_USER_DATA_DIR_NAME)
  if (path.resolve(app.getPath('userData')) === path.resolve(target)) return target

  try {
    fs.mkdirSync(target, { recursive: true })
    app.setPath('userData', target)
    // sessionData 默认跟随 userData 在 ready 时解析；显式设一次避免残留旧路径
    app.setPath('sessionData', path.join(target, 'Partitions'))
  } catch (error) {
    console.warn('[user-data] 切换开发态数据目录失败，沿用系统默认：', error)
  }
  return app.getPath('userData')
})()
