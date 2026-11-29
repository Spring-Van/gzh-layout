import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

/**
 * 回归：**分镜已出图的行，合并 / 拆分 / 删除只能在「分镜」页签做**。
 *
 * 剧本是分镜的文本源，这三类操作本质是改剧本行；在剧本页签直接改，
 * 被吃掉的那一页的成图会变成孤儿（分镜页签那边才会把图并集迁移 / 标 stale / 给撤销）。
 *
 * 这里直接往库里种一版「第 2 行已出图」的分镜数据（真跑生图需要外部模型），
 * 然后检查剧本页签的锁定表现。
 */
const LINES = [
  '她推门进来，风铃响了一下。',
  '他把凉透的咖啡推过去，"又是这个点。"',
  '她没回答，窗外的雨还在下。',
]

test('剧本页签：已出图的行不能合并 / 拆分 / 删除', async () => {
  test.setTimeout(150_000)
  const userDataDirectory = await mkdtemp(path.join(os.tmpdir(), 'gzh-layout-linelock-'))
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
    await page.evaluate(async ({ script, lines }) => {
      const now = Date.now()
      await (window as any).electronAPI.comic.db.saveProject({
        id: 'e2e-linelock-project',
        name: '出图行锁定回归',
        projectType: 'long',
        createdAt: now,
        updatedAt: now,
        longProjectData: {
          nodes: [
            { id: 'ch-1', type: 'chapter', name: '第一章', order: 0, content: '原文正文占位。' },
          ],
          chapterScripts: [
            {
              id: 'doc-1', chapterId: 'ch-1', content: script,
              modelId: '', templateId: '', prompt: '',
              status: 'completed', source: 'ai',
              contentSourceLength: script.length, createdAt: now, updatedAt: now,
            },
          ],
          // 分镜 = 剧本行的投影（3 行 3 页）
          storyboardRuns: [
            {
              id: 'run-1', chapterId: 'ch-1', sourceContent: '', modelId: '', templateId: '', prompt: '',
              status: 'completed',
              panels: lines.map((text: string, index: number) => ({
                id: `p-${index}`, order: index + 1, content: text, scriptLine: index, assetBindings: [],
              })),
              createdAt: now, updatedAt: now,
            },
          ],
          // 只有第 2 页（行号 1）出过图
          panelArtworks: [
            {
              panelId: 'p-1', chapterId: 'ch-1',
              promptStatus: 'fresh', genStatus: 'done',
              generatedImageIds: ['img-fake-1'], selectedImageId: 'img-fake-1',
              imagePrompt: '他把咖啡杯推过去，室内近景。',
              updatedAt: now,
            },
          ],
        },
      })
      window.location.hash = '#/comic/long-project/e2e-linelock-project'
    }, { script, lines: LINES })

    await page.getByRole('button', { name: '继续创作' }).click()
    await page.getByRole('button', { name: '剧本', exact: true }).first().click()

    const rows = page.locator('.para-card')
    await expect(rows).toHaveCount(3, { timeout: 20_000 })

    // 顶部提示：本章有 1 行已出图
    await expect(page.getByText('1 行已出图')).toBeVisible()

    // 第 2 行（已出图）：合并 / 拆分 / 删除全部禁用，插入仍然可用
    const lockedRow = rows.nth(1)
    await expect(lockedRow).toHaveClass(/is-locked/)
    await expect(lockedRow.locator('.para-act').nth(0)).toBeDisabled() // 合并
    await expect(lockedRow.locator('.para-act').nth(1)).toBeDisabled() // 拆分
    await expect(lockedRow.locator('.para-act').nth(2)).toBeEnabled()  // 插入
    await expect(lockedRow.locator('.para-act').nth(3)).toBeDisabled() // 删除

    // 第 3 行能拆能删，但向上合并会吃掉第 2 页的图 → 合并也禁用
    const nextRow = rows.nth(2)
    await expect(nextRow).not.toHaveClass(/is-locked/)
    await expect(nextRow.locator('.para-act').nth(0)).toBeDisabled()
    await expect(nextRow.locator('.para-act').nth(1)).toBeEnabled()
    await expect(nextRow.locator('.para-act').nth(3)).toBeEnabled()

    // 第 1 行完全不受影响
    const firstRow = rows.nth(0)
    await expect(firstRow.locator('.para-act').nth(1)).toBeEnabled()
    await expect(firstRow.locator('.para-act').nth(3)).toBeEnabled()

    // 整篇文本编辑会绕过逐行锁 → 纯文本模式禁用
    await expect(page.getByRole('button', { name: '纯文本' })).toBeDisabled()

    // 改文字仍然可以（图不动，只改这一行的文字）
    const lockedInput = lockedRow.locator('.para-input')
    await lockedInput.fill('他把凉透的咖啡推过去，"又是这个点。"他补了一句。')
    await rows.nth(0).locator('.para-input').click()
    await expect(lockedInput).toHaveValue('他把凉透的咖啡推过去，"又是这个点。"他补了一句。')

    // 已出图的行不能被清空（清空 = 删掉这一页）
    await lockedInput.fill('')
    await rows.nth(0).locator('.para-input').click()
    await expect(lockedInput).toHaveValue('他把凉透的咖啡推过去，"又是这个点。"他补了一句。')

    await page.screenshot({ path: '.workbuddy/tmp/script-image-lock.png' })
  } finally {
    await application.close()
    await rm(userDataDirectory, { recursive: true, force: true })
  }
})
