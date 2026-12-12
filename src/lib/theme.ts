const KEY = 'mdo:theme'
// Mantenha em sincronia com o script inline de index.html.
export const THEME_COLOR = { dark: '#0a0a0a', light: '#fafafa' } as const
export const isDark = () => document.documentElement.classList.contains('dark')

export function toggleTheme(): boolean {
  const dark = !isDark()
  document.documentElement.classList.toggle('dark', dark)
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? THEME_COLOR.dark : THEME_COLOR.light)
  try {
    localStorage.setItem(KEY, dark ? 'dark' : 'light')
  } catch {
    /* ignore */
  }
  return dark
}

export const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
