/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      // Firefox for Android (Fenix) dark palette — flat, matte surfaces
      // separated by shade steps, never shadows or gradients.
      colors: {
        ink: '#1C1B22', // app canvas
        panel: '#2B2A33', // primary surface (lists, bottom bar, sheets)
        panel2: '#2B2A33',
        input: '#42414D', // pill / input surface
        line: '#38383D', // single hairline divider color
        accent: '#0060DF', // Firefox blue (primary actions, switches)
        accentactive: '#054096',
        highlight: '#80EBFF',
        shield: '#A470FF', // tracking/fingerprint shield (only colored icon besides logo)
        fxtext: '#FBFBFE',
        fxtextdim: '#CFCFD8',
        fxtextfaint: '#8F8F9D',
      },
      fontFamily: {
        sans: ['"Fira Sans"', 'Roboto', 'system-ui', '-apple-system', '"Segoe UI"', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
