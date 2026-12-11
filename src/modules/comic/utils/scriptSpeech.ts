/**
 * 从剧本一行里提取台词（**原文书写格式**，不引入新符号）。
 *
 * 为什么需要这个：分镜是从剧本行派生出来的，只有 `content`；
 * 旧分镜字段（`speech` / `dialogue` / `narration`）在新数据里永远是空的。
 * 画面描述环节若直接读旧字段，会拿到「本页没有任何台词与旁白」——而剧本行里明明有对白，
 * 模型只能自己猜有几句话、谁说的、气泡指向谁，容易漏画或指错。
 *
 * 这里按原文的自然写法抽取，**不要求作者改符号**：
 * - 引号内的文字 = 一句台词（认 `“”` / `「」` / `『』`）；
 * - 说话人取自引号前的「名字：」或「名字说／问／道…」，认不出就留空（交给画面描述按上下文判断）；
 * - 引号前带（心声）（画外）（心里）等标记时归到对应类型；
 * - 显式「旁白：」「画外音：」前缀的整句按旁白处理。
 *
 * 刻意**不把无引号的叙述当成旁白**：动作与环境描写不是要画进气泡的文字，
 * 全塞进「本页文字」会让模型在画面里铺满旁白框。宁可少列，不可乱列。
 */
import type { LongProjectStoryboardSpeech } from '@comic/types';

/** 引号对：中文引号、直角引号、双直角引号。 */
const QUOTE_RE = /“([^”]{1,300})”|「([^」]{1,300})」|『([^』]{1,300})』/g;

/** 显式旁白前缀（内容不带引号）。前面允许是行首、空白、句末标点或收尾引号——
 *  剧本行现在是「动作句。旁白：…」「“台词。”旁白：…」，旁白紧跟标点出现，只认空白会漏掉。 */
const NARRATION_RE = /(?:^|[\s　。；;，,、！!？?」』”’\)）】])(?:旁白|画外音|字幕)[：:]\s*([^「」“”\n]{1,300})/g;

/** 说话人前的「名字：」形态（名字后面允许跟（心声／画外／心里））。 */
const SPEAKER_COLON_RE = /([\u4e00-\u9fa5A-Za-z0-9·]{1,12})\s*(?:[（(](?:心声|画外|心里|内心)[）)])?\s*[：:]\s*$/;

/** 说话人后的「说／问／道…」形态。 */
const SPEAKER_VERB_RE = /([\u4e00-\u9fa5A-Za-z0-9·]{1,12})(?:低声|轻声|沉声|冷笑|笑道|怒道|反问|开口|说|问|道|喊|答|笑|叹)\s*$/;

/** 引号前的片段里若出现这些词，说明这句是心里话。 */
const INNER_RE = /(?:[（(](?:心声|心里|内心)[）)]|心想|心里想|暗道)/;

/** 引号前的片段里若出现这个，说明说话人不在画面内。 */
const OFFSCREEN_RE = /[（(]画外[）)]/;

interface PositionedSpeech {
  at: number;
  item: LongProjectStoryboardSpeech;
}

/** 说话人判断只看「本句之前」的 24 个字符，更远的就是上一句的残留了。 */
/**
 * 剥掉名字尾巴上的动作词：「陈默冷笑：」「林小雨说着：」里的说话人是陈默／林小雨，
 * 冷笑与说着是伴随动作，不属于名字。
 */
const SPEAKER_SUFFIX_RE =
  /(?:说道|问道|答道|说着|笑着|低声|轻声|沉声|冷笑|笑道|怒道|反问|开口|皱眉|叹气|说|问|道|喊|答|笑|叹)$/;

function cleanSpeaker(raw: string): string {
  let name = raw.trim();
  // 可能要连剥多轮：「林小雨低声问」→「林小雨低声」→「林小雨」
  for (let round = 0; round < 3; round += 1) {
    const next = name.replace(SPEAKER_SUFFIX_RE, '').trim();
    if (!next || next === name) break;
    name = next;
  }
  return name;
}

function guessSpeaker(context: string): string {
  const colon = SPEAKER_COLON_RE.exec(context);
  if (colon) return cleanSpeaker(colon[1]!);
  const verb = SPEAKER_VERB_RE.exec(context);
  if (verb) return cleanSpeaker(verb[1]!);
  return '';
}

function guessKind(context: string): LongProjectStoryboardSpeech['kind'] {
  if (OFFSCREEN_RE.test(context)) return '画外';
  if (INNER_RE.test(context)) return '心声';
  return '对白';
}

/**
 * 提取台词，顺序 = 在剧本行里出现的顺序（画面描述按它排气泡阅读顺序）。
 *
 * @param content 剧本一行的正文（`panel.content`）
 */
export function extractScriptSpeech(content: string | undefined | null): LongProjectStoryboardSpeech[] {
  const text = String(content ?? '');
  if (!text.trim()) return [];

  const found: PositionedSpeech[] = [];

  // ① 引号里的台词
  let cursor = 0;
  QUOTE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = QUOTE_RE.exec(text)) !== null) {
    const quoted = (match[1] ?? match[2] ?? match[3] ?? '').trim();
    if (!quoted) {
      cursor = QUOTE_RE.lastIndex;
      continue;
    }
    // 说话人只往上看到「上一句台词结束」，避免把上一句的说话人错配到这一句
    const context = text.slice(Math.max(cursor, match.index - 24), match.index);
    found.push({ at: match.index, item: { kind: guessKind(context), speaker: guessSpeaker(context), text: quoted } });
    cursor = QUOTE_RE.lastIndex;
  }

  // ② 显式旁白（不带引号）
  NARRATION_RE.lastIndex = 0;
  let narration: RegExpExecArray | null;
  while ((narration = NARRATION_RE.exec(text)) !== null) {
    const body = (narration[1] ?? '').trim();
    if (!body) continue;
    found.push({ at: narration.index, item: { kind: '旁白', speaker: '', text: body } });
  }

  return found.sort((a, b) => a.at - b.at).map((entry) => entry.item);
}

const OPEN_QUOTES = new Set(['“', '「', '『']);
const CLOSE_QUOTES = new Set(['”', '」', '』']);
const SENTENCE_END = new Set(['。', '！', '？', '!', '?', '…']);

/** 只含标点/空白的片段不算一句。 */
function hasWords(text: string): boolean {
  return /[\u4e00-\u9fa5A-Za-z0-9]/.test(text);
}

/**
 * 把剧本一行切成句子（**不切引号里的内容**），用于「逐句处理」的编号清单。
 *
 * 为什么需要：画面描述环节要把原文叙述**一句一句**过一遍（留为旁白／并入画面／删除），
 * 但光给一整段文字，模型只会顺手抓几句。编号之后「一共 N 句、每句都要有落点」才可核对。
 * 引号内的句号不算句末，否则一句台词会被从中间切断（`「哥哥，我在看比赛。」`）。
 */
export function splitScriptSentences(content: string | undefined | null): string[] {
  const text = String(content ?? '');
  const out: string[] = [];
  let buffer = '';
  let depth = 0;
  const flush = () => {
    const trimmed = buffer.trim();
    if (trimmed && hasWords(trimmed)) out.push(trimmed);
    buffer = '';
  };
  for (const char of text) {
    if (OPEN_QUOTES.has(char)) depth += 1;
    else if (CLOSE_QUOTES.has(char)) depth = Math.max(0, depth - 1);
    if (char === '\n' && depth === 0) {
      flush();
      continue;
    }
    buffer += char;
    if (depth === 0 && SENTENCE_END.has(char)) flush();
  }
  flush();
  return out;
}
