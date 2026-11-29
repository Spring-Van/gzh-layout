import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

/**
 * 回归：**剧本一行 = 分镜一页**（2026-11-25 定稿）。
 *
 * 分镜不再「生成」，而是从剧本派生：
 * - 进入分镜页签自动按行建立页（剧本 3 行 → 左栏 3 项）；
 * - 右栏输入框就是该行原文；
 * - 在分镜里改字 → 剧本对应行同步变；
 * - 删除一页 = 删掉剧本那一行（剧本卡片也跟着少一张）。
 */
const LINES = [
  '她推门进来，风铃响了一下。',
  '他把凉透的咖啡推过去，"又是这个点。"',
  '她没回答，窗外的雨还在下。',
]

test('剧本行 → 分镜页：自动同步、改字回写、删页即删行', async () => {
  test.setTimeout(150_000)
  const userDataDirectory = await mkdtemp(path.join(os.tmpdir(), 'gzh-layout-lines-'))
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

    const script = LINES.join('\n')
    await page.evaluate(async ({ script }) => {
      const now = Date.now()
      await (window as any).electronAPI.comic.db.saveProject({
        id: 'e2e-lines-project',
        name: '行同步回归',
        projectType: 'long',
        createdAt: now,
        updatedAt: now,
        longProjectData: {
          nodes: [
            { id: 'ch-1', type: 'chapter', name: '第一章', order: 0, content: '原文正文占位。' },
          ],
          chapterScripts: [
            {
              id: 'doc-1',
              chapterId: 'ch-1',
              content: script,
              modelId: '',
              templateId: '',
              prompt: '',
              status: 'completed',
              source: 'ai',
              contentSourceLength: script.length,
              createdAt: now,
              updatedAt: now,
            },
          ],
        },
      })
      window.location.hash = '#/comic/long-project/e2e-lines-project'
    }, { script })

    await page.getByRole('button', { name: '继续创作' }).click()
    await page.getByRole('button', { name: '分镜', exact: true }).first().click()

    // 剧本 3 行 → 左栏 3 页，且每页文字就是那一行
    const items = page.locator('[data-panel-item]')
    await expect(items).toHaveCount(3, { timeout: 20_000 })
    await expect(items.nth(0)).toContainText('她推门进来')
    await expect(items.nth(2)).toContainText('她没回答')

    // 右栏输入框 = 当前页对应的剧本行
    const editor = page.locator('[data-panel-editor]')
    await items.nth(1).click()
    await expect(editor).toHaveValue(LINES[1], { timeout: 10_000 })
    await page.screenshot({ path: '.workbuddy/tmp/storyboard-lines.png' })

    // 在分镜里改第 2 行 → 失焦落库
    const edited = '他把凉透的咖啡推过去，说这是最后一杯。'
    await editor.fill(edited)
    await items.nth(2).click()
    await expect(editor).toHaveValue(LINES[2])

    // 回剧本页签：第 2 行跟着变（剧本是唯一文本来源）
    await page.getByRole('button', { name: '剧本', exact: true }).first().click()
    const rows = page.locator('.para-card .para-input')
    await expect(rows).toHaveCount(3, { timeout: 10_000 })
    await expect(rows.nth(1)).toHaveValue(edited, { timeout: 10_000 })
    await page.screenshot({ path: '.workbuddy/tmp/storyboard-lines-script.png' })

    // 回分镜：右键第 3 页 → 删除这一行 → 列表变 2 页
    await page.getByRole('button', { name: '分镜', exact: true }).first().click()
    await expect(page.locator('[data-panel-item]')).toHaveCount(3, { timeout: 10_000 })
    await page.locator('[data-panel-item]').nth(2).click({ button: 'right' })
    await page.getByRole('button', { name: '删除这一行' }).click()
    await page.getByRole('button', { name: '确认删除' }).click()
    await expect(page.locator('[data-panel-item]')).toHaveCount(2, { timeout: 10_000 })

    // 剧本同步少了那一行
    await page.getByRole('button', { name: '剧本', exact: true }).first().click()
    await expect(page.locator('.para-card .para-input')).toHaveCount(2, { timeout: 10_000 })
  } finally {
    await application.close()
    await rm(userDataDirectory, { recursive: true, force: true })
  }
})
