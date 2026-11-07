/**
 * 设置页模板 → 提示词工作台的瞬时交接。
 * 模板内容可能带着设置页里未保存的表单编辑，不适合走 URL query；
 * 用 sessionStorage 做一次性内存传递：设置页写入 → 工作台读走即清，不落库、不进会话存储。
 * 读不到或格式坏了就返回 null，工作台按正常入口进入。
 */

export type PromptStudioHandoffAction = 'generate' | 'optimize'

export interface PromptStudioHandoff {
  /** 进工作台后的动作：generate = 模板作底稿去生成；optimize = 模板代入优化原文位 */
  action: PromptStudioHandoffAction
  /** 会话标题，取模板名 */
  title: string
  /** 模板内容（调用方负责先把旧占位符归一化成中文变量） */
  content: string
}

const HANDOFF_KEY = 'prompt-studio:template-handoff'

/** 设置页调用：写入交接数据后跳转 /prompt-studio */
export function writeTemplateHandoff(handoff: PromptStudioHandoff): void {
  sessionStorage.setItem(HANDOFF_KEY, JSON.stringify(handoff))
}

/** 工作台调用：读出并立刻清掉交接数据，保证一次性消费 */
export function readTemplateHandoff(): PromptStudioHandoff | null {
  const raw = sessionStorage.getItem(HANDOFF_KEY)
  if (!raw) return null
  sessionStorage.removeItem(HANDOFF_KEY)
  try {
    const parsed = JSON.parse(raw) as Partial<PromptStudioHandoff>
    if (
      (parsed.action !== 'generate' && parsed.action !== 'optimize') ||
      typeof parsed.content !== 'string' ||
      !parsed.content.trim()
    ) {
      return null
    }
    return {
      action: parsed.action,
      title:
        typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title.trim() : '未命名模板',
      content: parsed.content,
    }
  } catch {
    return null
  }
}
