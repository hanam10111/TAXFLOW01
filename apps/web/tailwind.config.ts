import type { Config } from 'tailwindcss';
export default {
  darkMode: 'class',
  content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}', './lib/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        border: 'hsl(var(--border))', background: 'hsl(var(--background))', foreground: 'hsl(var(--foreground))',
        muted: { DEFAULT: 'hsl(var(--muted))', foreground: 'hsl(var(--muted-foreground))' },
        card: 'hsl(var(--card))', primary: { DEFAULT: 'hsl(var(--primary))', foreground: 'hsl(var(--primary-foreground))' },
        danger: 'hsl(var(--danger))', success: 'hsl(var(--success))', warn: 'hsl(var(--warn))',
      },
      borderRadius: { lg: '0.6rem', md: '0.45rem' },
    },
  },
  plugins: [],
} satisfies Config;
