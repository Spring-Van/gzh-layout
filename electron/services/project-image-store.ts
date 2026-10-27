/**
 * 长篇项目图片外置存储。
 *
 * 长篇项目数据里 99.9% 的体积是内联 base64 图片（实测 291.7MB / 503MB 主库），
 * 任何一次写库都要把整份数据序列化一遍，于是「删一张图」「改一句提示词」都要卡几秒。
 * 这里把图片从项目数据里搬出去，字段值只保留一条短引用：
 *
 *   data:image/png;base64,iVBORw0KGgo...   （3~11MB）
 *        ↓
 *   app-image://comic/<项目目录>/<分类>/<sha1>.png   （约 60 字节）
 *
 * 磁盘布局（userData/comic-images/）：
 *
 *   comic-images/
 *     咖啡店日常__8f3a2b/                 ← <项目名>__<项目 id 前 6 位>
 *       generated/  <sha1>.png            ← AI 生成图
 *       uploaded/   <sha1>.png            ← 用户上传的成品图
 *       reference/  <sha1>.png            ← 用户上传的参考图 / 共用属性图
 *
 * 命名为「内容寻址」：文件名就是图片内容的 sha1，同一张图重复落盘会直接命中已有文件。
 * 去重范围是**项目内**（跨项目各存一份）—— 换来的是「删项目 = 删目录」，孤儿回收不需要扫引用。
 */

import { app } from 'electron';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, renameSync, rmdirSync, rmSync, statSync, unlinkSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** 图片语义分类，对应磁盘上的三个子目录。 */
export type ProjectImageKind = 'generated' | 'uploaded' | 'reference';

const PROJECT_IMAGE_KINDS: readonly ProjectImageKind[] = ['generated', 'uploaded', 'reference'];

/** 允许落盘的扩展名（与协议侧的校验白名单保持一致）。 */
const ALLOWED_EXTENSION_RE = /^(?:png|jpe?g|webp|gif|avif)$/;
/** 内容寻址的文件名主体：40 位 sha1 十六进制。 */
const HASH_RE = /^[a-f0-9]{40}$/;
/**
 * 项目目录名里不允许出现的字符：Windows 保留字符、路径分隔符、URL 里会截断的 `#`、控制字符。
 *
 * 用字符串源构造两个正则：替换必须带 `g`（否则只换掉第一个匹配字符），
 * 而 `test()` 不能用带 `g` 的实例（`lastIndex` 会跨调用残留，导致结果随机）。
 */
const UNSAFE_DIR_CHARS_SOURCE = '[\\\\/:*?"<>|#\\u0000-\\u001f]';
const UNSAFE_DIR_CHARS_RE = new RegExp(UNSAFE_DIR_CHARS_SOURCE);
const UNSAFE_DIR_CHARS_GLOBAL_RE = new RegExp(UNSAFE_DIR_CHARS_SOURCE, 'g');
/** `app-image://comic/` 前缀，外置引用与已外置引用都靠它识别。 */
export const COMIC_IMAGE_URL_PREFIX = 'app-image://comic/';

/**
 * 孤儿回收的保护期：落盘不到 10 分钟的文件不删。
 *
 * 外置发生在写库**之前**（`saveProject` → externalize → save），正常只差几毫秒；
 * 但一旦某次写盘失败或进程被强杀，刚写完的图还没出现在库引用里 ——
 * 这时候按引用扫描就会把它当孤儿。保护期就是给这个窗口兜底。
 */
const DEFAULT_PRUNE_MIN_AGE_MS = 10 * 60 * 1000;

export interface ParsedComicImageUrl {
  /** 磁盘上的项目目录名（已解码）。 */
  dirName: string;
  kind: ProjectImageKind;
  filename: string;
  /** 文件名主体，即图片内容的 sha1。 */
  hash: string;
}

/** 磁盘上的一张外置图片（`listProjectImages` 的返回项）。 */
export interface ProjectImageFile {
  dirName: string;
  kind: ProjectImageKind;
  filename: string;
  /** 规范化后的 `app-image://comic/...` 引用，可直接与库里的引用值比对。 */
  url: string;
  /** 磁盘绝对路径。 */
  path: string;
  bytes: number;
  /** 落盘时间（毫秒），用于给「刚写完还没落库」的文件留保护期。 */
  mtimeMs: number;
}

