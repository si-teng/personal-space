module.exports = {
  content: [
    './src/**/*.{js,jsx,ts,tsx}',
    './index.html'
  ],
  theme: {
    extend: {
      colors: {
        // 所有主题色均映射到 CSS 变量（index.css 中的 [data-theme="..."]），
        // 页面组件里的既有 stone / indigo / white 类名无需改动即可跟随五套主题。
        'warm-white': 'rgb(var(--c-bg) / <alpha-value>)',
        'warm-gray': 'rgb(var(--c-subtle) / <alpha-value>)',
        'white': 'rgb(var(--c-surface) / <alpha-value>)',
        'stone': {
          50: 'rgb(var(--c-subtle) / <alpha-value>)',
          100: 'rgb(var(--c-subtle) / <alpha-value>)',
          200: 'rgb(var(--c-border) / <alpha-value>)',
          300: 'rgb(var(--c-border-strong) / <alpha-value>)',
          400: 'rgb(var(--c-muted) / <alpha-value>)',
          500: 'rgb(var(--c-ink-3) / <alpha-value>)',
          600: 'rgb(var(--c-ink-2) / <alpha-value>)',
          700: 'rgb(var(--c-ink-2-strong) / <alpha-value>)',
          800: 'rgb(var(--c-ink) / <alpha-value>)',
          900: 'rgb(var(--c-ink-strong) / <alpha-value>)',
        },
        'indigo': {
          50: 'rgb(var(--c-accent-soft-2) / <alpha-value>)',
          100: 'rgb(var(--c-accent-soft) / <alpha-value>)',
          200: 'rgb(var(--c-accent-border) / <alpha-value>)',
          300: 'rgb(var(--c-accent-border-strong) / <alpha-value>)',
          400: 'rgb(var(--c-accent-muted) / <alpha-value>)',
          500: 'rgb(var(--c-accent) / <alpha-value>)',
          600: 'rgb(var(--c-accent-strong) / <alpha-value>)',
          700: 'rgb(var(--c-accent-hover) / <alpha-value>)',
          800: 'rgb(var(--c-accent-deep) / <alpha-value>)',
          900: 'rgb(var(--c-accent-deep) / <alpha-value>)',
        },
        'cream': {
          50: '#fdfbf7',
          100: '#faf6ed',
          200: '#f5ebd6',
          300: '#eddbb8',
          400: '#e3c694',
          500: '#d9b06f',
          600: '#c99a52',
          700: '#a67d3f',
          800: '#856535',
          900: '#6d532d',
        }
      },
      borderRadius: {
        lg: 'var(--radius-lg)',
        xl: 'var(--radius-xl)',
        '2xl': 'var(--radius-2xl)',
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
        // 标题 / 衬线数字：随主题切换（晨白、靛青为无衬线，松墨/青瓷/绛纸/夜墨为宋体体系）
        display: ['var(--font-display)'],
        num: ['var(--font-num)'],
      },
    }
  },
  plugins: []
};
