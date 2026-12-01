/**
 * Comic 模块数据库服务
 * 采用 JSON 文件存储（与现有 DatabaseService 同构），替代原 Dexie/IndexedDB
 *
 * 存储按「体积 / 写入频率」拆成两个文件：
 * - userData/comic-gen.json      项目数据（projects / projectAssets / materials / generationTasks）。
 *                                含 base64 图片，可达数百 MB，写一次要序列化整库。
 * - userData/comic-settings.json 设置数据（modelConfigs / promptTemplates / appSettings）。
 *                                只有几 KB，却在系统设置里被高频保存。
 *
 * 拆分动机：单文件时代，保存一个几 KB 的提示词模板要把整个库重写一遍。
 * 实测 494MB 库单次保存 ≈ 序列化 2.3s + 写盘并 fsync 0.5s + 回读校验 1.5s，
 * 全程同步阻塞主进程，界面直接冻结；回读校验还额外推高约 1.5GB 内存峰值。
 * 拆分后设置类保存只序列化几 KB。
 */

import fs from 'fs';
import path from 'path';
import { app, safeStorage } from 'electron';
import { JsonFileStore } from './json-file-store';
import { SecretStorage } from './secret-storage';
import {
  COMIC_IMAGE_URL_PREFIX,
  buildProjectDirName,
  hashImageDataUrl,
  parseComicImageUrl,
  projectImageStore,
  ProjectImageStore,
  type PruneOrphanResult,
  type ProjectImageKind,
} from './project-image-store';
import type {
  ComicProject,
  LongExportSettings,
  LongExportPreset,
  ModelConfig,
  PromptTemplate,
  ProjectAsset,
  MaterialItem,
  GenerationTask,
} from '../../src/modules/comic/types';

/** 应用设置（导出路径等，可扩展） */
export interface AppSettings {
  /** 导出路径，未配置时使用系统下载目录 */
  exportDir?: string;
  picgoApiKey?: string;
}

/** 项目数据分区：体积大、写入频率低 */
interface ComicProjectData {
  schemaVersion: number;
  projects: ComicProject[];
  projectAssets: ProjectAsset[];
  materials: MaterialItem[];
  generationTasks: GenerationTask[];
}

/** 设置分区：体积小、系统设置页高频写入，且独占全部密钥字段 */
interface ComicSettingsData {
  schemaVersion: number;
  modelConfigs: ModelConfig[];
  promptTemplates: PromptTemplate[];
  appSettings: AppSettings;
}

/** 旧版单文件布局里混在项目库中的设置分区（仅作一次性迁移来源） */
interface LegacySettingsPartition {
  fromVersion: number;
  settings: ComicSettingsData;
}

export class ComicDatabaseService {
  private store: JsonFileStore<ComicProjectData>;
  private settingsStore: JsonFileStore<ComicSettingsData>;
  private readonly secretStorage = new SecretStorage(safeStorage);
  private data: ComicProjectData;
  private settings: ComicSettingsData;
  /** comic-settings.json 的落盘版本；低于 2 表示密钥尚未保护 */
  private settingsVersion = 2;
  /** 设置分区是否需要首次写入独立文件（读写分离迁移） */
  private needsInitialSettingsWrite = false;
  /** 读取主库时暂存的旧布局设置分区，取出即清空 */
  private pendingLegacySettings: LegacySettingsPartition | null = null;
  private initialized = false;

  constructor(private readonly imageStore: ProjectImageStore = projectImageStore) {
    const userDataPath = app.getPath('userData');

    this.store = new JsonFileStore<ComicProjectData>({
      filePath: path.join(userDataPath, 'comic-gen.json'),
      currentVersion: 2,
      createDefault: createDefaultProjectData,
      migrate: (raw, fromVersion) => {
        this.pendingLegacySettings = readLegacySettingsPartition(raw, fromVersion);
        return normalizeProjectData(raw);
      },
      logger: console,
    });
    this.settingsStore = new JsonFileStore<ComicSettingsData>({
      filePath: path.join(userDataPath, 'comic-settings.json'),
      currentVersion: 2,
      createDefault: createDefaultSettingsData,
      migrate: (raw, fromVersion) => {
        this.settingsVersion = fromVersion;
        return normalizeSettingsData(raw);
      },
      logger: console,
    });

    const hasSettingsFile = fs.existsSync(this.settingsStore.filePath);
    this.data = this.store.load();
    const legacy = this.takeLegacySettings();
    if (hasSettingsFile) {
      this.settings = this.settingsStore.load();
    } else {
      // 首次运行新布局：设置从旧主库里迁出（旧库没有就是全新安装）
      this.settings = legacy?.settings ?? createDefaultSettingsData();
      this.settingsVersion = legacy?.fromVersion ?? 2;
      this.needsInitialSettingsWrite = true;
    }
  }

  /** 取出并清空读取主库时暂存的旧设置分区（独立方法是为了拿到确定的联合类型） */
  private takeLegacySettings(): LegacySettingsPartition | null {
    const legacy = this.pendingLegacySettings;
    this.pendingLegacySettings = null;
    return legacy;
  }

  /** 设置分区落盘（项目数据不受影响） */
  private saveSettingsToFile(options?: { backupMode: 'previous' | 'current' | 'none' }): void {
    this.settingsStore.save(this.protectCredentials(this.settings), options);
    this.needsInitialSettingsWrite = false;
    this.settingsVersion = 2;
  }

