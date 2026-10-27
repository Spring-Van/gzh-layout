/**
 * 磁盘图片占用统计与孤儿清理（面向系统设置页）。
 *
 * 应用里有**两套互不相干的图片目录**，都只增不减过：
 *
 * - `userData/comic-images/<项目名>__<id前6位>/<分类>/<sha1>.<ext>`
 *   长篇 / 单篇项目的成品图、上传图、参考图 —— 引用在 `comic-gen.json` 里。
 * - `userData/image-studio/images/<id>-main.<ext> | <id>-ref-<n>.<ext>`
 *   生图工作台的历史记录 —— 引用在 `image-studio/history.json` 里。
 *
 * 自动回收的触发点是「应用启动」与「删项目 / 保存历史」；这里额外给设置页一个
 * 可以随时查看占用、手动清一次的口子。
 *
 * 两套的孤儿判据都是「磁盘上有、自己的元数据里零引用」，且都有保护期
 * （元数据后写，中途失败时刚写完的图还不在引用里）。
 */

import { comicDbService } from './comic-database.service';
import { imageHistoryService } from './image-history.service';
import { projectImageStore } from './project-image-store';
import type {
  ImageStorageBucket,
  ImageStorageCleanResult,
  ImageStorageUsage,
} from '../../src/types/imageStorage';

// 占用统计的形状与渲染层共用一份定义（`src/types/imageStorage.ts`），不在这里另写一套
export type { ImageStorageBucket, ImageStorageCleanResult, ImageStorageUsage };

function summarize(buckets: ImageStorageBucket[]) {
  return {
    totalFiles: buckets.reduce((sum, bucket) => sum + bucket.files, 0),
    totalBytes: buckets.reduce((sum, bucket) => sum + bucket.bytes, 0),
    totalOrphanFiles: buckets.reduce((sum, bucket) => sum + bucket.orphanFiles, 0),
    totalOrphanBytes: buckets.reduce((sum, bucket) => sum + bucket.orphanBytes, 0),
  };
}

/** 统计两套目录的占用（不删任何文件）。 */
export function scanImageStorage(): ImageStorageUsage {
  const comicFiles = projectImageStore.listProjectImages();
  const comicPrune = comicDbService.pruneOrphanImages({ dryRun: true });
  const comic: ImageStorageBucket = {
    files: comicFiles.length,
    bytes: comicFiles.reduce((sum, file) => sum + file.bytes, 0),
    orphanFiles: comicPrune.removed.length,
    orphanBytes: comicPrune.removedBytes,
    skippedRecent: comicPrune.skippedRecent,
    safeToClean: true,
  };

  const historyFiles = imageHistoryService.listHistoryImages();
  const historyPrune = imageHistoryService.pruneOrphanImages({ dryRun: true });
  const history: ImageStorageBucket = {
    files: historyFiles.length,
    bytes: historyFiles.reduce((sum, file) => sum + file.bytes, 0),
    orphanFiles: historyPrune.removedFilenames.length,
    orphanBytes: historyPrune.removedBytes,
    skippedRecent: historyPrune.skippedRecent,
    safeToClean: historyPrune.metadataReadable,
  };

  return { comic, history, ...summarize([comic, history]) };
}

/** 真删两套目录里的孤儿文件，返回清理后的占用与本次回收量。 */
export function cleanImageStorage(): ImageStorageCleanResult {
  const comicPrune = comicDbService.pruneOrphanImages();
  const historyPrune = imageHistoryService.pruneOrphanImages();
  const usage = scanImageStorage();
  return {
    ...usage,
    removedFiles: comicPrune.removed.length + historyPrune.removedFilenames.length,
    removedBytes: comicPrune.removedBytes + historyPrune.removedBytes,
  };
}

/** 启动时跑一次：收拾上一次运行留下的历史目录孤儿文件。 */
export function pruneHistoryImagesOnStartup(): void {
  try {
    const result = imageHistoryService.pruneOrphanImages();
    if (result.removedFilenames.length) {
      const mb = (result.removedBytes / 1024 / 1024).toFixed(2);
      console.log(`[image-history] 回收孤儿图片 ${result.removedFilenames.length} 个（${mb}MB）`);
    }
  } catch (error) {
    // 回收失败不影响启动
    console.warn('[image-history] 启动时孤儿回收失败', error);
  }
}
