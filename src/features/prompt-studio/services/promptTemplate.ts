/**
 * 模板变量：解析 {{变量}}、渲染预览、检查常见书写问题。
 * 全部是本地字符串处理，不调用模型。
 */
import type { TemplateIssue, TemplateVariable } from '../types'

/** 变量占位符：{{变量名}}，允许两侧空白 */
const VARIABLE_RE = /\{\{\s*([^{}]*?)\s*\}\}/g

/** 解析结果：变量列表 + 书写问题 */
export interface TemplateParseResult {
  variables: TemplateVariable[]
  issues: TemplateIssue[]
}

/** 变量名是否像标识符：不含空白、不以数字开头 */
function isValidName(name: string): boolean {
  return /^[^\s{}]+$/.test(name) && !/^\d/.test(name)
}

/** 扫描正文，提取变量并给出本地检查结果 */
export function parseTemplate(content: string): TemplateParseResult {
  const matches = [...content.matchAll(VARIABLE_RE)]
  const variables: TemplateVariable[] = []
  const issues: TemplateIssue[] = []

  for (const match of matches) {
    const name = match[1].trim()
    const existing = variables.find(item => item.name === name)
    if (existing) {
      existing.count += 1
      continue
    }
    variables.push({ name, count: 1 })
  }

  const emptyNames = variables.filter(item => !item.name)
  if (emptyNames.length) {
    issues.push({
      id: 'empty-name',
      level: 'warn',
      message: '有变量没有写名字',
      hint: '把 {{}} 改成 {{变量名}}，或删掉多余的括号。',
    })
  }

  const invalidNames = variables.filter(item => item.name && !isValidName(item.name))
  if (invalidNames.length) {
    issues.push({
      id: 'invalid-name',
      level: 'warn',
      message: `变量名含空格或非法字符：${invalidNames.map(item => item.name).join('、')}`,
      hint: '变量名建议只用字母、数字、下划线或中文短语，避免空格。',
    })
  }

  const openCount = (content.match(/\{\{/g) ?? []).length
  const closeCount = (content.match(/\}\}/g) ?? []).length
  if (openCount !== closeCount) {
    issues.push({
      id: 'unclosed',
      level: 'warn',
      message: '花括号数量不匹配，可能有变量没闭合',
      hint: '检查漏掉的 }} 或多余的 {{。',
    })
  }

  const repeated = variables.filter(item => item.count > 1)
  if (repeated.length) {
    issues.push({
      id: 'repeated',
      level: 'info',
      message: `变量重复出现：${repeated.map(item => `${item.name}×${item.count}`).join('、')}`,
      hint: '通常一个变量只放一个占位符；若确实要把同一份内容插到第二处，说明行里注明另一次的位置。',
    })
  }

  // 占位符要独占一行：嵌在句子里替换时会把整句冲坏（规则文本与生成口径同步要求这一点）
  const inlineNames = new Set<string>()
  for (const line of content.split('\n')) {
    const names = [...line.matchAll(VARIABLE_RE)].map(match => match[1].trim())
    if (!names.length) continue
    const rest = line.replace(VARIABLE_RE, '').replace(/[\s，。；、,.;:：!！?？（）()\[\]【】<>《》\-*+#>|]/g, '')
    if (!rest) continue
    for (const name of names) inlineNames.add(name)
  }
  if (inlineNames.size) {
    issues.push({
      id: 'inline',
      level: 'warn',
      message: `变量嵌在句子里：${[...inlineNames].map(name => `{{${name}}}`).join('、')}`,
      hint: '占位符单独占一行，上方放说明行；句子里提到变量时只写名字，例如「若章节原文为空则终止」。',
    })
  }

  return { variables, issues }
}

/** 用填好的值渲染正文；没填的变量保持原样，方便看出还缺什么 */
export function renderTemplate(content: string, values: Record<string, string>): string {
  return content.replace(VARIABLE_RE, (raw, name: string) => {
    const value = values[name.trim()]
    return value?.trim() ? value : raw
  })
}

/** 找出还没有填值的变量名 */
export function missingVariables(variables: TemplateVariable[], values: Record<string, string>): string[] {
  return variables.filter(item => item.name && !values[item.name]?.trim()).map(item => item.name)
}

/** 找出已填但正文里已经不存在的变量名（正文删改后常见） */
export function staleVariables(variables: TemplateVariable[], values: Record<string, string>): string[] {
  const names = new Set(variables.map(item => item.name))
  return Object.keys(values).filter(name => values[name]?.trim() && !names.has(name))
}

/** 变量 + 它出现在哪几份正文里 */
export interface MergedTemplateVariable extends TemplateVariable {
  /** 出现在第几份（下标），用于「同名变量要填进两份」这种多模板场景 */
  sources: number[]
}

/**
 * 多份模板的变量并集：同名变量只出现一次、计数累加，并记下来源。
 * 版本对比就是「一份值填进两份正文」，所以不能把两份正文拼起来再解析——
 * 那样同一个占位符会被算成「重复出现」。
 */
export function mergeTemplateVariables(contents: string[]): MergedTemplateVariable[] {
  const list: MergedTemplateVariable[] = []
  contents.forEach((content, index) => {
    for (const item of parseTemplate(content).variables) {
      const existing = list.find(entry => entry.name === item.name)
      if (existing) {
        existing.count += item.count
        if (!existing.sources.includes(index)) existing.sources.push(index)
        continue
      }
      list.push({ name: item.name, count: item.count, sources: [index] })
    }
  })
  return list
}