  /** 项目数据落盘（设置分区不受影响，也不再携带设置字段） */
  private saveProjectDataToFile(): void {
    this.store.save(this.data);
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    const persisted = this.settings;
    const needsMigration = this.needsInitialSettingsWrite
      || this.settingsVersion < 2
      || persisted.modelConfigs.some((config) => this.secretStorage.hasUnprotectedFields(config, ['apiKey']))
      || this.secretStorage.hasUnprotectedFields(persisted.appSettings, ['picgoApiKey']);
    let decryptFailures = 0;
    this.settings = this.revealCredentials(persisted, () => { decryptFailures += 1; });
    if (decryptFailures) {
      // 密文一旦被清空写回就找不回来了：先把带原始密文的设置文件另存一份，再继续
      this.backupSettingsBeforeCredentialReset(decryptFailures);
    }
    if (needsMigration) {
      // 迁移后立刻把备份也刷成已保护版本，避免旧备份里留明文密钥
      this.saveSettingsToFile({ backupMode: 'current' });
    }
    this.initialized = true;
    // 数据已在构造函数中加载
    await this.migrateInlineImages();
    // 收拾上一次运行留下的孤儿图片：删图 / 删状态 / 删资产 / 重新提取覆盖，
    // 都只删库里的引用，磁盘文件得靠这一步回收（否则只增不减）。
    this.pruneOrphanImages();
  }

  /**
   * 一次性迁移：把历史遗留的内联图片搬出库外，库文件从此只留引用。
   *
   * 幂等 —— 库里已无 `data:image/` 时立刻返回（只遍历对象结构，不序列化大字符串），
   * 所以每次启动调用它都没有代价。迁移前把原库另存一份作为回滚锚点。
   */
  private async migrateInlineImages(): Promise<void> {
    if (!hasInlineImagesInData(this.data)) return;

    const startedAt = Date.now();
    this.backupBeforeImageMigration();
    await this.externalizeAllImages();
    this.saveProjectDataToFile();
    console.log(`[project-images] 内联图片迁移完成，耗时 ${Date.now() - startedAt}ms`);
  }

  /**
   * 把整库内联图片外置（幂等）。
   *
   * 全部已是引用时只剩一遍对象结构遍历（不序列化大字符串），代价可以忽略 ——
   * 所以每个会改动项目库的写入口都可以安全地先过一遍它。
   * 素材 / 资产按各自的 `projectId` 归入对应项目目录；找不到项目时用 id 兜底目录名。
   */
  private async externalizeAllImages(): Promise<void> {
    const dirByProjectId = new Map<string, string>();
    const dirNameOf = (projectId: string): string => {
      const cached = dirByProjectId.get(projectId);
      if (cached) return cached;
      const project = this.data.projects.find((p) => p.id === projectId);
      const dirName = buildProjectDirName(project?.name, projectId);
      dirByProjectId.set(projectId, dirName);
      return dirName;
    };

    for (const project of this.data.projects) {
      await externalizeProjectImages(project, this.imageStore);
    }
    for (const asset of this.data.projectAssets) {
      await externalizeAssetImages(asset, dirNameOf(asset.projectId), this.imageStore);
    }
    for (const material of this.data.materials) {
      await externalizeMaterialImage(material, dirNameOf(material.projectId), this.imageStore);
    }
    // 任务记录里也有图（历史任务的 refImages / resultImageUrl），不处理会让库随任务条数膨胀
    for (const task of this.data.generationTasks) {
      const refs: ProjectImageRef[] = [];
      collectProjectImageRefs(task, refs);
      await externalizeRefs(refs, dirNameOf(task.projectId), this.imageStore);
    }
  }

  /** 写盘前统一外置，再落库。**项目库的每个写入口都要走这里**。 */
  private async persistProjectData(): Promise<void> {
    await this.externalizeAllImages();
    this.saveProjectDataToFile();
  }

  /**
   * 迁移前落一份原库备份。
   * 已存在则不覆盖 —— 多轮迁移时保留最早那份纯内联的原始数据，回滚锚点更可靠。
   */
  private backupBeforeImageMigration(): void {
    const sourcePath = this.store.filePath;
    if (!fs.existsSync(sourcePath)) return;
    const backupPath = `${sourcePath}.premigration.json`;
    if (fs.existsSync(backupPath)) return;
    try {
      fs.copyFileSync(sourcePath, backupPath);
      console.log(`[project-images] 迁移前备份：${backupPath}`);
    } catch (error) {
      // 备份失败就不迁移：没有回滚锚点比不优化危险得多
      throw new Error(`图片外置迁移前备份失败，已中止迁移：${String(error)}`);
    }
  }

  // ========== AppSettings ==========

  getAppSettings(): AppSettings {
    return { ...this.settings.appSettings };
  }

  saveAppSettings(settings: AppSettings): void {
    this.settings.appSettings = { ...this.settings.appSettings, ...settings };
    this.saveSettingsToFile();
  }

  // ========== Projects ==========

