/**
 * 批量生图的并发数：一处定义，四处消费（分镜 / 资产 / 短篇批量、绘图配置抽屉）。
 *
 * 为什么需要它：图像接口单张要 20~60s，30 镜串行要半小时；并发能把整章压到几分钟。
 * 但并发是**接口层**参数（同一把 API Key 同时压几个请求），不是某一类资产的属性，
 * 所以只有项目级绘图配置里的一个 `concurrency`，不为「人物/场景/道具」各存一份。
 */

/** 默认并发数：多数中转网关实测扛得住，再高开始出现 429。 */
export const DEFAULT_BATCH_GEN_CONCURRENCY = 15;

/** 上限：再多不是提速，是把网关打成 429 然后整批失败。 */
export const MAX_BATCH_GEN_CONCURRENCY = 20;

/** 把任意输入收敛成合法并发数（抽屉输入框用；空、0、负数、NaN 一律回落默认）。 */
export function clampBatchConcurrency(value: unknown): number {
  const raw = Math.floor(Number(value));
  if (!Number.isFinite(raw) || raw <= 0) return DEFAULT_BATCH_GEN_CONCURRENCY;
  return Math.min(raw, MAX_BATCH_GEN_CONCURRENCY);
}

/**
 * 实际并发数 = 配置值（缺省 15），并且不超过待生成数量。
 * 少于任务数才有意义：3 张图配 15 并发就是 3 路。
 */
export function resolveBatchConcurrency(
  config: { concurrency?: number } | null | undefined,
  pendingCount: number,
): number {
  const wanted = clampBatchConcurrency(config?.concurrency ?? DEFAULT_BATCH_GEN_CONCURRENCY);
  return Math.max(1, Math.min(wanted, Math.max(1, Math.floor(pendingCount))));
}
