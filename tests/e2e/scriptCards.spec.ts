import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

/**
 * 回归：剧本页签按**纯文本行**分表（一行一行，左输入右操作），行里只显示文字。
 *
 * 关键约束：这张表只是 `scriptDoc.content` 的视图。这里用「切到纯文本读源码」当探针，
 * 验证编辑与合并都能逐字节正确回写，且不影响其它行。
 */
const SCRIPT = `她推门进来，风铃响了一下。

他把凉透的咖啡推过去，"又是这个点。"

她没回答。窗外的雨还在下。`

test('剧本页签：按行分表、逐行编辑、合并、可切纯文本', async () => {
  test.setTimeout(120_000)
  const userDataDirectory = await mkdtemp(path.join(os.tmpdir(), 'gzh-layout-script-'))
  // 工作台宿主会带 ELECTRON_RUN_AS_NODE=1，Electron 会以纯 node 模式启动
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

    await page.evaluate(async ({ script }) => {
      const now = Date.now()
      await (window as any).electronAPI.comic.db.saveProject({
        id: 'e2e-script-project',
        name: '剧本段落回归',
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
      window.location.hash = '#/comic/long-project/e2e-script-project'
    }, { script: SCRIPT })

    await page.getByRole('button', { name: '继续创作' }).click()
    await page.getByRole('button', { name: '剧本', exact: true }).first().click()

    // 三段各一行，行里就是文字（输入框常驻，不是「点一下才变输入框」）
    await expect(page.locator('.para-card')).toHaveCount(3, { timeout: 15_000 })
    const rows = page.locator('.para-card .para-input')
    await expect(rows.nth(0)).toHaveValue('她推门进来，风铃响了一下。')
    await expect(rows.nth(2)).toHaveValue('她没回答。窗外的雨还在下。')
    await page.screenshot({ path: '.workbuddy/tmp/script-cards.png' })

    // 改第一行：点哪儿光标就在哪儿（textarea 原生定位，不需要自己算偏移）
    await rows.nth(0).click({ position: { x: 40, y: 10 } })
    const caret = await rows.nth(0).evaluate((el) => (el as HTMLTextAreaElement).selectionStart)
    expect(caret).toBeGreaterThan(0)
    expect(caret).toBeLessThan(6)
    await rows.nth(0).fill('她推门进来，风铃响了两下。')
    await page.screenshot({ path: '.workbuddy/tmp/script-cards-editing.png' })
    // Enter 提交（不换行）
    await rows.nth(0).press('Enter')
    await expect(rows.nth(0)).toHaveValue('她推门进来，风铃响了两下。')

    // 第二行合并到上一行
    const secondRow = page.locator('.para-card').nth(1)
    await secondRow.locator('button[title="与上一行合并"]').click()
    await expect(page.locator('.para-card')).toHaveCount(2)

    // 切纯文本：源码必须与卡片所见一致，且只多了一个换行
    await page.getByRole('button', { name: '纯文本', exact: true }).click()
    const plain = page.getByRole('textbox', { name: '漫画剧本' })
    await expect(plain).toBeVisible()
    const value = await plain.inputValue()
    expect(value).toBe('她推门进来，风铃响了两下。他把凉透的咖啡推过去，"又是这个点。"\n\n她没回答。窗外的雨还在下。')
    await page.screenshot({ path: '.workbuddy/tmp/script-plain.png' })

    // 切回表格：行数与内容都保持
    await page.getByRole('button', { name: '表格', exact: true }).click()
    await expect(page.locator('.para-card')).toHaveCount(2)
  } finally {
    await application.close()
    await rm(userDataDirectory, { recursive: true, force: true })
  }
})

/**
 * 回归：单行超长文本（软换行成几十个视觉行）点开头，光标必须落在开头，且不能把列表滚走。
 *
 * 早先用 `<p>` + 点击换 textarea，Chromium 把 caret 记成「元素 + 子节点下标」时会被判成
 * null → 兜到末尾；focus 的自动滚动还会把外层列表一起滚走。现在输入框常驻，
 * 定位交给浏览器，这里守住「点开头就在开头、列表不动」这两条。
 */
test('超长单行：点开头光标在开头，且不把列表滚到底', async () => {
  test.setTimeout(120_000)
  const userDataDirectory = await mkdtemp(path.join(os.tmpdir(), 'gzh-layout-script-long-'))
  const env = { ...process.env } as Record<string, string | undefined>
  delete env.ELECTRON_RUN_AS_NODE
  const application = await electron.launch({
    args: ['.', `--user-data-dir=${userDataDirectory}`],
    cwd: path.resolve('.'),
    env: env as Record<string, string>,
  })

  // 单行约 6000 字：靠软换行铺满好几屏，段落数仍是 1（也是表头固定能用上的前提）
  const long = '雨下了一整夜，便利店的灯还亮着，她把伞靠在门口，回头看了他一眼。'.repeat(160)

  try {
    const page = await application.firstWindow()
    await expect(page.locator('#app')).not.toBeEmpty()

    await page.evaluate(async ({ script }) => {
      const now = Date.now()
      await (window as any).electronAPI.comic.db.saveProject({
        id: 'e2e-long-para-project',
        name: '长段落回归',
        projectType: 'long',
        createdAt: now,
        updatedAt: now,
        longProjectData: {
          nodes: [{ id: 'ch-1', type: 'chapter', name: '第一章', order: 0, content: '原文正文占位。' }],
          chapterScripts: [
            {
              id: 'doc-1', chapterId: 'ch-1', content: script,
              modelId: '', templateId: '', prompt: '',
              status: 'completed', source: 'ai',
              createdAt: now, updatedAt: now,
            },
          ],
        },
      })
      window.location.hash = '#/comic/long-project/e2e-long-para-project'
    }, { script: long })

    await page.getByRole('button', { name: '继续创作' }).click()
    await page.getByRole('button', { name: '剧本', exact: true }).first().click()
    await expect(page.locator('.para-card')).toHaveCount(1, { timeout: 15_000 })

    // 滚动容器是表体（页面里还有别的 custom-scrollbar，别用 .first()）
    const list = page.locator('.para-body')
    await list.evaluate((el) => { el.scrollTop = 0 })
    const before = await list.evaluate((el) => el.scrollTop)

    // 点第一行第一个字附近
    const row = page.locator('.para-card .para-input').first()
    await row.click({ position: { x: 2, y: 8 } })
    const caret = await row.evaluate((el) => (el as HTMLTextAreaElement).selectionStart)
    expect(caret).toBeLessThanOrEqual(1)

    // 没有把列表滚到底，编辑区内部也没有被滚走
    const after = await list.evaluate((el) => el.scrollTop)
    expect(Math.abs(after - before)).toBeLessThan(80)
    expect(await row.evaluate((el) => (el as HTMLTextAreaElement).scrollTop)).toBe(0)

    // 滚动只发生在表体里：表头不跟着走
    const head = page.locator('.para-head')
    await expect(head).toBeVisible()
    const headTop = (await head.boundingBox())?.y ?? 0
    await list.evaluate((el) => { el.scrollTop = 240 })
    await page.waitForTimeout(150)
    const headTopAfter = (await head.boundingBox())?.y ?? 0
    expect((await list.evaluate((el) => el.scrollTop))).toBeGreaterThan(100)
    expect(Math.abs(headTopAfter - headTop)).toBeLessThan(2)

    // 两层结构的三条前提：
    // 1) 外框只负责边框 + 圆角（不滚动），滚动条只出现在表体右侧、从表头下面开始；
    //    表头的宽度因此是外框内宽（不被滚动条槽挤窄），右侧不会空出一条。
    // 2) 表体滚动条槽由表头右侧 padding 补偿，两边的列才对得齐。
    // 3) 表头底色不透明（暗色下 --bg-surface/--bg-elevated 是 rgba，混出来仍透明 → 文字透上来）。
    const frame = await head.evaluate((el) => {
      const head = el as HTMLElement
      const table = head.closest('.para-table') as HTMLElement
      const body = table.querySelector('.para-body') as HTMLElement
      const background = getComputedStyle(head).backgroundColor
      const match = background.match(/rgba?\(([^)]+)\)/)
      const parts = match ? match[1].split(',').map((part) => Number(part.trim())) : []
      const box = table.getBoundingClientRect()
      const headBox = head.getBoundingClientRect()
      const bodyBox = body.getBoundingClientRect()
      return {
        headRadius: getComputedStyle(head).borderTopLeftRadius,
        tableRadius: getComputedStyle(table).borderTopLeftRadius,
        tableOverflowY: getComputedStyle(table).overflowY,
        bodyOverflowY: getComputedStyle(body).overflowY,
        bodyScrolled: Math.round(body.scrollTop),
        tableScrolled: Math.round(table.scrollTop),
        // 表头要贴住外框的 padding box 顶（减掉 1px 边框）
        gapToTop: Math.round(headBox.top - (box.top + table.clientTop)),
        height: Math.round(headBox.height),
        alpha: parts.length === 4 ? parts[3] : 1,
        // 表头铺满整宽：右边缘贴到外框内边缘（差 1px 以内）
        headRight: Math.round(headBox.right),
        frameRight: Math.round(box.right - table.clientLeft),
        // 滚动条只属于表体，且从表头下沿开始（不与表头重叠）
        bodyTopBelowHead: Math.round(bodyBox.top - headBox.bottom),
        bodyRight: Math.round(bodyBox.right),
      }
    })
    expect(frame.headRadius).toBe('0px')
    expect(frame.tableRadius).toBe('6px')
    // 外框不滚、表体滚：滚动条只出现在表体
    expect(frame.tableOverflowY).toBe('hidden')
    expect(frame.tableScrolled).toBe(0)
    expect(frame.bodyOverflowY).toBe('auto')
    expect(frame.bodyScrolled).toBeGreaterThan(100)
    expect(frame.gapToTop).toBeLessThanOrEqual(1)
    // 表头别被压成一条细线
    expect(frame.height).toBeGreaterThanOrEqual(30)
    expect(frame.alpha).toBe(1)
    // 表头铺满整宽：右边缘贴到外框内边缘（差 1px 以内），不留滚动条那一条空白
    expect(Math.abs(frame.headRight - frame.frameRight)).toBeLessThanOrEqual(1)
    // 表体紧接表头下沿，滚动条不会往表头那一行竖上去
    expect(frame.bodyTopBelowHead).toBe(0)
    expect(frame.bodyRight).toBeLessThanOrEqual(frame.headRight)

    // 「操作」列名与行内按钮组左对齐（按钮组从列左边缘开始排，列名跟着贴左才对得上）
    const actionGeo = await page.evaluate(() => {
      const label = document.querySelector('.para-head .head-act')!.getBoundingClientRect()
      const group = document.querySelector('.para-actions')!.getBoundingClientRect()
      return { labelLeft: Math.round(label.left), groupLeft: Math.round(group.left) }
    })
    expect(Math.abs(actionGeo.labelLeft - actionGeo.groupLeft)).toBeLessThanOrEqual(2)
    await page.screenshot({ path: '.workbuddy/tmp/script-long-para.png' })
  } finally {
    await application.close()
    await rm(userDataDirectory, { recursive: true, force: true })
  }
})

