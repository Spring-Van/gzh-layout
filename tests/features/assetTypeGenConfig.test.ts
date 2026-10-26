import { describe, expect, it } from 'vitest'
import type { AssetGenConfig, SharedPromptBlock } from '../../src/modules/comic/types'
import {
  ASSET_GEN_TYPE_FIELDS,
  emptyTypeGenConfig,
  isLegacyAssetGenConfig,
  resolveTypeGenConfig,
  syncTypeGenConfig,
  withTypeGenConfig,
} from '../../src/modules/comic/services/assetTypeGenConfig'

/** 造一个共用属性块（只关心会被拷贝 / 改动的字段）。 */
function block(id: string, name: string): SharedPromptBlock {
  return {
    id,
    name,
    description: `${name}描述`,
    insertPosition: 'front',
    sortOrder: 0,
    contentSource: 'manual',
    enableRefImages: false,
    referenceImages: [],
  } as SharedPromptBlock
}

/**
 * 资产按类型分开的生图配置（2026-10-25）：
 * 人物 / 场景 / 道具各一套模型、比例、共用属性、版式；老项目的扁平字段仍作回落。
 * 这些断言守住四件事：
 * ① `byType` 优先、缺省回落旧字段（升级不改数据也不改行为）；
 * ② 写回只动目标类型，别把 `promptModelId`（提示词弹窗记忆）冲掉；
 * ③ 同步是**深拷贝**，复制过去之后两类不能共享同一个数组 / 同一个块对象；且只同步「绘画模型 + 共用属性」，
 *    **版式保留目标自己的**（三类版式互斥，跨类型复制会被拼进对方提示词）；
 * ④ 版式 `undefined`（从没配过）与 `''`（主动清空）必须能区分。
 */