/** 孤儿回收结果。 */
export interface PruneOrphanResult {
  /** 被删除的文件引用（规范化后的 url）。 */
  removed: string[];
  removedBytes: number;
  /** 因为「太新（保护期内）」而跳过的文件数 —— 可能是刚刚写完、还没落库的图。 */
  skippedRecent: number;
  /** 被清空的目录名（分类目录 / 项目目录）。 */
  removedDirs: string[];
}

export function isProjectImageKind(value: string): value is ProjectImageKind {
  return (PROJECT_IMAGE_KINDS as readonly string[]).includes(value);
}

/**
 * 由项目名与项目 id 拼出磁盘目录名：`<项目名>__<id 前6位>`。
 * 用 id 后缀兜底重名；不用纯 uuid 是因为翻目录时认不出是哪个项目。
 */
export function buildProjectDirName(name: string | undefined, id: string): string {
  const safeName = sanitizeProjectName(name);
  const suffix = (id ?? '').replace(/[^a-zA-Z0-9]/g, '').slice(0, 6) || 'noid';
  return `${safeName}__${suffix}`;
}

/** 项目名 → 可安全用作目录名的形式（保留中文，去掉路径与 URL 危险字符）。 */
function sanitizeProjectName(name: string | undefined): string {
  const cleaned = (name ?? '')
    .replace(UNSAFE_DIR_CHARS_GLOBAL_RE, ' ')
    .replace(/\.{2,}/g, '.')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 40)
    .trim();
  return cleaned || 'project';
}

/** 目录名是否可用于拼接路径（协议侧校验：库数据可能被手工编辑过）。 */
export function isSafeProjectDirName(value: string): boolean {
  if (!value || value.length > 120) return false;
  if (UNSAFE_DIR_CHARS_RE.test(value)) return false;
  if (value.includes('..')) return false;
  return value !== '.' && value !== '..';
}

/** 解析一条外置引用；格式不符返回 null。 */
export function parseComicImageUrl(url: string): ParsedComicImageUrl | null {
  if (!url.startsWith(COMIC_IMAGE_URL_PREFIX)) return null;
  const segments = url.slice(COMIC_IMAGE_URL_PREFIX.length).split('/');
  if (segments.length !== 3) return null;
  const [rawDirName, kind, filename] = segments;
  if (!isProjectImageKind(kind)) return null;
  const dot = filename.lastIndexOf('.');
  if (dot <= 0) return null;
  const hash = filename.slice(0, dot);
  const extension = filename.slice(dot + 1).toLowerCase();
  if (!HASH_RE.test(hash) || !ALLOWED_EXTENSION_RE.test(extension)) return null;
  let dirName: string;
  try {
    dirName = decodeURIComponent(rawDirName);
  } catch {
    return null;
  }
  if (!isSafeProjectDirName(dirName)) return null;
  return { dirName, kind, filename, hash };
}

/**
 * 把一条 `app-image://comic/...` 引用规范化成**可直接做集合比对**的形式。
 *
 * 库里的引用与磁盘上扫出来的引用必须用同一套编码：目录名走 `encodeURIComponent`，
 * 但历史数据可能出现过大小写不同（`%e5` / `%E5`）或未编码的写法 —— 直接字符串比较会认成两张图，
 * 于是「明明在引用」的文件被判成孤儿删掉。所以一律解析后重新拼。
 *
 * 不是本项目图片引用（dataURL / 远程 / 非法）返回 null。
 */
export function normalizeComicImageUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const parsed = parseComicImageUrl(value);
  if (!parsed) return null;
  return `${COMIC_IMAGE_URL_PREFIX}${encodeURIComponent(parsed.dirName)}/${parsed.kind}/${parsed.filename}`;
}

interface ParsedDataUrl {
  extension: string;
  /** base64 载荷（不含 header），用于算 hash 与落盘。 */
  payload: string;
}

/**
 * 拆一条内联图片 dataURL。
 * 用手工切分而不是正则捕获载荷：图片有 3~11MB，`(.+)` 这种捕获会在超长字符串上产生额外开销。
 */
