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
      hint: '重复引用同一个值没问题，确认不是想写两个不同变量即可。',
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
