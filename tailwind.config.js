/** @type {import('tailwindcss').Config} */
// ClipNShip design tokens. Neutrals carry a faint olive cast so the acid accent sits in them
// naturally instead of floating on blue-grey. Colour is reserved for meaning: acid = action /
// selection / playhead, sand = text track, teal = audio, danger / warn = state.
module.exports = {
  content: ['./src/renderer/index.html', './src/renderer/src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        base: {
          975: '#070706',
          950: '#0B0B0A',
          900: '#111110',
          850: '#161614',
          800: '#1C1C19',
          750: '#23231F',
          700: '#2C2C27',
          600: '#3A3A34',
          line: '#21211E'
        },
        fg: { 100: '#F2F2EA', 200: '#D4D4CB', 300: '#B0B0A6', 500: '#7A7A71', 600: '#57574F' },
        acid: { DEFAULT: '#C8F53C', hi: '#D9FF6B', ink: '#0F1404' },
        sand: '#E2B868',
        teal: '#4CC2A6',
        clip: '#252A2F',
        danger: '#FF5D4A',
        warn: '#F2B33D'
      },
      fontFamily: {
        sans: ['"Geist Variable"', '"Segoe UI Variable"', 'system-ui', 'sans-serif'],
        mono: ['"Geist Mono Variable"', 'ui-monospace', 'Consolas', 'monospace']
      },
      fontSize: {
        '2xs': ['10px', '14px'],
        xs: ['11.5px', '16px'],
        sm: ['12.5px', '18px'],
        base: ['13.5px', '20px']
      },
      borderRadius: { DEFAULT: '6px', md: '7px', lg: '10px', xl: '14px' },
      boxShadow: {
        pop: '0 1px 0 rgba(255,255,255,0.04) inset, 0 24px 64px -12px rgba(0,0,0,0.7), 0 0 0 1px rgba(0,0,0,0.6)',
        lift: '0 8px 24px -8px rgba(0,0,0,0.6)'
      },
      keyframes: {
        'pop-in': { from: { opacity: 0, transform: 'translateY(6px) scale(0.985)' }, to: { opacity: 1, transform: 'none' } },
        'fade-in': { from: { opacity: 0 }, to: { opacity: 1 } }
      },
      animation: {
        'pop-in': 'pop-in 160ms cubic-bezier(0.2, 0.8, 0.2, 1)',
        'fade-in': 'fade-in 140ms ease-out'
      }
    }
  },
  plugins: []
}
