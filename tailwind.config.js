/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./index.html', './assets/app.js'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'Noto Sans TC', 'sans-serif'],
      },
      colors: {
        navy: { 950: '#131c2e', 900: '#1b2840', 800: '#263654', 700: '#34486b' },
        ivory: { 50: '#f4f6f9', 100: '#eaeef4', 200: '#d5dde8' },
      },
    },
  },
};