  getAllProjects(): ComicProject[] {
    return [...this.data.projects].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  getProject(id: string): ComicProject | null {
    return this.data.projects.find((p) => p.id === id) || null;
  }

  /**
   * 保存项目。写盘前把内联图片外置到 `comic-images/`，并**返回外置后的 project**。
   *
   * 返回值这一步不可省：只在主进程写盘时替换是不够的 —— 渲染层内存里仍是全量 base64，
   * 下一次操作照样要搬运几百 MB。渲染层拿到返回值整体替换后，内存也跟着瘦身。
   *
   * 🔴 内存改动必须在写盘**成功之后**才生效。以前是先 push 再写盘，写盘一失败
   * （磁盘满 / 被安全软件拦截 / 文件被占用）项目却已经留在内存里：界面提示「创建失败」，
   * 列表里却凭空多出一个项目；再去删它又要写盘 → 又失败 → 这个幽灵项目永远删不掉，
   * 直到重启应用才消失。
   */
  async saveProject(project: ComicProject): Promise<ComicProject> {
    await externalizeProjectImages(project, this.imageStore);
    const index = this.data.projects.findIndex((p) => p.id === project.id);
    const previous = index === -1 ? undefined : this.data.projects[index];
    if (index !== -1) {
      this.data.projects[index] = project;
    } else {
      this.data.projects.push(project);
    }
    try {
      await this.persistProjectData();
    } catch (error) {
      // 回滚到写盘前的内存状态，让「失败」真的等于「什么都没发生」
      if (previous) {
        this.data.projects[index] = previous;
      } else {
        this.data.projects.pop();
      }
      throw error;
    }
    return project;
  }

  // ⚠️ 删项目只有 `deleteProjectCascade` 一个入口。
  // 早先还留着一个「只删 projects 数组、不动资产/素材/任务/图片目录」的 deleteProject，
  // 渲染层从未调用它（preload 的 `comic:db:deleteProject` 走的是 cascade），
  // 但它一旦被误用就会留下一整份孤儿资产 + 一个永远没人回收的图片目录 —— 已删除。

  // ========== 长篇导出设置 ==========

  /**
   * 读「导出发布」的批量处理设置（没有则返回 null，由渲染层补默认值）。
   *
   * 单独一对读写方法，是为了避开「整份 project 搬来搬去」的老问题：
   * 导出页是独立路由，长篇主页面还活在 keep-alive 里，两边各持一份 project 快照，
   * 谁后写盘谁就把对方的改动覆盖掉。这里直接在库里合并，只动 `exportSettings` 一个字段。
   */
  /**
   * 读「导出发布」设置。
   *
   * 导出是按章节的：设置也按章节存（`exportSettingsByChapter`），
   * 传 `chapterId` 就读那一章的；项目级 `exportSettings` 只当「新章节的默认值」。
   */
  getProjectExportSettings(projectId: string, chapterId?: string): LongExportSettings | null {
    const project = this.data.projects.find((p) => p.id === projectId);
    if (!project) return null;
    if (chapterId) {
      const perChapter = project.exportSettingsByChapter?.[chapterId];
      if (perChapter) return perChapter;
    }
    return project.exportSettings ?? null;
  }

  /**
   * 写「导出发布」设置。
   *
   * 🔴 **不动 `updatedAt`**：改水印/页码不是内容改动，把项目顶到列表最前面会让用户莫名其妙
   * （内容是否变过只认 `createdAt`，见项目约定）。
   */
  async saveProjectExportSettings(
    projectId: string,
    settings: LongExportSettings,
    chapterId?: string,
  ): Promise<{ success: boolean; coverImage?: string }> {
    const project = this.data.projects.find((p) => p.id === projectId);
    if (!project) return { success: false };
    // 封面是整张 PNG：落库前外置成 app-image://，别让 base64 撑大项目库
    const coverImage = await this.externalizeExportCover(project, settings);
    project.exportSettings = settings;
    if (chapterId) {
      project.exportSettingsByChapter = { ...(project.exportSettingsByChapter ?? {}), [chapterId]: settings };
    }
    this.saveProjectDataToFile();
    return { success: true, coverImage };
  }

  /** 把导出设置里内联的封面图/素材池搬去 `comic-images/`，返回外置后的封面引用。 */
  private async externalizeExportCover(
    project: ComicProject,
    settings: LongExportSettings,
  ): Promise<string | undefined> {
    const cover = settings?.cover;
    if (!cover) return undefined;
    const dirName = buildProjectDirName(project.name, project.id);
    const externalizeList = async (list?: string[]): Promise<string[] | undefined> => {
      if (!list?.length) return list;
      return Promise.all(list.map(async (value) => {
        if (!value.startsWith('data:image/')) return value;
        return (await projectImageStore.persistProjectImage(value, dirName, 'generated')) || value;
      }));
    };
    // 上传素材与 AI 候选和分镜图一样落盘，别把 base64 留在设置 JSON 里
    const uploadedImages = await externalizeList(cover.uploadedImages);
    const aiImages = await externalizeList(cover.aiImages);
    const value = cover.coverImage;
    let coverImage = value;
    if (value?.startsWith('data:image/')) {
      coverImage = (await projectImageStore.persistProjectImage(value, dirName, 'generated')) || value;
    }
    settings.cover = { ...cover, coverImage, uploadedImages, aiImages };
    return coverImage !== value ? coverImage : undefined;
  }

  /**
   * 读「导出方案」列表（项目级，跨章节共享）。
   *
   * 排序交给前端：这里只按存储顺序返回，写入时已经是「新的在前」。
   */
  getProjectExportPresets(projectId: string): LongExportPreset[] {
    const project = this.data.projects.find((p) => p.id === projectId);
    return project?.exportPresets ?? [];
  }

  /** 整体替换方案列表（增删都由前端算好后一次写入，避免为了删一条写两趟盘点） */
  saveProjectExportPresets(projectId: string, presets: LongExportPreset[]): boolean {
    const project = this.data.projects.find((p) => p.id === projectId);
    if (!project) return false;
    // 上限只是防御：方案就是一坨 JSON，攒到几百个会让项目文件明显变大
    project.exportPresets = Array.isArray(presets) ? presets.slice(0, 40) : [];
    this.saveProjectDataToFile();
    return true;
  }

  // ========== ModelConfigs ==========

  getAllModelConfigs(): ModelConfig[] {
    return [...this.settings.modelConfigs].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  }

  saveModelConfig(config: ModelConfig): void {
    const index = this.settings.modelConfigs.findIndex((m) => m.id === config.id);
    if (index !== -1) {
      this.settings.modelConfigs[index] = config;
    } else {
      this.settings.modelConfigs.push(config);
    }
    this.saveSettingsToFile();
  }

  deleteModelConfig(id: string): void {
    this.settings.modelConfigs = this.settings.modelConfigs.filter((m) => m.id !== id);
    this.saveSettingsToFile();
  }

  // ========== PromptTemplates ==========
  /**
   * 已退役的模板类型：分镜不再由模型生成（剧本一行 = 一页，`storyboardSync` 纯数据派生），
   * `TemplateType` 联合里已删掉 `'storyboard'`。存量库里可能还留着这类模板，读出时直接丢弃 ——
   * 没有任何程序消费它，留在设置页只会显示成一个类型下拉选不到的孤儿。
   * 不做物理删除：用户若想找回原文，`.bak` 里还在。
   */
  private static readonly RETIRED_TEMPLATE_TYPES: ReadonlySet<string> = new Set(['storyboard']);

  getAllPromptTemplates(): PromptTemplate[] {
    return this.settings.promptTemplates
      .filter((template) => !ComicDatabaseService.RETIRED_TEMPLATE_TYPES.has(template.type))
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  }

  savePromptTemplate(template: PromptTemplate): void {
    const index = this.settings.promptTemplates.findIndex((t) => t.id === template.id);
    if (index !== -1) {
      this.settings.promptTemplates[index] = template;
    } else {
      this.settings.promptTemplates.push(template);
    }
    this.saveSettingsToFile();
  }

  deletePromptTemplate(id: string): void {
    this.settings.promptTemplates = this.settings.promptTemplates.filter((t) => t.id !== id);
    this.saveSettingsToFile();
  }

  // ========== ProjectAssets ==========

  getAllProjectAssets(): ProjectAsset[] {
    return this.data.projectAssets;
  }

  getProjectAssetsByProjectId(projectId: string): ProjectAsset[] {
    return this.data.projectAssets.filter((a) => a.projectId === projectId);
  }

  async saveProjectAsset(asset: ProjectAsset): Promise<void> {
    const index = this.data.projectAssets.findIndex((a) => a.id === asset.id);
    if (index !== -1) {
      this.data.projectAssets[index] = asset;
    } else {
      this.data.projectAssets.push(asset);
    }
    await this.persistProjectData();
  }

  async deleteProjectAsset(id: string): Promise<void> {
    this.data.projectAssets = this.data.projectAssets.filter((a) => a.id !== id);
    await this.persistProjectData();
  }

  async deleteProjectAssetsByProjectId(projectId: string): Promise<void> {
    this.data.projectAssets = this.data.projectAssets.filter((a) => a.projectId !== projectId);
    await this.persistProjectData();
  }

  // ========== Materials ==========

  getAllMaterials(): MaterialItem[] {
    return this.data.materials;
  }

  getMaterialsByProjectId(projectId: string): MaterialItem[] {
    return this.data.materials.filter((m) => m.projectId === projectId);
  }

  async saveMaterial(material: MaterialItem): Promise<void> {
    const index = this.data.materials.findIndex((m) => m.id === material.id);
    if (index !== -1) {
      this.data.materials[index] = material;
    } else {
      this.data.materials.push(material);
    }
    await this.persistProjectData();
  }

  async deleteMaterial(id: string): Promise<void> {
    this.data.materials = this.data.materials.filter((m) => m.id !== id);
    await this.persistProjectData();
  }

  async deleteMaterialsByProjectId(projectId: string): Promise<void> {
    this.data.materials = this.data.materials.filter((m) => m.projectId !== projectId);
    await this.persistProjectData();
  }

  // ========== GenerationTasks ==========

  getAllGenerationTasks(): GenerationTask[] {
    return this.data.generationTasks;
  }

  getGenerationTasksByProjectId(projectId: string): GenerationTask[] {
    return this.data.generationTasks.filter((t) => t.projectId === projectId);
  }

  saveGenerationTask(task: GenerationTask): void {
    const index = this.data.generationTasks.findIndex((t) => t.id === task.id);
    if (index !== -1) {
      this.data.generationTasks[index] = task;
    } else {
      this.data.generationTasks.push(task);
    }
    this.saveProjectDataToFile();
  }

  deleteGenerationTask(id: string): void {
    this.data.generationTasks = this.data.generationTasks.filter((t) => t.id !== id);
    this.saveProjectDataToFile();
  }

  deleteGenerationTasksByProjectId(projectId: string): void {
    this.data.generationTasks = this.data.generationTasks.filter((t) => t.projectId !== projectId);
    this.saveProjectDataToFile();
  }

  /**
   * 删除项目及其所有关联数据
   * 对应原 Dexie 的级联删除逻辑
   *
   * 图片目录的回收顺序与判据都是刻意的：
   * ① **删数据之前**先记下这个项目引用到的目录名 —— 删完就再也算不出来了；
   * ② 删完数据后，把「剩余库仍然引用的目录」减掉 —— 只删真正没人用的目录。
   *    这样即使有人把 A 项目的图手工拷进 B 项目字段（跨项目引用），也不会因为删 B 把 A 的图删掉；
   * ③ 最后跑一遍文件级 GC，清掉同目录下已无引用的旧文件（改过名 / 被覆盖的图）。
   *
   * 🔴 不要退回「按 id 前 6 位后缀匹配目录名」的老写法：后缀只有 6 位，
   * 两个项目撞上前 6 位（名字不同）时会把**另一个项目的整目录 rm -rf**。
   */
  async deleteProjectCascade(projectId: string): Promise<void> {
    const candidateDirs = this.projectImageDirNames(projectId);

    // 🔴 先快照、写盘失败就整体回滚。以前是先改内存再写盘：写盘一失败项目已从内存里消失
    // （列表里看不见了）但磁盘上还在，下次启动又原样回来 —— 「删不掉」的另一半真相。
    const snapshot = {
      generationTasks: this.data.generationTasks,
      projectAssets: this.data.projectAssets,
      materials: this.data.materials,
      projects: this.data.projects,
    };
    this.data.generationTasks = this.data.generationTasks.filter((task) => task.projectId !== projectId);
    this.data.projectAssets = this.data.projectAssets.filter((asset) => asset.projectId !== projectId);
    this.data.materials = this.data.materials.filter((material) => material.projectId !== projectId);
    this.data.projects = this.data.projects.filter((project) => project.id !== projectId);
    try {
      this.saveProjectDataToFile();
    } catch (error) {
      Object.assign(this.data, snapshot);
      throw error;
    }

    // 库记录删成功之后才回收文件：顺序反了，一旦写盘失败就是「项目还在、图全没了」。
    // 清理失败只留日志，残留文件不影响正确性。
    const survivors = new Set<string>();
    for (const url of collectReferencedImageUrls(this.data)) {
      const parsed = parseComicImageUrl(url);
      if (parsed) survivors.add(parsed.dirName);
    }
    const doomed = [...candidateDirs].filter((dirName) => !survivors.has(dirName));
    if (doomed.length) {
      const removedDirs = this.imageStore.removeProjectDirs(doomed);
      if (removedDirs.length) console.log(`[project-images] 回收项目图片目录 ${removedDirs.length} 个`);
    }
    this.pruneOrphanImages();
  }

  /** 某个项目（含它的资产 / 素材 / 任务）引用到的所有图片目录名。 */
  private projectImageDirNames(projectId: string): Set<string> {
    const dirs = new Set<string>();
    const collect = (node: unknown) => {
      for (const url of collectReferencedImageUrls(node)) {
        const parsed = parseComicImageUrl(url);
        if (parsed) dirs.add(parsed.dirName);
      }
    };
    collect(this.data.projects.find((project) => project.id === projectId));
    collect(this.data.projectAssets.filter((asset) => asset.projectId === projectId));
    collect(this.data.materials.filter((material) => material.projectId === projectId));
    collect(this.data.generationTasks.filter((task) => task.projectId === projectId));
    return dirs;
  }

  /**
   * 孤儿图片 GC：磁盘上有、库里没有任何引用的文件删掉。
   *
   * 触发时机：
   * - **启动时**（`init` 尾部）—— 收拾上一次运行留下的残留；
   * - **删项目后**（`deleteProjectCascade` 尾部）—— 同目录下已无引用的旧文件。
   *
   * 引用全集按**值形态**扫（凡 `app-image://comic/` 开头的字符串都算），
   * 不依赖 `IMAGE_FIELD_KINDS` —— 白名单漏登记一个字段，内部外置只是「少搬一张图」，
   * 而这里漏一个就是「把在用的图删了」。宁可多留，不能误删。
   */
  pruneOrphanImages(options: { minAgeMs?: number; dryRun?: boolean } = {}): PruneOrphanResult {
    const referenced = collectReferencedImageUrls(this.data);
    const result = this.imageStore.pruneOrphanImages(referenced, options);
    if (result.removed.length) {
      const mb = (result.removedBytes / 1024 / 1024).toFixed(2);
      console.log(
        `[project-images] 回收孤儿图片 ${result.removed.length} 个（${mb}MB）`
        + (result.skippedRecent ? `，跳过 ${result.skippedRecent} 个保护期内的新文件` : ''),
      );
    }
    return result;
  }

  // ========== 密钥保护（只作用于设置分区） ==========

  private protectCredentials(data: ComicSettingsData): ComicSettingsData {
    return {
      ...data,
      modelConfigs: data.modelConfigs.map((config) =>
        this.secretStorage.protectFields(config, ['apiKey']),
      ),
      appSettings: this.secretStorage.protectFields(data.appSettings, ['picgoApiKey']),
    };
  }

  private revealCredentials(
    data: ComicSettingsData,
    onDecryptFailure?: () => void,
  ): ComicSettingsData {
    // 解不开的密钥（userData 搬家 / 换机器 / 重装系统后 safeStorage 密钥失效）清空为 undefined，
    // 用户在设置页重填即可；这里只记日志，不能让启动流程炸掉。
    const handleFailure = (error: unknown, label: string) => {
      console.warn(`[comic-settings] 密钥无法解密，已清空（${label}），请在设置页重新填写：`, error instanceof Error ? error.message : error);
      onDecryptFailure?.();
    };
    return {
      ...data,
      modelConfigs: data.modelConfigs.map((config) =>
        this.secretStorage.revealFields(config, ['apiKey'], (e) => handleFailure(e, `模型「${config.name}」`)),
      ),
      appSettings: this.secretStorage.revealFields(data.appSettings, ['picgoApiKey'], (e) => handleFailure(e, '图床密钥')),
    };
  }

  /** 密钥解密失败时，把还含原始密文的设置文件另存一份（`.undecryptable-<时间戳>.json`）。 */
  private backupSettingsBeforeCredentialReset(count: number): void {
    const source = this.settingsStore.filePath;
    if (!fs.existsSync(source)) return;
    const backupPath = `${source}.undecryptable-${Date.now()}.json`;
    try {
      fs.copyFileSync(source, backupPath);
      console.warn(`[comic-settings] ${count} 个密钥无法解密，原设置文件已备份到 ${backupPath}`);
    } catch (error) {
      console.warn('[comic-settings] 备份设置文件失败（继续启动）：', error);
    }
  }
}

function createDefaultProjectData(): ComicProjectData {
  return {
    schemaVersion: 2,
    projects: [],
    projectAssets: [],
    materials: [],
    generationTasks: [],
  };
}

function createDefaultSettingsData(): ComicSettingsData {
  return {
    schemaVersion: 2,
    modelConfigs: [],
    promptTemplates: [],
    appSettings: {},
  };
}

function normalizeProjectData(raw: unknown): ComicProjectData {
  const data = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  return {
    schemaVersion: 2,
    projects: Array.isArray(data.projects) ? data.projects as ComicProject[] : [],
    projectAssets: Array.isArray(data.projectAssets) ? data.projectAssets as ProjectAsset[] : [],
    materials: Array.isArray(data.materials) ? data.materials as MaterialItem[] : [],
    generationTasks: Array.isArray(data.generationTasks) ? data.generationTasks as GenerationTask[] : [],
  };
}

function normalizeSettingsData(raw: unknown): ComicSettingsData {
  const data = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  return {
    schemaVersion: 2,
    modelConfigs: Array.isArray(data.modelConfigs) ? data.modelConfigs as ModelConfig[] : [],
    promptTemplates: Array.isArray(data.promptTemplates) ? data.promptTemplates as PromptTemplate[] : [],
    appSettings: data.appSettings && typeof data.appSettings === 'object'
      ? data.appSettings as AppSettings
      : {},
  };
}

/**
 * 从旧版单文件主库里读出设置分区。
 * 新布局的主库已经不含这些字段，此时返回 null。
 */
function readLegacySettingsPartition(raw: unknown, fromVersion: number): LegacySettingsPartition | null {
  const data = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  const hasPartition = Array.isArray(data.modelConfigs)
    || Array.isArray(data.promptTemplates)
    || (data.appSettings !== null && typeof data.appSettings === 'object');
  if (!hasPartition) return null;
  return { fromVersion, settings: normalizeSettingsData(data) };
}

export const comicDbService = new ComicDatabaseService();

// ========== 内联图片外置 ==========

/**
 * 图片字段名 → 磁盘分类。
 *
 * 字段名与来源一一对应（`generatedImageIds` 一定是生成图、`uploadedImageIds` 一定是上传图、
 * `referenceImageIds` 一定是发给模型的参考图），所以按 key 归类就够了，不需要额外元数据。
 */
const IMAGE_FIELD_KINDS: Record<string, ProjectImageKind> = {
  // 长篇项目
  generatedImageIds: 'generated',
  selectedImageId: 'generated',
  selectedImageIds: 'generated',
  uploadedImageIds: 'uploaded',
  /** 封面制作的素材池（上传/生成的图），和分镜图一样外置落盘 */
  uploadedImages: 'uploaded',
  aiImages: 'generated',
  referenceImageIds: 'reference',
  referenceImages: 'reference',
  // 机位图（2026-10-26）：基准图就是本状态参考图区里的一张（`slot.baseImageId` 是**指针**，不是另一份图），
  // 参考图区增删会改它的图号 → 正文存 `{基准图}` 占位符现算。两个字段都要登记：`baseImageId` 若是内联 base64
  // 不登记就永远留在库里；`cameraSheetImageIds` 不登记则外置后两边 URL 不一致，会让「排除九宫格」的比对失效。
  baseImageId: 'reference',
  cameraSheetImageIds: 'generated',
  // 公众号 / 短篇项目（`ComicProject.generatedImages` 是 Record<页索引, dataURL>）
  generatedImages: 'generated',
  generatedCoverImage: 'generated',
  /** 项目封面（单张字符串）。可能是磁盘路径 —— 非 dataURL / 非外置引用时原样保留。 */
  coverImage: 'generated',
  // 资产（`ProjectAsset.outfits[].referenceImage` 是单张字符串，不是数组）
  referenceImage: 'reference',
  /**
   * 分镜绘图配置里的「风格参考图」（@deprecated，老数据可能残留 base64）。
   * 不登记的话这批图永远留在库里，而且迁移统计里的「已无内联图片」是假象。
   */
  styleReferenceImages: 'reference',
  /**
   * 生图任务记录（`GenerationTask`）：`refImages` 是当次请求发出去的参考图，
   * `resultImageUrl` 是结果图。任务记录也落库（`data.generationTasks`），
   * 历史任务里的 base64 同样要吃这套外置，否则库会随任务条数一路膨胀。
   */
  refImages: 'reference',
  resultImageUrl: 'generated',
};

/**
 * 页面参考图的三个分类字段（`pageRefImages` 的值对象固定是这三个）。
 *
 * 刻意**不**放进 `IMAGE_FIELD_KINDS`：`scene` / `prop` 这两个名字太通用，
 * 在别的结构里出现就会被误判成图片字段。
 */
const PAGE_REF_IMAGE_BUCKETS = ['character', 'scene', 'prop'] as const;

/** 一处图片字段的位置：`parent[key]` 里存着外置引用或内联 base64。 */
interface ProjectImageRef {
  /** 需要同时容纳数组索引与对象键，且值会被原地改写 */
  parent: any;
  key: string | number;
  kind: ProjectImageKind;
}

/** 递归收集项目里所有图片字段的位置（只记位置，不改值）。 */
function collectProjectImageRefs(
  node: unknown,
  refs: ProjectImageRef[],
  seen: Set<unknown> = new Set(),
): void {
  if (!node || typeof node !== 'object') return;
  if (seen.has(node)) return; // 防御循环引用
  seen.add(node);

  if (Array.isArray(node)) {
    for (const item of node) collectProjectImageRefs(item, refs, seen);
    return;
  }

  for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
    // 页面参考图比别的多嵌一层（页索引 → { character, scene, prop }），单独走一条路
    if (key === 'pageRefImages' && value && typeof value === 'object') {
      collectPageRefImageRefs(value, refs);
      continue;
    }
    const kind = IMAGE_FIELD_KINDS[key];
    if (kind) {
      collectImageFieldValue(node, key, value, kind, refs);
      // 命中图片字段就不再往里递归：图片只可能是字符串 / 字符串数组 / 字符串字典
      continue;
    }
    if (value && typeof value === 'object') collectProjectImageRefs(value, refs, seen);
  }
}

