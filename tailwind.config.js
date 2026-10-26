/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/renderer/index.html', './src/renderer/src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: { 950: '#0d0f14', 900: '#13161d', 850: '#181c25', 800: '#1e2330', 700: '#2a3142', 600: '#3a4358', 400: '#8791a8', 200: '#c9cfdc' },
        accent: { DEFAULT: '#7c5cff', soft: '#9b85ff' }
      },
      fontFamily: { sans: ['"Segoe UI Variable"', '"Segoe UI"', 'system-ui', 'sans-serif'] }
    }
  },
  plugins: []
}
