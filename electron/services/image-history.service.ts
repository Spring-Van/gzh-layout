import { app } from 'electron';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import path from 'node:path';

interface HistoryImage {
  id: string;
  url: string;
  referenceImages?: string[];
  [key: string]: unknown;
}

/** `app-image://history/` 前缀：history.json 里的引用与磁盘文件靠它对应。 */
export const HISTORY_IMAGE_URL_PREFIX = 'app-image://history/';

/** 允许出现在历史目录里的扩展名（与协议侧白名单一致）。 */
const ALLOWED_EXTENSION_RE = /^(?:png|jpe?g|webp|gif|avif)$/;

/**
 * 孤儿保护期：与项目图片同一套理由 —— 图片先落盘、history.json 后写，
 * 中途失败时刚写完的图还不在引用里，这时候直接扫就会误删。
 */
const DEFAULT_PRUNE_MIN_AGE_MS = 10 * 60 * 1000;

/** 磁盘上的一张历史图片。 */
export interface HistoryImageFile {
  filename: string;
  /** 磁盘路径。 */
  path: string;
  bytes: number;
  /** 落盘时间（毫秒），用于给「刚写完还没落库」的文件留保护期。 */
  mtimeMs: number;
}

/** 历史目录的孤儿回收结果（字段与项目图片那套对齐，便于上层统一展示）。 */
export interface PruneHistoryResult {
  removedFilenames: string[];
  removedBytes: number;
  /** 因为「太新（保护期内）」而跳过的文件数。 */
  skippedRecent: number;
  /**
   * history.json 是否可解析。
   * 为 false 时**一个文件都不删**：引用集读不出来就等于「空引用」，
   * 照常回收会把整套历史图删光。
   */
  metadataReadable: boolean;
}

