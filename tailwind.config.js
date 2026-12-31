/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      // Firefox for Android (Fenix) dark palette — exact tokens.
      colors: {
        ink: '#1C1B22', // app canvas
        panel: '#2B2A33', // elevated surface (cards, bottom bar, sheet)
        panel2: '#2B2A33',
        input: '#42414D', // search pill / inputs
        line: '#3A3944', // 1px borders
        accent: '#0060DF', // Firefox blue primary
        accentactive: '#054096',
        highlight: '#80EBFF',
        brand1: '#FF9400',
        brand2: '#FF298A',
        brand3: '#9059FF',
        shield: '#A470FF',
        fxtext: '#FBFBFE',
        fxtextdim: '#CFCFD8',
        fxtextfaint: '#8F8F9D',
      },
      backgroundImage: {
        brandgrad: 'linear-gradient(135deg,#FF9400 0%,#FF298A 50%,#9059FF 100%)',
      },
      boxShadow: {
        sheet: '0 -12px 40px rgba(0,0,0,0.55)',
        tab: '0 1px 2px rgba(0,0,0,0.35)',
        card: '0 2px 10px rgba(0,0,0,0.35)',
      },
    },
  },
  plugins: [],
};
