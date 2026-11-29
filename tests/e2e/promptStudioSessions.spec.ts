import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

/**
 * 回归：删除会话后所有输入框必须仍然可输入。
 * 历史 bug：busy/reviewBusy 等状态残留，把左右两侧的 textarea 永久禁用（用户多次实报）。
 * 这里直接驱动真实 Electron 界面，覆盖「删当前 / 删唯一 / 删非当前 / 优化模式 / 来回切换」。
 */
test('deleting sessions never locks the editors', async () => {
  const userDataDirectory = await mkdtemp(path.join(os.tmpdir(), 'gzh-layout-sessions-'))
  // 工作台宿主会带 ELECTRON_RUN_AS_NODE=1，Electron 会以纯 node 模式启动（不认 --remote-debugging-port）
  const env = { ...process.env } as Record<string, string | undefined>
  delete env.ELECTRON_RUN_AS_NODE
  const application = await electron.launch({
    args: ['.', `--user-data-dir=${userDataDirectory}`],
    cwd: path.resolve('.'),
    env: env as Record<string, string>,
  })

  try {
    const page = await application.firstWindow()
    const pageErrors: string[] = []
    page.on('pageerror', error => pageErrors.push(error.message))
    /** 原生 window.confirm 会让窗口丢掉键盘焦点，出现即视为回归 */
    page.on('dialog', async dialog => {
      pageErrors.push(`出现了原生对话框：${dialog.message()}`)
      await dialog.accept()
    })

    await page.waitForSelector('#app *', { timeout: 20_000 })
    await page.evaluate(() => {
      window.location.hash = '#/prompt-studio'
    })
    await page.waitForSelector('textarea', { timeout: 20_000 })
    await page.waitForTimeout(1000)

    /** 会话栏默认收起，先展开 */
    const handle = page.locator('button[title="展开会话列表"]')
    if (await handle.count()) await handle.click()
    await page.waitForTimeout(300)

    /** 每个可见输入框都必须：未禁用 + 真的能打进去字 */
    const assertEditable = async (label: string) => {
      const visible = page.locator('textarea:visible')
      const count = await visible.count()
      expect(count, `${label}: 至少有一个输入框`).toBeGreaterThan(0)
      for (let index = 0; index < count; index += 1) {
        const area = visible.nth(index)
        await expect(area, `${label}: 第 ${index + 1} 个输入框被禁用`).toBeEnabled()
        const marker = `[${label}-${index}]`
        await area.click()
        await area.pressSequentially(marker)
        expect(await area.inputValue(), `${label}: 第 ${index + 1} 个输入框打不进字`).toContain(marker)
      }
    }

    const createSession = async () => {
      await page.locator('button[title="新建会话"]').click()
      await page.waitForTimeout(400)
    }
    const deleteSession = async (position: 'first' | 'last' = 'first') => {
      await page.locator('button[title="删除会话"]')[position]().click({ force: true })
      /** 确认走应用内弹窗（原生 confirm 会丢键盘焦点） */
      const dialogConfirm = page.getByRole('button', { name: '删除', exact: true })
      await expect(dialogConfirm).toBeVisible()
      await dialogConfirm.click()
      await page.waitForTimeout(900)
      expect(await page.evaluate(() => document.hasFocus()), '删除后窗口必须仍持有键盘焦点').toBe(true)
    }

    /** A. 删除当前会话，还剩一条 */
    await createSession()
    await deleteSession()
    await assertEditable('A-删除当前会话')

    /** B. 删除唯一一条会话，会自动补一条空白会话 */
    await deleteSession()
    await assertEditable('B-删除唯一会话')

    /** C. 删除非当前会话 */
    await createSession()
    await createSession()
    await deleteSession('last')
    await assertEditable('C-删除非当前会话')

    /** D. 优化模式删除会话 */
    await page.getByRole('button', { name: '优化', exact: true }).click()
    await page.waitForTimeout(800)
    await assertEditable('D0-优化模式初始')
    await createSession()
    await deleteSession()
    await assertEditable('D-优化模式删除')

    /** E. 切回生成模式再删 */
    await page.getByRole('button', { name: '生成', exact: true }).click()
    await page.waitForTimeout(800)
    await deleteSession()
    await assertEditable('E-生成模式再次删除')

    expect(pageErrors, '整个过程不应有未捕获的运行时错误').toEqual([])
  } finally {
    await application.close()
    await rm(userDataDirectory, { recursive: true, force: true })
  }
})
