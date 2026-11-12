import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

/**
 * 回归：方案下拉是「切换」不是「覆盖」。
 *
 * 实报 bug：这一章自己调好文字/参数后选方案 A，再选回「本章自定义」，
 * 拿到的是方案 A 的内容 —— 用户自己那套被盖掉了。
 *
 * 这里直接驱动真实界面，用「页码模板输入框」当设置探针：
 *   1. 自定义调一下 → 选方案 A（整份套用）→ 选回自定义（必须还原自己那套）
 *   2. 方案 A → B → A → 自定义：来回切不能把底稿污染成方案值
 *   3. 方案态改一个参数 → 下拉自动回落「本章自定义」，微调保留
 *   4. 切章节 → 默认就是「本章自定义」，且读到的是那一章自己的设置
 */
test('preset dropdown switches between 本章自定义 and presets without losing edits', async () => {
  const userDataDirectory = await mkdtemp(path.join(os.tmpdir(), 'gzh-layout-preset-'))
  // 工作台宿主会带 ELECTRON_RUN_AS_NODE=1，Electron 会以纯 node 模式启动、认不出调试参数
  const env = { ...process.env } as Record<string, string | undefined>
  delete env.ELECTRON_RUN_AS_NODE
  const application = await electron.launch({
    args: ['.', `--user-data-dir=${userDataDirectory}`],
    cwd: path.resolve('.'),
    env: env as Record<string, string>,
  })

  try {
    const page = await application.firstWindow()
    await expect(page.locator('#app')).not.toBeEmpty()

    await page.evaluate(async () => {
      const now = Date.now()
      await (window as any).electronAPI.comic.db.saveProject({
        id: 'e2e-preset-project',
        name: '方案回归',
        createdAt: now,
        updatedAt: now,
        exportPresets: [
          { id: 'preset-a', name: '方案A', createdAt: now, settings: { pageNumber: { template: 'A-{n}' } } },
          { id: 'preset-b', name: '方案B', createdAt: now, settings: { pageNumber: { template: 'B-{n}' } } },
        ],
        longProjectData: {
          nodes: [
            { id: 'ch-1', type: 'chapter', name: '第一章', order: 0 },
            { id: 'ch-2', type: 'chapter', name: '第二章', order: 1 },
          ],
          storyboardRuns: [
            { id: 'run-1', chapterId: 'ch-1', status: 'completed', updatedAt: now, panels: [{ id: 'panel-1', order: 0 }] },
            { id: 'run-2', chapterId: 'ch-2', status: 'completed', updatedAt: now, panels: [{ id: 'panel-2', order: 0 }] },
          ],
          panelArtworks: [
            { panelId: 'panel-1', selectedImageId: 'app-image://missing-1.png' },
            { panelId: 'panel-2', selectedImageId: 'app-image://missing-2.png' },
          ],
        },
      })
      window.location.hash = '#/comic/long-export/e2e-preset-project'
    })

    const template = page.getByPlaceholder('第{n}页')
    await expect(template).toBeVisible({ timeout: 15_000 })
    const presetSelect = page.locator('aside select')
    await expect(presetSelect).toHaveValue('')

    // 1. 这一章自己调一下（自定义态）
    await template.fill('自定义-{n}')
    await expect(template).toHaveValue('自定义-{n}')

    // 2. 切到方案 A：整份套用
    await presetSelect.selectOption('preset-a')
    await expect(template).toHaveValue('A-{n}')
    await expect(presetSelect).toHaveValue('preset-a')

    // 3. 选回「本章自定义」：必须还原刚才那套，而不是停在方案 A
    await presetSelect.selectOption('')
    await expect(template).toHaveValue('自定义-{n}')
    await expect(presetSelect).toHaveValue('')

    // 4. 方案之间来回切，底稿不能被方案值污染
    await presetSelect.selectOption('preset-b')
    await expect(template).toHaveValue('B-{n}')
    await presetSelect.selectOption('preset-a')
    await expect(template).toHaveValue('A-{n}')
    await presetSelect.selectOption('')
    await expect(template).toHaveValue('自定义-{n}')

    // 5. 方案态改一个参数 → 自动回落「本章自定义」，且微调保留
    await presetSelect.selectOption('preset-a')
    await expect(template).toHaveValue('A-{n}')
    await template.fill('A改-{n}')
    await expect(presetSelect).toHaveValue('')

    // 6. 切到第二章：下拉仍是「本章自定义」（上一章套过什么方案与这一章无关）
    //    没存过设置的章节拿项目级设置打底 = 上一章最后用的那套，这是既有行为
    await page.getByRole('button', { name: /第二章/ }).click()
    await expect(presetSelect).toHaveValue('')
    await expect(template).toHaveValue('A改-{n}')

    // 7. 切回第一章：下拉仍是「本章自定义」，内容停在刚才的微调
    await page.getByRole('button', { name: /第一章/ }).click()
    await expect(presetSelect).toHaveValue('')
    await expect(template).toHaveValue('A改-{n}')
  } finally {
    await application.close()
    await rm(userDataDirectory, { recursive: true, force: true })
  }
})
