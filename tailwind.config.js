/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        ink: '#0b0f17',
        panel: '#121826',
        panel2: '#1a2236',
        line: '#26314d',
        accent: '#22c55e',
      },
      boxShadow: {
        sheet: '0 -12px 40px rgba(0,0,0,0.55)',
      },
    },
  },
  plugins: [],
};