/**
 * 字段名命中图片语义后，按值的三种形态登记位置：
 * 单个字符串、字符串数组、以及字符串字典
 * （`ComicProject.generatedImages` 是 `{ "0": dataURL, ... }`，不是数组）。
 */
function collectImageFieldValue(
  owner: object,
  key: string,
  value: unknown,
  kind: ProjectImageKind,
  refs: ProjectImageRef[],
): void {
  if (typeof value === 'string') {
    if (value) refs.push({ parent: owner, key, kind });
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => {
      if (typeof item === 'string' && item) refs.push({ parent: value, key: index, kind });
    });
    return;
  }
  if (value && typeof value === 'object') {
    for (const [subKey, subValue] of Object.entries(value as Record<string, unknown>)) {
      if (typeof subValue === 'string' && subValue) {
        refs.push({ parent: value, key: subKey, kind });
      }
    }
  }
}

/** `Record<页索引, { character: string[]; scene: string[]; prop: string[] }>` → 全是参考图。 */
function collectPageRefImageRefs(node: object, refs: ProjectImageRef[]): void {
  for (const bucket of Object.values(node as Record<string, unknown>)) {
    if (!bucket || typeof bucket !== 'object') continue;
    for (const field of PAGE_REF_IMAGE_BUCKETS) {
      const list = (bucket as Record<string, unknown>)[field];
      if (!Array.isArray(list)) continue;
      list.forEach((item, index) => {
        if (typeof item === 'string' && item) {
          refs.push({ parent: list, key: index, kind: 'reference' });
        }
      });
    }
  }
}

