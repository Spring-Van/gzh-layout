/**
 * 代码块轻量高亮（零依赖）：给「变量与解析结构」弹窗里的 JSON / 协议骨架上色。
 *
 * 为什么自己写而不引 highlight.js / shiki：这里只有两种内容——JSON 协议骨架与少量
 * 纯文本骨架（资产绘画提示词的 `## 资产名｜状态名`）。引一个通用高亮器要多打包几十 KB
 * 并额外维护语言包，收益不匹配。扫描器只需认 6 类 token，一百行以内搞定。
 *
 * 安全口径与 `utils/markdown` 一致：**先转义再插标签**，文本一律 escapeHtml，
 * 标签由本文件自己拼，因此内容里的 `<script>` 之类无法穿透。
 */
import { escapeHtml } from './markdown';

/** 判断一段文本是不是 JSON 骨架（顶层是对象或数组）。 */
export function looksLikeJson(source: string): boolean {
  const trimmed = source.trim();
  return trimmed.startsWith('{') || trimmed.startsWith('[');
}

const isDigit = (ch: string) => ch >= '0' && ch <= '9';

/**
 * JSON → 带 token 标签的 HTML。
 *
 * 容忍非严格 JSON：协议骨架里有 `"……": "14 键齐全"` 这类占位值、也可能带中文键名，
 * 所以**不做 JSON.parse**（parse 失败就整块不能上色），只做逐字符扫描 ——
 * 认不出的字符按原样输出，结构永远不丢。
 */
export function highlightJson(source: string): string {
  const out: string[] = [];
  let index = 0;
  const length = source.length;

  /** 累计一段普通文本，攒够一起转义，避免每个字符一次 replace。 */
  let plain = '';
  const flushPlain = () => {
    if (plain) {
      out.push(escapeHtml(plain));
      plain = '';
    }
  };
  const push = (className: string, text: string) => {
    flushPlain();
    out.push(`<span class="tok-${className}">${escapeHtml(text)}</span>`);
  };

  while (index < length) {
    const char = source[index]!;

    // 空白原样保留（缩进就是 JSON 的可读性来源）
    if (char === ' ' || char === '\t' || char === '\n' || char === '\r') {
      plain += char;
      index += 1;
      continue;
    }

    // 结构符号
    if (char === '{' || char === '}' || char === '[' || char === ']' || char === ',' || char === ':') {
      push('punct', char);
      index += 1;
      continue;
    }

    // 字符串：扫到配对的结束引号（跳过 \" 转义）
    if (char === '"') {
      let end = index + 1;
      while (end < length) {
        if (source[end] === '\\') { end += 2; continue; }
        if (source[end] === '"') { end += 1; break; }
        end += 1;
      }
      const raw = source.slice(index, end);
      // 向后找下一个非空白字符：是冒号就是键，否则是字符串值
      let lookahead = end;
      while (lookahead < length && /\s/.test(source[lookahead]!)) lookahead += 1;
      const isKey = source[lookahead] === ':';
      push(isKey ? 'key' : 'string', raw);
      index = end;
      continue;
    }

    // 数字（含负数与小数）
    if (isDigit(char) || (char === '-' && isDigit(source[index + 1] ?? ''))) {
      let end = index + 1;
      while (end < length && /[0-9.eE+-]/.test(source[end]!)) end += 1;
      push('number', source.slice(index, end));
      index = end;
      continue;
    }

    // true / false / null
    const literal = /^(?:true|false|null)\b/.exec(source.slice(index, index + 6));
    if (literal) {
      push('literal', literal[0]);
      index += literal[0].length;
      continue;
    }

    plain += char;
    index += 1;
  }
  flushPlain();
  return out.join('');
}

/**
 * 非 JSON 的协议骨架（如 `## 资产名｜状态名` + 正文）：只把标题行上色，
 * 正文保持原色 —— 这类内容本来就没有更多结构可标。
 */
export function highlightPlainProtocol(source: string): string {
  return source
    .split('\n')
    .map((line) => {
      if (/^\s*#{1,6}\s/.test(line)) return `<span class="tok-heading">${escapeHtml(line)}</span>`;
      return escapeHtml(line);
    })
    .join('\n');
}

/** 统一入口：JSON 走 token 扫描，其它按轻量协议骨架处理。 */
export function highlightCodeBlock(source: string): string {
  if (!source) return '';
  return looksLikeJson(source) ? highlightJson(source) : highlightPlainProtocol(source);
}