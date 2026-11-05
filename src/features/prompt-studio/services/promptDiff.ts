/**
 * 段落级 diff：按行比较两个版本，供「版本对比」对话框使用。
 * 提示词通常几十行，直接 LCS 足够，不引入额外依赖。
 */
import type { PromptDiffLine } from '../types'

/** 把文本切成用于比较的行（保留空行，便于看出段落间隔变化） */
function toLines(content: string): string[] {
  return content.replace(/\r\n/g, '\n').split('\n')
}

/**
 * 计算两段文本的行级差异。
 * @param before 旧版本内容
 * @param after 新版本内容
 * @returns 按顺序排列的差异行；same 表示未变，add 表示新增，remove 表示删除
 */
export function diffPromptLines(before: string, after: string): PromptDiffLine[] {
  const a = toLines(before)
  const b = toLines(after)
  const rows = a.length
  const cols = b.length

  // lcs[i][j] = a[i:] 与 b[j:] 的最长公共子序列长度
  const lcs: number[][] = Array.from({ length: rows + 1 }, () => new Array<number>(cols + 1).fill(0))
  for (let i = rows - 1; i >= 0; i -= 1) {
    for (let j = cols - 1; j >= 0; j -= 1) {
      lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1])
    }
  }

  const result: PromptDiffLine[] = []
  let i = 0
  let j = 0
  while (i < rows && j < cols) {
    if (a[i] === b[j]) {
      result.push({ type: 'same', text: a[i] })
      i += 1
      j += 1
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) {
      result.push({ type: 'remove', text: a[i] })
      i += 1
    } else {
      result.push({ type: 'add', text: b[j] })
      j += 1
    }
  }
  while (i < rows) {
    result.push({ type: 'remove', text: a[i] })
    i += 1
  }
  while (j < cols) {
    result.push({ type: 'add', text: b[j] })
    j += 1
  }
  return result
}

/**
 * 折叠未改动的长段落：保留每处改动前后各若干行作为上下文。
 * 长提示词整体 diff 有几十行未变内容时，只看差异更省力。
 * @param context 每处改动保留的上下文行数（0 表示只留改动行）
 */
export function collapseUnchanged(lines: PromptDiffLine[], context = 1): PromptDiffLine[] {
  if (context < 0) return lines
  const keep = new Array<boolean>(lines.length).fill(false)
  lines.forEach((line, index) => {
    if (line.type === 'same') return
    for (let offset = -context; offset <= context; offset += 1) {
      const target = index + offset
      if (target >= 0 && target < lines.length) keep[target] = true
    }
  })
  return lines.filter((_, index) => keep[index])
}

/** 差异统计：新增 / 删除行数，用于列表上的「±」标记 */
export function summarizeDiff(lines: PromptDiffLine[]): { added: number; removed: number } {
  return lines.reduce(
    (acc, line) => {
      if (line.type === 'add') acc.added += 1
      if (line.type === 'remove') acc.removed += 1
      return acc
    },
    { added: 0, removed: 0 },
  )
}
