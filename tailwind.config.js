/** @type {import('tailwindcss').Config} */
// 色彩依「設計參考庫/02 設計原則」：一個強調色（財務部深藍）＋黑白灰；狀態標籤用淡底深字。
module.exports = {
  content: ['./index.html', './assets/app.js', './assets/admin.js'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'Noto Sans TC', 'PingFang TC', 'Microsoft JhengHei', 'system-ui', 'sans-serif'],
      },
      colors: {
        brand: { DEFAULT: '#1b2840', ink: '#131c2e', soft: '#eef1f6', line: '#c9d1de' },
        canvas: '#FBFAF7',
        line: '#E5E5E5',
        ink: { DEFAULT: '#171717', 2: '#595959' },
      },
      borderRadius: { card: '16px' },
    },
  },
};