export function parseImageDataUrl(value: string): ParsedDataUrl | null {
  if (!value.startsWith('data:image/')) return null;
  const comma = value.indexOf(',');
  if (comma < 0) return null;
  const header = value.slice(0, comma);
  const BASE64_SUFFIX = ';base64';
  if (!header.toLowerCase().endsWith(BASE64_SUFFIX)) return null;
  const mime = /^data:image\/([a-z0-9.+-]+)$/i.exec(header.slice(0, header.length - BASE64_SUFFIX.length));
  if (!mime) return null;
  const extension = mime[1].toLowerCase().replace(/^jpeg$/, 'jpg');
  if (!ALLOWED_EXTENSION_RE.test(extension)) return null;
  return { extension, payload: value.slice(comma + 1) };
}

/** 计算一条内联图片 dataURL 的内容 hash（非图片 dataURL 返回 null）。 */
export function hashImageDataUrl(value: string): string | null {
  const parsed = parseImageDataUrl(value);
  if (!parsed) return null;
  return createHash('sha1').update(parsed.payload, 'base64').digest('hex');
}

export class ProjectImageStore {
  private readonly createdDirs = new Set<string>();

  constructor(
    private readonly rootProvider: () => string = () => path.join(app.getPath('userData'), 'comic-images'),
  ) {}

  get root(): string {
    return this.rootProvider();
  }

  projectDirPath(dirName: string): string {
    return path.join(this.root, dirName);
  }

  kindDirPath(dirName: string, kind: ProjectImageKind): string {
    return path.join(this.root, dirName, kind);
  }

  /** 建出项目的三个分类子目录（有图落盘前调用一次，之后走缓存）。 */
  ensureProjectDir(dirName: string): void {
    if (this.createdDirs.has(dirName)) return;
    for (const kind of PROJECT_IMAGE_KINDS) {
      mkdirSync(this.kindDirPath(dirName, kind), { recursive: true });
    }
    this.createdDirs.add(dirName);
  }

