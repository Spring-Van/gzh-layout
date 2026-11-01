/**
 * 可取消的等待。
 *
 * 轮询生图任务时，普通 `setTimeout` 在用户点「取消」后仍会睡满整个间隔，
 * 表现为“点了取消没反应”。这里在 abort 时立刻清掉定时器并抛错，
 * 让调用方的取消路径马上生效。
 *
 * @param ms - 等待毫秒数
 * @param signal - 取消信号；已取消时立即抛错
 */
export function abortableDelay(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException('已取消', 'AbortError'))
  }
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(new DOMException('已取消', 'AbortError'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}