/**
 * 回归：转「导入外部 AI 结果」时提示词预览弹窗必须先关掉。
 *
 * 曾经不关：预览弹窗（z-[130] 全屏遮罩）一直盖着，导入弹窗关闭、覆盖确认点完之后
 * 用户看到的还是那层遮罩，表现成「点了覆盖导入没有任何显示」。
 * 这里走完整链路：重新生成 → 预览弹窗 → 导入 → 粘贴 → 保存 → 覆盖导入 → 卡片换成新内容。
 */
test('剧本覆盖导入：预览弹窗让位、覆盖后卡片立即换成新内容', async () => {
  test.setTimeout(120_000)
  const userDataDirectory = await mkdtemp(path.join(os.tmpdir(), 'gzh-layout-script-import-'))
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

    await page.evaluate(async ({ script }) => {
      const now = Date.now()
      const api = (window as any).electronAPI.comic.db
      await api.saveProject({
        id: 'e2e-import-project',
        name: '剧本导入回归',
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
              createdAt: now, updatedAt: now,
            },
          ],
        },
      })
      // 执行栏需要可用模型与剧本模板，否则「重新生成」按钮是禁用的
      await api.saveModelConfig({
        id: 'm-1', name: '测试模型', model: 'gpt-4o', baseUrl: 'http://127.0.0.1:1',
        apiKey: 'x', category: 'llm', sortOrder: 0, createdAt: now, updatedAt: now,
      })
      await api.savePromptTemplate({
        id: 't-1', name: '剧本模板', type: 'script', description: '',
        content: '【章节原文】{{章节原文}}', sortOrder: 0, createdAt: now, updatedAt: now,
      })
      window.location.hash = '#/comic/long-project/e2e-import-project'
    }, { script: SCRIPT })

    await page.getByRole('button', { name: '继续创作' }).click()
    await page.getByRole('button', { name: '剧本', exact: true }).first().click()
    await expect(page.locator('.para-card')).toHaveCount(3, { timeout: 15_000 })

    // 重新生成 → 发送前确认弹窗
    await page.getByRole('button', { name: '重新生成' }).click()
    await expect(page.getByText('确认发送内容')).toBeVisible()

    // 点「导入外部 AI 结果」：预览弹窗必须让位（否则整屏遮罩会盖住导入结果）
    await page.getByRole('button', { name: '导入外部 AI 结果' }).click()
    await expect(page.getByText('确认发送内容')).toBeHidden()
    const paste = page.getByRole('textbox', { name: '粘贴导入内容' })
    await expect(paste).toBeVisible()
    // 外部 AI 返回的就是逐行 Markdown（全篇没有空行）——每行必须各成一张卡
    const imported = ['## 场景 S01 · 雨夜', '### 1 场景信息', '- 场景：便利店门口', '- 出场人物：她']
    await paste.fill(imported.join('\n'))

    // 保存 → 本章已有剧本 → 覆盖确认
    await page.getByRole('button', { name: '保存', exact: true }).click()
    await expect(page.getByText('覆盖已有内容')).toBeVisible()
    await page.getByRole('button', { name: '覆盖导入' }).click()

    // 两个弹窗都关闭，表格换成导入的内容（一行一行）
    await expect(paste).toBeHidden()
    await expect(page.getByText('覆盖已有内容')).toBeHidden()
    await expect(page.locator('.para-card')).toHaveCount(imported.length, { timeout: 15_000 })
    const values = await page.locator('.para-card .para-input')
      .evaluateAll((nodes) => nodes.map((node) => (node as HTMLTextAreaElement).value))
    expect(values).toEqual(imported)
    await page.screenshot({ path: '.workbuddy/tmp/script-import.png' })
  } finally {
    await application.close()
    await rm(userDataDirectory, { recursive: true, force: true })
  }
})
