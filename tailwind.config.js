/** @type {import('tailwindcss').Config} */
// 色彩依「設計參考庫/02 設計原則」：一個強調色＋黑白灰。所有顏色都接 CSS 變數（src/input.css 的主題），換主題不用改 class。
const v = (name) => `rgb(var(--c-${name}) / <alpha-value>)`;
module.exports = {
  content: ['./index.html', './assets/app.js', './assets/admin.js', './assets/forms.js'],
  // 狀態樣式由程式組出來（st-${狀態}），要手動保留
  safelist: ['st-submitted', 'st-approved', 'st-returned', 'st-done', 'st-cancelled', 'st-void'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['var(--font-sans)'],
        heading: ['var(--font-heading)'],
      },
      colors: {
        brand: { DEFAULT: v('brand'), ink: v('brand-ink'), soft: v('brand-soft'), line: v('brand-line'), on: v('brand-on') },
        canvas: v('canvas'),
        line: v('line'),
        ink: { DEFAULT: v('ink'), 2: v('ink-2') },
        white: v('surface'),
        neutral: { 50: v('n50'), 100: v('n100'), 200: v('n200'), 300: v('n300'), 400: v('n400'), 500: v('n500'), 800: v('n800') },
      },
      borderRadius: { card: 'var(--radius)', ctl: 'var(--radius-ctl)' },
    },
  },
};
