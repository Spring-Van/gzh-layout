/**
 * 磁盘图片占用统计（主进程 `image-storage.service` 与渲染层共用同一份形状）。
 *
 * 两套目录：
 * - `comic`   → `userData/comic-images/`，项目成品图 / 上传图 / 参考图
 * - `history` → `userData/image-studio/images/`，生图工作台历史记录
 */

/** 一套图片目录的占用情况。 */
export interface ImageStorageBucket {
  /** 磁盘上的图片文件数 / 字节数（含孤儿）。 */
  files: number;
  bytes: number;
  /** 其中没有任何引用的文件数 / 字节数。 */
  orphanFiles: number;
  orphanBytes: number;
  /** 因为太新（保护期内）而没有被判定为孤儿的文件数。 */
  skippedRecent: number;
  /**
   * 元数据是否可读。为 false 时这套目录**不会**执行清理
   * （引用集读不出来 = 零引用，照删就是把整套图删光）。
   */
  safeToClean: boolean;
}

export interface ImageStorageUsage {
  comic: ImageStorageBucket;
  history: ImageStorageBucket;
  totalFiles: number;
  totalBytes: number;
  totalOrphanFiles: number;
  totalOrphanBytes: number;
}

export interface ImageStorageCleanResult extends ImageStorageUsage {
  /** 本次真正删掉的文件数与字节数。 */
  removedFiles: number;
  removedBytes: number;
}