/** 一条历史图片引用 → 磁盘文件名；不是本目录引用返回 null。 */
export function historyFilenameFromUrl(value: string): string | null {
  if (!value.startsWith(HISTORY_IMAGE_URL_PREFIX)) return null;
  const raw = value.slice(HISTORY_IMAGE_URL_PREFIX.length);
  // 历史目录是平铺的，引用里只允许出现一段
  if (!raw || raw.includes('/') || raw.includes('\\')) return null;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/**
 * 扫出一份历史数据里**所有**历史图片引用（按值形态，不看字段名）。
 *
 * 与项目图片的孤儿回收同理：这里漏一个引用，就是把还在用的图删掉。
 * `save()` 会往历史里塞新字段，按值扫不会因为字段改名而失效。
 */
function collectHistoryFilenames(node: unknown, into: Set<string>, seen: Set<unknown> = new Set()): Set<string> {
  const visit = (value: unknown): void => {
    if (typeof value === 'string') {
      const filename = historyFilenameFromUrl(value);
      if (filename) into.add(filename);
      return;
    }
    if (!value || typeof value !== 'object') return;
    if (seen.has(value)) return;
    seen.add(value);
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    for (const child of Object.values(value as Record<string, unknown>)) visit(child);
  };
  visit(node);
  return into;
}

export class ImageHistoryService {
  constructor(
    private readonly rootProvider = () => path.join(app.getPath('userData'), 'image-studio'),
  ) {}

  private get root() { return this.rootProvider(); }
  private get imagesDir() { return path.join(this.root, 'images'); }
  private get metadataPath() { return path.join(this.root, 'history.json'); }

  async load(): Promise<HistoryImage[]> {
    try {
      return JSON.parse(await readFile(this.metadataPath, 'utf8')) as HistoryImage[];
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
  }

  async save(history: HistoryImage[]): Promise<HistoryImage[]> {
    await mkdir(this.imagesDir, { recursive: true });
    const normalized = await Promise.all(history.map(async image => ({
      ...image,
      url: await this.persistDataUrl(image.url, `${image.id}-main`),
      referenceImages: image.referenceImages
        ? await Promise.all(image.referenceImages.map((url, index) => this.persistDataUrl(url, `${image.id}-ref-${index}`)))
        : undefined,
    })));
    const temporaryPath = `${this.metadataPath}.tmp`;
    await writeFile(temporaryPath, JSON.stringify(normalized, null, 2), 'utf8');
    await rm(this.metadataPath, { force: true });
    await rename(temporaryPath, this.metadataPath);
    // 删掉的历史条目会把图片留在磁盘上（save 只重写仍在列表里的），顺手回收一次。
    // 刚写的文件在保护期内，不会被这一步误删。
    this.pruneOrphanImages();
    return normalized;
  }

  resolveImagePath(filename: string): string | null {
    if (!filename || filename !== path.basename(filename)) return null;
    const safeName = path.basename(filename);
    const resolved = path.join(this.imagesDir, safeName);
    return resolved.startsWith(`${this.imagesDir}${path.sep}`) ? resolved : null;
  }

  /**
   * 列出磁盘上的历史图片（含大小与落盘时间）。
   * 只认图片扩展名的普通文件，别的杂项一律忽略 —— 回收是**按这份清单删文件**的。
   */
  listHistoryImages(): HistoryImageFile[] {
    const dir = this.imagesDir;
    if (!existsSync(dir)) return [];
    const files: HistoryImageFile[] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const filename = entry.name;
      const dot = filename.lastIndexOf('.');
      if (dot <= 0) continue;
      if (!ALLOWED_EXTENSION_RE.test(filename.slice(dot + 1).toLowerCase())) continue;
      const fullPath = path.join(dir, filename);
      let stat;
      try {
        stat = statSync(fullPath);
      } catch {
        continue;
      }
      files.push({ filename, path: fullPath, bytes: stat.size, mtimeMs: stat.mtimeMs });
    }
    return files;
  }

  /**
   * 按引用回收孤儿历史图片：磁盘上有、history.json 里没有任何一处引用。
   *
   * 同步实现：启动流程与 IPC 都直接调用，不需要 await。
   *
   * @param options.minAgeMs 保护期：落盘不到这个时间的文件不删
   * @param options.dryRun 只统计不真删（设置页显示占用 / 排查用）
   */
  pruneOrphanImages(options: { minAgeMs?: number; dryRun?: boolean } = {}): PruneHistoryResult {
    const result: PruneHistoryResult = {
      removedFilenames: [],
      removedBytes: 0,
      skippedRecent: 0,
      metadataReadable: true,
    };

    const referenced = new Set<string>();
    let raw: string | null = null;
    try {
      raw = readFileSync(this.metadataPath, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        // 读不出来（权限 / 占用）就当不可信，不删任何东西
        console.warn('[image-history] 历史元数据读取失败，跳过孤儿回收', error);
        result.metadataReadable = false;
        return result;
      }
      // 文件不存在 = 历史为空，磁盘上的图确实无人引用
    }
    if (raw !== null) {
      try {
        collectHistoryFilenames(JSON.parse(raw), referenced);
      } catch (error) {
        // JSON 损坏时不能把「解析失败」当成「零引用」—— 那是把整套历史图删光
        console.warn('[image-history] 历史元数据损坏，跳过孤儿回收', error);
        result.metadataReadable = false;
        return result;
      }
    }

    const minAgeMs = options.minAgeMs ?? DEFAULT_PRUNE_MIN_AGE_MS;
    const now = Date.now();
    for (const file of this.listHistoryImages()) {
      if (referenced.has(file.filename)) continue;
      // `minAgeMs: 0` 表示「不限保护期」。不能只写 `now - mtimeMs < minAgeMs`：
      // mtimeMs 是浮点毫秒，可能比取整后的 now 略大，差值为负就会被判成「太新」而莫名跳过。
      if (minAgeMs > 0 && now - file.mtimeMs < minAgeMs) {
        result.skippedRecent += 1;
        continue;
      }
      if (!options.dryRun) {
        try {
          unlinkSync(file.path);
        } catch (error) {
          console.warn('[image-history] 孤儿文件删除失败（跳过，下次再试）', file.path, error);
          continue;
        }
      }
      result.removedFilenames.push(file.filename);
      result.removedBytes += file.bytes;
    }
    return result;
  }

  private async persistDataUrl(value: string, stem: string): Promise<string> {
    const match = value.match(/^data:image\/(png|jpe?g|webp);base64,(.+)$/i);
    if (!match) return value;
    const extension = match[1].toLowerCase().replace('jpeg', 'jpg');
    const filename = `${stem}.${extension}`;
    await writeFile(path.join(this.imagesDir, filename), Buffer.from(match[2], 'base64'));
    return `${HISTORY_IMAGE_URL_PREFIX}${encodeURIComponent(filename)}`;
  }
}

export const imageHistoryService = new ImageHistoryService();