describe('assetTypeGenConfig · 按资产类型分开的配置', () => {
  it('类型字段固定三类，顺序为 人物 → 场景 → 道具', () => {
    expect(ASSET_GEN_TYPE_FIELDS.map((field) => field.type)).toEqual(['character', 'scene', 'prop'])
    expect(ASSET_GEN_TYPE_FIELDS.map((field) => field.label)).toEqual(['人物', '场景', '道具'])
  })

  it('空配置：字段齐全但都是空值（调用方不用再判空）', () => {
    expect(emptyTypeGenConfig()).toEqual({
      imageModelId: '',
      aspectRatio: '',
      resolution: '',
      quality: '',
      sharedBlocks: [],
      layoutPrompt: undefined,
    })
  })

  it('byType 优先：三类各读各的模型 / 比例 / 共用属性 / 版式', () => {
    const config: AssetGenConfig = {
      byType: {
        character: { imageModelId: 'char-model', aspectRatio: '3:4', resolution: '2K', sharedBlocks: [block('b1', '人物风格')], layoutPrompt: '人物版式' },
        scene: { imageModelId: 'scene-model', aspectRatio: '16:9', resolution: '4K', sharedBlocks: [], layoutPrompt: '场景版式' },
      },
      // 旧字段故意写成不一样的：新结构必须优先
      imageModelId: 'legacy-model',
      aspectRatio: '1:1',
    }
    const character = resolveTypeGenConfig(config, 'character')
    expect(character.imageModelId).toBe('char-model')
    expect(character.aspectRatio).toBe('3:4')
    expect(character.layoutPrompt).toBe('人物版式')
    expect(character.sharedBlocks?.map((item) => item.name)).toEqual(['人物风格'])

    const scene = resolveTypeGenConfig(config, 'scene')
    expect(scene.imageModelId).toBe('scene-model')
    expect(scene.aspectRatio).toBe('16:9')
    expect(scene.sharedBlocks).toEqual([])

    // 道具这一类没配过 → 回落旧扁平字段（升级后行为不变）
    const prop = resolveTypeGenConfig(config, 'prop')
    expect(prop.imageModelId).toBe('legacy-model')
    expect(prop.aspectRatio).toBe('1:1')
    // 版式仍按类型取（旧结构的 layoutPrompts[type]；缺失时是 undefined，交给 resolveLayoutPrompt 兜推荐文本）
    expect(prop.layoutPrompt).toBeUndefined()
  })

  it('旧结构回落：layoutPrompts 按类型取，空串保持空串（= 用户主动清空）', () => {
    const legacy: AssetGenConfig = {
      imageModelId: 'm',
      aspectRatio: '1:1',
      resolution: '1K',
      quality: 'hd',
      sharedBlocks: [block('b1', '旧风格')],
      layoutPrompts: { character: '', scene: '场景版式' },
    }
    expect(resolveTypeGenConfig(legacy, 'character').layoutPrompt).toBe('')
    expect(resolveTypeGenConfig(legacy, 'character').quality).toBe('hd')
    expect(resolveTypeGenConfig(legacy, 'scene').layoutPrompt).toBe('场景版式')
    expect(resolveTypeGenConfig(legacy, 'prop').layoutPrompt).toBeUndefined()
    // 完全没配置（新项目第一次打开）
    expect(resolveTypeGenConfig(undefined, 'scene')).toMatchObject({ imageModelId: '', sharedBlocks: [] })
  })

  it('写回只动目标类型，保留其他类型与提示词弹窗记忆的模型 / 模板', () => {
    const config: AssetGenConfig = {
      promptModelId: 'llm-1',
      promptTemplateId: 'tpl-1',
      concurrency: 3,
      byType: { character: { imageModelId: 'char-model', aspectRatio: '3:4', resolution: '', sharedBlocks: [] } },
    }
    const next = withTypeGenConfig(config, 'scene', { imageModelId: 'scene-model', aspectRatio: '16:9', resolution: '2K', sharedBlocks: [] })
    expect(next.promptModelId).toBe('llm-1')
    expect(next.promptTemplateId).toBe('tpl-1')
    expect(next.concurrency).toBe(3)
    expect(next.byType?.character?.imageModelId).toBe('char-model')
    expect(next.byType?.scene?.imageModelId).toBe('scene-model')
    // 原配置不被就地修改（Vue 里靠替换引用触发刷新）
    expect(config.byType?.scene).toBeUndefined()
  })

  it('同步其他类型：只带绘画模型 + 共用属性，版式保留目标自己的（绝不跨类型复制）', () => {
    const config: AssetGenConfig = {
      byType: {
        character: {
          imageModelId: 'char-model',
          aspectRatio: '3:4',
          resolution: '2K',
          quality: 'high',
          sharedBlocks: [block('b1', '人物风格')],
          layoutPrompt: '人物版式',
        },
        scene: {
          imageModelId: 'scene-model',
          aspectRatio: '16:9',
          resolution: '1K',
          sharedBlocks: [block('b9', '场景风格')],
          layoutPrompt: '场景版式',
        },
      },
    }
    const synced = syncTypeGenConfig(config, 'character', ['scene', 'prop'])
    // 绘画模型 tab 四项都过来
    expect(synced.byType?.scene?.imageModelId).toBe('char-model')
    expect(synced.byType?.scene?.aspectRatio).toBe('3:4')
    expect(synced.byType?.scene?.resolution).toBe('2K')
    expect(synced.byType?.scene?.quality).toBe('high')
    // 共用属性 tab 整份覆盖
    expect(synced.byType?.prop?.sharedBlocks?.map((item) => item.name)).toEqual(['人物风格'])
    // 🔴 版式不跨类型（三类版式互斥：人物 1×4 / 场景全景「不出现人物」/ 道具三视图）
    expect(synced.byType?.scene?.layoutPrompt).toBe('场景版式')
    // 目标从没配过版式 → 同步后仍是 undefined（生图时用该类型的推荐文本兜底）
    expect(synced.byType?.prop?.layoutPrompt).toBeUndefined()

    // 深拷贝：改场景的块 / 数组不能影响到人物
    synced.byType!.scene!.sharedBlocks![0].name = '被改过的名字'
    synced.byType!.scene!.sharedBlocks!.push(block('b2', '新增块'))
    expect(synced.byType?.character?.sharedBlocks?.map((item) => item.name)).toEqual(['人物风格'])
    expect(synced.byType?.character?.sharedBlocks).toHaveLength(1)

    // 源类型自己不会被复制成自己那份
    const onlyProp = syncTypeGenConfig(config, 'character', ['character'])
    expect(onlyProp.byType?.scene?.imageModelId).toBe('scene-model')
  })

  it('同步时「主动清空版式」（空串）也是目标自己的状态，不能被源覆盖', () => {
    const synced = syncTypeGenConfig(
      {
        byType: {
          prop: { imageModelId: 'prop-model', aspectRatio: '1:1', resolution: '2K', sharedBlocks: [], layoutPrompt: '道具版式' },
          character: { imageModelId: '', aspectRatio: '', resolution: '', sharedBlocks: [], layoutPrompt: '' },
        },
      },
      'prop',
      ['character'],
    )
    expect(synced.byType?.character?.imageModelId).toBe('prop-model')
    // '' = 用户主动清空（不拼版式），不是「没配过」，必须原样保留
    expect(synced.byType?.character?.layoutPrompt).toBe('')
  })

  it('legacy 判定：没有 byType 才算旧版（UI 用它提示「改一次就分成三份」）', () => {
    expect(isLegacyAssetGenConfig(undefined)).toBe(true)
    expect(isLegacyAssetGenConfig({ imageModelId: 'm', aspectRatio: '', resolution: '' })).toBe(true)
    expect(isLegacyAssetGenConfig({ byType: {} })).toBe(true)
    expect(isLegacyAssetGenConfig({ byType: { scene: { imageModelId: 'm', aspectRatio: '', resolution: '' } } })).toBe(false)
  })
})