/** 给定结构里是否还有未外置的内联图片（只看对象结构，不序列化大字符串）。 */
function hasInlineImagesIn(node: unknown): boolean {
  const refs: ProjectImageRef[] = [];
  collectProjectImageRefs(node, refs);
  return refs.some(
    (ref) => typeof ref.parent[ref.key] === 'string'
      && (ref.parent[ref.key] as string).startsWith('data:image/'),
  );
}

/**
 * 扫出一份数据里**所有**外置图片引用（`app-image://comic/...`），用于孤儿回收。
 *
 * 🔴 按**值的形态**扫，不看字段名 —— 这是孤儿 GC 的安全底线：
 * `IMAGE_FIELD_KINDS` 漏登记一个字段，后果只是「那张图没被搬出去」（浪费空间）；
 * 而这里如果漏一个引用，后果是「把还在用的图删掉」（数据丢失）。
 * 两处的判据不能共用：白名单求准，这里求全。
 *
 * 任何字符串都过一遍 `startsWith`（O(1) 前缀比对，不看长度），
 * 所以提示词那种超长正文不会拖慢扫描。
 */
export function collectReferencedImageUrls(
  node: unknown,
  into: Set<string> = new Set(),
  seen: Set<unknown> = new Set(),
): Set<string> {
  const visit = (value: unknown): void => {
    if (typeof value === 'string') {
      if (value.startsWith(COMIC_IMAGE_URL_PREFIX)) into.add(value);
      return;
    }
    if (!value || typeof value !== 'object') return;
    if (seen.has(value)) return; // 防御循环引用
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

/**
 * 项目里是否还有未外置的内联图片。
 *
 * 覆盖整个 project（不再只限 `longProjectData`）—— 公众号 / 短篇项目的图片挂在
 * `generatedImages` / `pageRefImages` / `syncData.cover.generatedCoverImage` 上。
 */
export function hasInlineProjectImages(project: ComicProject): boolean {
  return hasInlineImagesIn(project);
}

/** 整库里是否还有未外置的内联图片（projects + projectAssets + materials + generationTasks）。 */
export function hasInlineImagesInData(data: ComicProjectData): boolean {
  if (data.projects.some(hasInlineProjectImages)) return true;
  if (data.projectAssets.some((asset) => hasInlineImagesIn(asset))) return true;
  if (data.generationTasks.some((task) => hasInlineImagesIn(task))) return true;
  return data.materials.some(
    (material) => typeof material.url === 'string' && material.url.startsWith('data:image/'),
  );
}

/**
 * 把一批「图片位置」里内联的 base64 搬出到 `comic-images/`，原地替换成 `app-image://` 引用。
 *
 * 四步：
 *   ① 扫已外置的引用，收集现存目录名（判断目录是否要跟随项目改名）
 *   ② 需要改名就 `rename` 目录 —— **先 rename 成功再改引用前缀**，失败则保持旧名（不断链优先）
 *   ③ 已外置引用：替换目录前缀，并把 `hash → url` 灌进去重映射
 *   ④ 内联 base64：按内容 sha1 落盘；同 hash 已在映射里就直接复用（项目内去重）
 */
async function externalizeRefs(
  refs: ProjectImageRef[],
  desiredDir: string,
  store: ProjectImageStore,
): Promise<void> {
  if (!refs.length) return;

  // ① 现存目录名（正常只有一个；改名失败等边缘情况可能残留旧目录）
  const existingDirs = new Set<string>();
  for (const ref of refs) {
    const value = ref.parent[ref.key];
    if (typeof value !== 'string') continue;
    const parsed = parseComicImageUrl(value);
    if (parsed) existingDirs.add(parsed.dirName);
  }

  // ② 目录跟随项目改名
  const renamedDirs = new Map<string, string>();
  for (const dirName of existingDirs) {
    if (dirName === desiredDir) continue;
    if (store.renameProjectDir(dirName, desiredDir)) renamedDirs.set(dirName, desiredDir);
  }

  // ③ 已外置引用：换目录前缀 + 建去重映射
  const urlByHash = new Map<string, string>();
  for (const ref of refs) {
    const value = ref.parent[ref.key];
    if (typeof value !== 'string') continue;
    const parsed = parseComicImageUrl(value);
    if (!parsed) continue;
    const nextDir = renamedDirs.get(parsed.dirName) ?? parsed.dirName;
    const nextUrl = `${COMIC_IMAGE_URL_PREFIX}${encodeURIComponent(nextDir)}/${parsed.kind}/${parsed.filename}`;
    if (nextUrl !== value) ref.parent[ref.key] = nextUrl;
    urlByHash.set(parsed.hash, nextUrl);
  }

  // ④ 内联 base64 落盘
  for (const ref of refs) {
    const value = ref.parent[ref.key];
    if (typeof value !== 'string' || !value.startsWith('data:image/')) continue;
    const hash = hashImageDataUrl(value);
    if (!hash) continue;
    const cached = urlByHash.get(hash);
    if (cached) {
      ref.parent[ref.key] = cached;
      continue;
    }
    const url = await store.persistProjectImage(value, desiredDir, ref.kind);
    if (!url) continue;
    urlByHash.set(hash, url);
    ref.parent[ref.key] = url;
  }
}

/**
 * 外置一个项目自身的图片。
 * 遍历整个 project 而不是挑字段 —— 长篇在 `longProjectData`，公众号 / 短篇在
 * `generatedImages` / `pageRefImages` / `syncData`，靠 `IMAGE_FIELD_KINDS` 统一识别。
 * **原地修改**并返回同一个对象。
 */
export async function externalizeProjectImages(
  project: ComicProject,
  store: ProjectImageStore = projectImageStore,
): Promise<ComicProject> {
  if (!project || typeof project !== 'object') return project;
  const refs: ProjectImageRef[] = [];
  collectProjectImageRefs(project, refs);
  await externalizeRefs(refs, buildProjectDirName(project.name, project.id), store);
  refreshSyncImageSignature(project);
  return project;
}

/**
 * 复现渲染层 `useComicSyncStore.init` 的图片签名算法（`stores/sync.ts`）：
 * `generatedImages` 按页索引升序取所有非空值，用 `|` 拼起来。
 */
function computeSyncImageSignature(generatedImages: unknown): string | null {
  if (!generatedImages || typeof generatedImages !== 'object') return null;
  const entries = Object.entries(generatedImages as Record<string, unknown>)
    .map(([key, value]) => [Number(key), value] as [number, unknown])
    .filter(([, value]) => typeof value === 'string' && value.length > 0)
    .sort((a, b) => a[0] - b[0]);
  if (!entries.length) return null;
  return entries.map(([, value]) => value as string).join('|');
}

/**
 * 外置后把 `syncData.imageSignature` 刷成与渲染层一致的结果。
 *
 * ⚠️ 这一步不能省：签名对不上时 PageSync 会判定「图片已变化」，进而**清空用户编辑的
 * 正文 contentBlocks、容器样式与整份封面配置**（见 `stores/sync.ts` 的 changed 分支）。
 * 外置把路径从 base64 换成 `app-image://`，签名必然变 —— 不刷新就等于拿用户的同步成果
 * 去换性能。
 *
 * 只在签名原本就存在（用户确实用过同步页）时才写，不给没同步过的项目凭空造字段。
 */
function refreshSyncImageSignature(project: ComicProject): void {
  const syncData = project.syncData;
  if (!syncData || typeof syncData.imageSignature !== 'string') return;
  const signature = computeSyncImageSignature(project.generatedImages);
  if (signature) syncData.imageSignature = signature;
}

/** 外置一个资产的图片（`referenceImages` / `generatedImages` / `outfits[].referenceImage`）。 */
export async function externalizeAssetImages(
  asset: ProjectAsset,
  dirName: string,
  store: ProjectImageStore = projectImageStore,
): Promise<void> {
  if (!asset || typeof asset !== 'object') return;
  const refs: ProjectImageRef[] = [];
  collectProjectImageRefs(asset, refs);
  await externalizeRefs(refs, dirName, store);
}

/**
 * 外置一条素材的图片。
 *
 * `MaterialItem.url` 这个字段名太通用，不能进 `IMAGE_FIELD_KINDS`（别的结构里也有 `url`），
 * 所以只针对这一条记录单独处理。素材是从资产参考图同步来的，归 `reference`。
 */
export async function externalizeMaterialImage(
  material: MaterialItem,
  dirName: string,
  store: ProjectImageStore = projectImageStore,
): Promise<void> {
  if (!material || typeof material !== 'object') return;
  if (typeof material.url !== 'string') return;
  await externalizeRefs([{ parent: material, key: 'url', kind: 'reference' }], dirName, store);
}
