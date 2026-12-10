import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { TemplateType } from '@comic/types'
import { RECOMMENDED_TEMPLATES } from '@comic/services/promptTemplateRegistry'

/** 用户自定义的「默认提示词」覆盖项；没有覆盖时回落到代码里的出厂默认。 */
export interface PromptDefaultOverride {
  name?: string
  description?: string
  content: string
  updatedAt: number
}

export interface EffectiveDefault {
  name: string
  description: string
  content: string
}

const STORAGE_KEY = 'gzh-layout:prompt-default-overrides:v1'

function readStored(): Partial<Record<TemplateType, PromptDefaultOverride>> {
  if (typeof localStorage === 'undefined') return {}
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return {}
    const out: Partial<Record<TemplateType, PromptDefaultOverride>> = {}
    for (const [type, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!value || typeof value !== 'object') continue
      const item = value as Partial<PromptDefaultOverride>
      if (typeof item.content !== 'string' || !item.content.trim()) continue
      out[type as TemplateType] = {
        name: typeof item.name === 'string' ? item.name : undefined,
        description: typeof item.description === 'string' ? item.description : undefined,
        content: item.content,
        updatedAt: typeof item.updatedAt === 'number' ? item.updatedAt : Date.now(),
      }
    }
    return out
  } catch {
    return {}
  }
}

/**
 * 「默认提示词」的本地覆盖层。
 *
 * 为什么需要：推荐模板（RECOMMENDED_TEMPLATES）写在代码里，用户每次想调默认文案都要改代码。
 * 这里把用户的覆盖存进 localStorage（仅本机），「填入推荐模板」「新建模板（填入推荐内容）」
 * 都读 effective(type)：有覆盖用覆盖，没有才用代码默认；随时可以恢复出厂版本。
 */
export const usePromptDefaultsStore = defineStore('promptDefaults', () => {
  const overrides = ref<Partial<Record<TemplateType, PromptDefaultOverride>>>(readStored())

  function persist() {
    if (typeof localStorage === 'undefined') return
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(overrides.value))
    } catch (error) {
      console.error('保存默认提示词失败:', error)
    }
  }

  /** 代码里的出厂默认（只读）。 */
  function codeDefault(type: TemplateType): EffectiveDefault | null {
    const preset = RECOMMENDED_TEMPLATES[type]
    return preset ? { name: preset.name, description: preset.description, content: preset.content } : null
  }

  /** 当前生效的默认：用户覆盖优先。 */
  function effective(type: TemplateType): EffectiveDefault | null {
    const base = codeDefault(type)
    const override = overrides.value[type]
    if (!override) return base
    return {
      name: override.name?.trim() || base?.name || '',
      description: override.description ?? base?.description ?? '',
      content: override.content,
    }
  }

  function isOverridden(type: TemplateType): boolean {
    return Boolean(overrides.value[type])
  }

  function save(type: TemplateType, patch: { name?: string; description?: string; content: string }) {
    overrides.value = {
      ...overrides.value,
      [type]: {
        name: patch.name?.trim() || undefined,
        description: patch.description,
        content: patch.content,
        updatedAt: Date.now(),
      },
    }
    persist()
  }

  function reset(type: TemplateType) {
    const next = { ...overrides.value }
    delete next[type]
    overrides.value = next
    persist()
  }

  return { overrides, codeDefault, effective, isOverridden, save, reset }
})
