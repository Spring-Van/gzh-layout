/**
 * 语义色都指向 src/theme/tokens.css 里的 CSS 变量，明暗主题各一套值。
 *
 * 这里用「函数形式」定义 color，是为了让 Tailwind 的透明度修饰符真的生效：
 * 直接写 `surface: 'var(--bg-surface)'` 时，`bg-surface/60`、`text-text-muted/40`
 * 这类类名会被 Tailwind **静默丢掉**（不会报错、也不会生成任何 CSS），
 * 组件里写了以为生效、实际完全没效果。改成函数后，带 /NN 的类名会编译成
 * `color-mix(...)`，颜色依旧跟着主题变，透明度也按写的百分比混。
 *
 * 想改配色只改 tokens.css，不要在这里写死颜色值。
 */
const token = (name) => ({ opacityValue }) =>
  opacityValue === undefined
    ? `var(${name})`
    : `color-mix(in srgb, var(${name}) calc(${opacityValue} * 100%), transparent)`;

/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: [
    './index.html',
    './src/**/*.{vue,js,ts,jsx,tsx}',
  ],
  theme: {
    extend: {
      colors: {
        // 保留现有主品牌色（hex，透明度修饰符本来就正常）
        primary: '#07C160',
        primaryHover: '#06AD56',
        // 语义色（响应主题 CSS 变量）
        surface: token('--bg-surface'),
        elevated: token('--bg-elevated'),
        'input-bg': token('--bg-input'),
        'border-subtle': token('--border-subtle'),
        'border-strong': token('--border-strong'),
        'text-primary': token('--text-primary'),
        'text-secondary': token('--text-secondary'),
        'text-muted': token('--text-muted'),
        accent: token('--accent'),
        'accent-hover': token('--accent-hover'),
        // --bg-app 在暗色下是渐变（背景图），只做背景色用，不支持透明度修饰符
        background: 'var(--bg-app)',
        borderColor: 'var(--border-default)',
      },
      backgroundImage: {
        'accent-gradient': 'var(--accent-gradient)',
        'app-bg': 'var(--bg-app)',
      },
      boxShadow: {
        glow: 'var(--shadow-glow)',
        card: 'var(--shadow-card)',
      },
    },
  },
  plugins: [],
}
