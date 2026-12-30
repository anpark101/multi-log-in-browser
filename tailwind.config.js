/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      // Firefox (Photon/Material) dark palette.
      colors: {
        ink: '#1c1b22', // app canopy / window background
        panel: '#23222b', // toolbar / surface
        panel2: '#2b2b2e', // elevated surface, address bar, inputs
        line: '#3a3a42', // dividers & borders
        accent: '#ff7139', // Firefox orange
        fxblue: '#00ddff',
        fxtextdim: '#b8b8be',
      },
      boxShadow: {
        sheet: '0 -12px 40px rgba(0,0,0,0.55)',
        tab: '0 1px 2px rgba(0,0,0,0.35)',
      },
    },
  },
  plugins: [],
};