  /**
   * 把内联 dataURL 落盘，返回 `app-image://comic/<目录>/<分类>/<sha1>.<ext>`。
   * 内容寻址：目标文件已存在时直接返回引用，不重复写盘。
   * 非图片 dataURL 返回 null，由调用方保持原值。
   */
  async persistProjectImage(
    dataUrl: string,
    dirName: string,
    kind: ProjectImageKind,
  ): Promise<string | null> {
    const parsed = parseImageDataUrl(dataUrl);
    if (!parsed) return null;
    const hash = createHash('sha1').update(parsed.payload, 'base64').digest('hex');
    const filename = `${hash}.${parsed.extension}`;
    const url = `${COMIC_IMAGE_URL_PREFIX}${encodeURIComponent(dirName)}/${kind}/${filename}`;

    this.ensureProjectDir(dirName);
    const target = path.join(this.kindDirPath(dirName, kind), filename);
    if (existsSync(target)) return url;

    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, Buffer.from(parsed.payload, 'base64'));
    return url;
  }

  /**
   * 解析 `app-image://comic/` 之后的相对路径（`<目录>/<分类>/<文件名>`）。
   * 三段都要过白名单，且最终路径必须落在根目录内 —— 库数据可能被手工编辑后再导入，
   * 这里必须当作不可信输入。
   */
  resolveImagePath(relativePath: string): string | null {
    const segments = relativePath.split(/[\\/]/);
    if (segments.length !== 3) return null;
    const [dirName, kind, filename] = segments;
    if (!isSafeProjectDirName(dirName)) return null;
    if (!isProjectImageKind(kind)) return null;
    const dot = filename.lastIndexOf('.');
    if (dot <= 0) return null;
    if (!HASH_RE.test(filename.slice(0, dot))) return null;
    if (!ALLOWED_EXTENSION_RE.test(filename.slice(dot + 1).toLowerCase())) return null;

    const root = this.root;
    const resolved = path.normalize(path.join(root, dirName, kind, filename));
    return resolved.startsWith(`${root}${path.sep}`) ? resolved : null;
  }

  /**
   * 项目改名时跟随迁移目录。目标已存在或源不存在时返回 false，
   * 调用方据此决定是否替换引用前缀（宁可用旧目录名，也不能改出断链）。
   */
  renameProjectDir(from: string, to: string): boolean {
    if (from === to) return true;
    if (!isSafeProjectDirName(from) || !isSafeProjectDirName(to)) return false;
    const source = this.projectDirPath(from);
    const target = this.projectDirPath(to);
    if (!existsSync(source) || existsSync(target)) return false;
    try {
      renameSync(source, target);
      this.createdDirs.delete(from);
      return true;
    } catch (error) {
      console.warn('[project-images] 目录改名失败，保持旧目录名', error);
      return false;
    }
  }

  /**
   * 删除项目时整目录回收。
   * 按 id 后缀匹配而不是用算出来的目录名：项目改名若曾失败，磁盘上留的仍是旧名。
   */
  removeProjectDirByProjectId(projectId: string): boolean {
    // 与 buildProjectDirName 用同一套后缀规则（不能借道 buildProjectDirName：
    // 它会用项目名占位，长度不定，取尾串会算错）
    const suffix = (projectId ?? '').replace(/[^a-zA-Z0-9]/g, '').slice(0, 6);
    const root = this.root;
    if (!suffix || !existsSync(root)) return false;
    let removed = false;
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || !entry.name.endsWith(`__${suffix}`)) continue;
      try {
        rmSync(path.join(root, entry.name), { recursive: true, force: true });
        this.createdDirs.delete(entry.name);
        removed = true;
      } catch (error) {
        console.warn('[project-images] 项目图片目录清理失败（残留文件不影响数据）', error);
      }
    }
    return removed;
  }

  /**
   * 精确删除若干项目目录（按目录名，不做后缀匹配）。
   *
   * ⚠️ 与 `removeProjectDirByProjectId` 的区别在这：后缀只有 6 位，
   * 两个项目 id 撞上前 6 位（不同项目名）时，按后缀删会把**别人项目的目录一起 rm -rf**。
   * 删除项目应该走这里 —— 目录名从「库内引用」里拿，一定是这个项目自己的。
   */
  removeProjectDirs(dirNames: Iterable<string>): string[] {
    const removed: string[] = [];
    for (const dirName of new Set(dirNames)) {
      if (!isSafeProjectDirName(dirName)) continue;
      const target = this.projectDirPath(dirName);
      if (!existsSync(target)) continue;
      try {
        rmSync(target, { recursive: true, force: true });
        this.createdDirs.delete(dirName);
        removed.push(dirName);
      } catch (error) {
        console.warn('[project-images] 项目图片目录清理失败（残留文件不影响数据）', error);
      }
    }
    return removed;
  }

  /**
   * 列出磁盘上所有外置图片（含大小与落盘时间）。
   * 只认「内容寻址」的文件名（40 位 sha1 + 白名单扩展名），别的杂项一律忽略 ——
   * 后续 GC 是**按这份清单删文件**的，多认一个杂项就可能误删用户放进来的东西。
   */
  listProjectImages(): ProjectImageFile[] {
    const root = this.root;
    if (!existsSync(root)) return [];
    const files: ProjectImageFile[] = [];
    for (const dirEntry of readdirSync(root, { withFileTypes: true })) {
      if (!dirEntry.isDirectory() || !isSafeProjectDirName(dirEntry.name)) continue;
      const projectDir = path.join(root, dirEntry.name);
      let kindEntries;
      try {
        kindEntries = readdirSync(projectDir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const kindEntry of kindEntries) {
        if (!kindEntry.isDirectory() || !isProjectImageKind(kindEntry.name)) continue;
        const kindDir = path.join(projectDir, kindEntry.name);
        let fileEntries;
        try {
          fileEntries = readdirSync(kindDir, { withFileTypes: true });
        } catch {
          continue;
        }
        for (const fileEntry of fileEntries) {
          if (!fileEntry.isFile()) continue;
          const filename = fileEntry.name;
          const dot = filename.lastIndexOf('.');
          if (dot <= 0) continue;
          if (!HASH_RE.test(filename.slice(0, dot))) continue;
          if (!ALLOWED_EXTENSION_RE.test(filename.slice(dot + 1).toLowerCase())) continue;
          const fullPath = path.join(kindDir, filename);
          let stat;
          try {
            stat = statSync(fullPath);
          } catch {
            continue;
          }
          files.push({
            dirName: dirEntry.name,
            kind: kindEntry.name,
            filename,
            url: `${COMIC_IMAGE_URL_PREFIX}${encodeURIComponent(dirEntry.name)}/${kindEntry.name}/${filename}`,
            path: fullPath,
            bytes: stat.size,
            mtimeMs: stat.mtimeMs,
          });
        }
      }
    }
    return files;
  }

  /**
   * 按引用回收孤儿图片：磁盘上有、库里没有任何一处引用的文件删掉，顺手清空目录。
   *
   * 为什么必须按引用而不是「删图时顺手删文件」：
   * 文件名是内容 sha1、**项目内去重**，同一张图可能同时被「生成图」和「参考图」字段引用；
   * 删掉一处就删文件，另一处立刻断图。只有拿到全库引用全集才能判断。
   *
   * @param referencedUrls 全库引用（任意形态，内部会规范化；非本项目引用自动忽略）
   * @param options.minAgeMs 保护期：落盘不到这个时间的文件不删 —— 外置发生在写库之前，
   *   万一某次写盘失败，刚写完的图还没出现在库引用里，直接删就是数据丢失
   * @param options.dryRun 只统计不真删（排查用）
   */
  pruneOrphanImages(
    referencedUrls: Iterable<unknown>,
    options: { minAgeMs?: number; dryRun?: boolean } = {},
  ): PruneOrphanResult {
    const referenced = new Set<string>();
    for (const url of referencedUrls) {
      const normalized = normalizeComicImageUrl(url);
      if (normalized) referenced.add(normalized);
    }

    const minAgeMs = options.minAgeMs ?? DEFAULT_PRUNE_MIN_AGE_MS;
    const now = Date.now();
    const result: PruneOrphanResult = { removed: [], removedBytes: 0, skippedRecent: 0, removedDirs: [] };

    for (const file of this.listProjectImages()) {
      if (referenced.has(file.url)) continue;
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
          console.warn('[project-images] 孤儿文件删除失败（跳过，下次再试）', file.path, error);
          continue;
        }
      }
      result.removed.push(file.url);
      result.removedBytes += file.bytes;
    }

    if (!options.dryRun) result.removedDirs = this.removeEmptyDirs();
    return result;
  }

  /** 清掉空的分类目录 / 项目目录（只删空目录，非空一律不动）。 */
  private removeEmptyDirs(): string[] {
    const removed: string[] = [];
    const root = this.root;
    if (!existsSync(root)) return removed;
    for (const dirEntry of readdirSync(root, { withFileTypes: true })) {
      if (!dirEntry.isDirectory() || !isSafeProjectDirName(dirEntry.name)) continue;
      const projectDir = path.join(root, dirEntry.name);
      for (const kind of PROJECT_IMAGE_KINDS) {
        const kindDir = path.join(projectDir, kind);
        if (!existsSync(kindDir)) continue;
        try {
          if (readdirSync(kindDir).length) continue;
          // 必须是 rmdirSync：`rmSync(path)` 不带 recursive 时对目录直接报 EISDIR（Windows 上更隐晦）
          rmdirSync(kindDir);
          removed.push(`${dirEntry.name}/${kind}`);
        } catch {
          // 目录非空或被占用：留着，下次再试
        }
      }
      try {
        if (!readdirSync(projectDir).length) {
          rmdirSync(projectDir);
          this.createdDirs.delete(dirEntry.name);
          removed.push(dirEntry.name);
        }
      } catch {
        // 同上
      }
    }
    return removed;
  }
}

export const projectImageStore = new ProjectImageStore();

/** 一条字符串是否是本模块产出的外置图片引用（`app-image://comic/...`）。 */
export function isComicImageUrl(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith(COMIC_IMAGE_URL_PREFIX);
}

/**
 * 把外置引用解析成**磁盘绝对路径**；不是外置引用（dataURL / 本地路径 / http）返回 null。
 *
 * 给主进程里那些「必须拿到真实文件」的消费方用 —— 目前是微信上传（`fs.readFile`）。
 * 安全校验全部复用 `resolveImagePath`（三段白名单 + 根目录兜底），不在这里另开一套。
 */
export function resolveComicImageToFsPath(value: unknown): string | null {
  if (!isComicImageUrl(value)) return null;
  const parsed = parseComicImageUrl(value);
  if (!parsed) return null;
  return projectImageStore.resolveImagePath(`${parsed.dirName}/${parsed.kind}/${parsed.filename}`);
}
