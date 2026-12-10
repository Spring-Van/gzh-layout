import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { usePromptDefaultsStore } from '../../src/stores/promptDefaults'
import { RECOMMENDED_TEMPLATES } from '../../src/modules/comic/services/promptTemplateRegistry'

describe('promptDefaults · 默认提示词的用户覆盖', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('没有覆盖时返回代码内置的默认模板', () => {
    const store = usePromptDefaultsStore()
    const effective = store.effective('script')
    expect(effective?.content).toBe(RECOMMENDED_TEMPLATES.script!.content)
    expect(effective?.name).toBe(RECOMMENDED_TEMPLATES.script!.name)
    expect(store.isOverridden('script')).toBe(false)
  })

  it('保存后生效，且只影响对应类型', () => {
    const store = usePromptDefaultsStore()
    store.save('script', { name: '我的剧本默认', description: '自定义', content: '只输出正文。' })

    expect(store.isOverridden('script')).toBe(true)
    expect(store.effective('script')).toEqual({
      name: '我的剧本默认',
      description: '自定义',
      content: '只输出正文。',
    })
    // 其它类型不受影响
    expect(store.isOverridden('analysis')).toBe(false)
    expect(store.effective('analysis')?.content).toBe(RECOMMENDED_TEMPLATES.analysis!.content)
  })

  it('名称留空时回落到代码默认名称', () => {
    const store = usePromptDefaultsStore()
    store.save('analysis', { name: '   ', content: '新的分析默认。' })
    expect(store.effective('analysis')?.name).toBe(RECOMMENDED_TEMPLATES.analysis!.name)
    expect(store.effective('analysis')?.content).toBe('新的分析默认。')
  })

  it('恢复出厂默认后覆盖被清除', () => {
    const store = usePromptDefaultsStore()
    store.save('script', { content: '临时内容。' })
    expect(store.isOverridden('script')).toBe(true)

    store.reset('script')
    expect(store.isOverridden('script')).toBe(false)
    expect(store.effective('script')?.content).toBe(RECOMMENDED_TEMPLATES.script!.content)
  })

  it('没有内置默认的类型返回 null', () => {
    const store = usePromptDefaultsStore()
    expect(store.effective('style' as never)).toBeNull()
  })
})
