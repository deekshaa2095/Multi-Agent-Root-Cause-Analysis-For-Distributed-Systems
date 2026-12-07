/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: { sans: ['Inter', 'system-ui', 'sans-serif'] },
      colors: {
        rca: {
          blue:       '#3B82F6',
          blueLight:  '#EFF6FF',
          blueMid:    '#DBEAFE',
          green:      '#16A34A',
          greenLight: '#F0FDF4',
          greenMid:   '#DCFCE7',
          red:        '#DC2626',
          redLight:   '#FEF2F2',
          redMid:     '#FEE2E2',
          yellow:     '#D97706',
          yellowLight:'#FFFBEB',
          yellowMid:  '#FEF3C7',
          purple:     '#7C3AED',
          purpleLight:'#FAF5FF',
          purpleMid:  '#EDE9FE',
          slate:      '#6B7280',
          border:     '#E5E7EB',
        },
      },
      animation: {
        'pulse-slow': 'pulse 3s cubic-bezier(0.4, 0, 0.6, 1) infinite',
        'fade-in':    'fadeIn 0.4s ease-out',
        'slide-up':   'slideUp 0.4s ease-out',
      },
      keyframes: {
        fadeIn:  { from: { opacity: '0' }, to: { opacity: '1' } },
        slideUp: { from: { opacity: '0', transform: 'translateY(12px)' }, to: { opacity: '1', transform: 'translateY(0)' } },
      },
    },
  },
  plugins: [],
};
