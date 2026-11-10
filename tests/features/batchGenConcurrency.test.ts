import { describe, expect, it } from 'vitest';
import {
  clampBatchConcurrency,
  DEFAULT_BATCH_GEN_CONCURRENCY,
  MAX_BATCH_GEN_CONCURRENCY,
  resolveBatchConcurrency,
} from '../../src/modules/comic/utils/batchGenConcurrency';
import {
  migrateLegacyImageGenConfig,
  normalizeImageGenConfig,
} from '../../src/modules/comic/utils/sharedBlocks';
import type { ImageGenConfig } from '../../src/modules/comic/types';

/**
 * 批量生图并发数：分镜、资产生图、短篇批量三处共用同一份项目级配置
 * （`ImageGenConfig.concurrency`，绘图配置抽屉里可调）。
 */
describe('批量生图并发数', () => {
  it('未配置时默认 15，且不超过待生成数量', () => {
    expect(DEFAULT_BATCH_GEN_CONCURRENCY).toBe(15);
    expect(resolveBatchConcurrency(undefined, 40)).toBe(15);
    expect(resolveBatchConcurrency({}, 40)).toBe(15);
    // 只剩 3 张要出图，配 15 也只开 3 路
    expect(resolveBatchConcurrency({ concurrency: 15 }, 3)).toBe(3);
    expect(resolveBatchConcurrency({ concurrency: 15 }, 0)).toBe(1);
  });

  it('配置值生效并夹在 [1, 上限] 内', () => {
    expect(resolveBatchConcurrency({ concurrency: 5 }, 40)).toBe(5);
    expect(resolveBatchConcurrency({ concurrency: 1 }, 40)).toBe(1);
    // 超过上限不是提速，是把网关打成 429
    expect(resolveBatchConcurrency({ concurrency: 999 }, 40)).toBe(MAX_BATCH_GEN_CONCURRENCY);
    expect(resolveBatchConcurrency({ concurrency: 0 }, 40)).toBe(DEFAULT_BATCH_GEN_CONCURRENCY);
    expect(resolveBatchConcurrency({ concurrency: -3 }, 40)).toBe(DEFAULT_BATCH_GEN_CONCURRENCY);
    expect(resolveBatchConcurrency({ concurrency: Number.NaN }, 40)).toBe(DEFAULT_BATCH_GEN_CONCURRENCY);
  });

  it('抽屉输入框的空串/小数被收敛成整数并发数', () => {
    // v-model.number 清空输入框会得到 ''
    expect(clampBatchConcurrency('')).toBe(DEFAULT_BATCH_GEN_CONCURRENCY);
    expect(clampBatchConcurrency('6')).toBe(6);
    expect(clampBatchConcurrency(4.8)).toBe(4);
    expect(clampBatchConcurrency(30)).toBe(MAX_BATCH_GEN_CONCURRENCY);
  });
});

/**
 * 回归：配置归一化是**白名单重建**，新增字段漏一行就等于每次点「保存配置」都把并发数清空。
 * 抽屉保存走 `normalizeImageGenConfig`，所以它必须原样带出 `concurrency`。
 */
describe('绘图配置字段白名单保留并发数', () => {
  const base: ImageGenConfig = {
    imageModelId: 'model-1',
    aspectRatio: '3:4',
    resolution: '1K',
    quality: '',
    sharedBlocks: [],
    concurrency: 8,
  };

  it('normalizeImageGenConfig 保留 concurrency', () => {
    expect(normalizeImageGenConfig(base).concurrency).toBe(8);
  });

  it('migrateLegacyImageGenConfig 两条路径都保留 concurrency', () => {
    // 路径一：已有 sharedBlocks → 走 normalize
    expect(migrateLegacyImageGenConfig(base).concurrency).toBe(8);
    // 路径二：旧版扁平字段（无 sharedBlocks）→ 自己拼 blocks 后返回
    const legacy: ImageGenConfig = { ...base, sharedBlocks: [], promptPrefix: '前置' };
    expect(migrateLegacyImageGenConfig(legacy).concurrency).toBe(8);
    // 从没配置过 → 不塞默认值（读取方用 resolveBatchConcurrency 兜底）
    expect(migrateLegacyImageGenConfig(null).concurrency).toBeUndefined();
  });
});
