// Tailwind 빌드 설정 (tw.css 생성용). 색 이름을 theme.css 의 색 변수에 연결
// 페이지나 JS에서 Tailwind 클래스를 새로 쓰면 `npm run build:css` 를 다시 실행해야 함
const mix = (name, percent = 100) => `color-mix(in srgb, var(--color-${name}) calc(<alpha-value> * ${percent}%), transparent)`;
const shades = { 50: 3, 100: 8, 200: 13, 300: 22, 400: 58, 500: 68, 600: 75, 700: 84, 800: 92 };

module.exports = {
  content: ['./*.html', './*.js', './api/*.js', '!./tailwind.config.js'],
  theme: {
    extend: {
      colors: {
        ink: mix('black'),
        black: mix('black'),
        white: mix('white'),
        ivory: mix('ivory'),
        copper: { DEFAULT: mix('copper'), light: mix('copper-light') },
        taupe: mix('taupe'),
        forest: mix('green'),
        gray: Object.fromEntries(Object.entries(shades).map(([k, v]) => [k, mix('black', v)])),
      },
    },
  },
};
