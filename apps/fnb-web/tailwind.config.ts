import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./src/**/*.{ts,tsx}'],
  darkMode: ['selector', '[data-theme="dark"]'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Be Vietnam Pro"', 'system-ui', 'sans-serif'],
      },
      borderRadius: {
        bento: '28px',
        card: '24px',
      },
      colors: {
        dock: 'var(--dock)',
        canvas: 'var(--bg)',
        surface: 'var(--surface)',
      },
    },
  },
  plugins: [],
};

export default config;
