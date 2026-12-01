import { defineConfig } from 'vite'
import fs from 'node:fs'
import path from 'node:path'
import electron from 'vite-plugin-electron/simple'
import vue from '@vitejs/plugin-vue'

// esbuild 对超过 1 MiB 的 transform 输入会先写到 os.tmpdir()（Windows 上是 %TEMP%），
// 读完再删除。主进程 chunk 约 1.8 MB，正好走这条路径；若从 %TEMP% 删除临时文件被
// 拒（部分环境/沙箱会报 "Access is denied"），整个主进程构建就会失败。
// 把 esbuild 的临时目录固定在项目内，避免依赖系统临时目录的权限。
const esbuildTempDir = path.join(__dirname, 'node_modules/.cache/esbuild-tmp')
fs.mkdirSync(esbuildTempDir, { recursive: true })
process.env.TEMP = esbuildTempDir
process.env.TMP = esbuildTempDir
process.env.TMPDIR = esbuildTempDir

export default defineConfig({
  plugins: [
    vue(),
    electron({
      main: {
        entry: 'electron/main.ts',
        vite: {
          build: {
            rollupOptions: {
              external: ['sharp', '@img/sharp-win32-x64', 'fs-extra', 'cheerio'],
            },
          },
        },
      },
      preload: {
        input: path.join(__dirname, 'electron/preload.ts'),
      },
      renderer: process.env.NODE_ENV === 'test'
        ? undefined
        : {},
    }),
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
      '@comic': path.resolve(__dirname, 'src/modules/comic'),
    },
  },
  build: {
    rollupOptions: {
      output: {
        // The JSON editor is cached separately and loaded with PageEditor.
        manualChunks(id) {
          if (id.includes('node_modules/@codemirror/') || id.includes('node_modules/codemirror/')) {
            return 'json-editor'
          }
          // 画布编辑器（fabric）：只有打开「单图调整 → 自由编辑」才用到，
          // 单独成块才能做到"不打开就不下载"（约 300KB）。
          if (id.includes('node_modules/fabric/')) {
            return 'image-editor'
          }
        },
      },
    },
  },
})
