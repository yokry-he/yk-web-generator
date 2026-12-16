declare global {
  interface Window {
    siteSettings?: { themes: { id: string; label: string }[] }
  }
}
export const themes = window.siteSettings?.themes ?? []
