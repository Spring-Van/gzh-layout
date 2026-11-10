import { defineConfig } from 'vite'
import path from 'node:path'
import electron from 'vite-plugin-electron/simple'
import vue from '@vitejs/plugin-vue'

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
