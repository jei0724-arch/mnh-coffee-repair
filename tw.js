// Tailwind 색 이름을 theme.css 의 색 변수에 연결 (Tailwind CDN 스크립트 바로 다음에 불러와야 함)
(() => {
  const mix = (name, percent = 100) => `color-mix(in srgb, var(--color-${name}) calc(<alpha-value> * ${percent}%), transparent)`;
  const shades = { 50: 3, 100: 8, 200: 13, 300: 22, 400: 58, 500: 68, 600: 75, 700: 84, 800: 92 };
  tailwind.config = {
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
          // 회색 계열은 검정의 농도 차이로 표현
          gray: Object.fromEntries(Object.entries(shades).map(([k, v]) => [k, mix('black', v)])),
        },
      },
    },
  };
})();
