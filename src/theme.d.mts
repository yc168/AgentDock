export const THEME_KEY: string
export const THEMES: Array<{ id: string; label: string; desc: string }>
export const THEME_COLORS: Record<string, string>
export function normalizeTheme(value: unknown): string
export function themeById(value: unknown): { id: string; label: string; desc: string } | undefined
export function applyTheme(
  root:
    | {
        dataset?: { theme?: string }
        setAttribute?: (name: string, value: string) => void
        querySelector?: (selector: string) => { setAttribute: (name: string, value: string) => void } | null
      }
    | null
    | undefined,
  themeId: unknown,
): string
export function loadTheme(storage: { getItem?: (key: string) => string | null } | null | undefined): string
export function saveTheme(storage: { setItem?: (key: string, value: string) => void } | null | undefined, themeId: unknown): void
