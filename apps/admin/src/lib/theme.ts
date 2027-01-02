export const themeStorageKey = 'nestscout-admin-theme';

export const initialThemeScript = `try {
  const theme = localStorage.getItem('${themeStorageKey}');
  if (theme === 'light' || theme === 'dark') document.documentElement.classList.add(theme);
} catch {}`;
