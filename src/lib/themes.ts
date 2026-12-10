// Add a theme here and its color overrides in styles/global.css.
export const themes = [
  { id: 'light', label: '라이트' },
  { id: 'dark', label: '다크' },
  { id: 'black', label: '블랙' },
  { id: 'ink', label: '잉크' },
  { id: 'sepia', label: '세피아' },
] as const;

export type Theme = typeof themes[number]['id'];

export function normalizeTheme(value: string | null | undefined): Theme {
  return themes.find((theme) => theme.id === value)?.id ?? 'light';
}
