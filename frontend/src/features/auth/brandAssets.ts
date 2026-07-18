export type LoginVisualID = 'login-studio' | 'login-canvas' | 'login-botanical'

export interface BuiltInLoginVisual {
  id: LoginVisualID
  labelKey: 'loginVisualStudio' | 'loginVisualCanvas' | 'loginVisualBotanical'
  descriptionKey: 'loginVisualStudioDescription' | 'loginVisualCanvasDescription' | 'loginVisualBotanicalDescription'
  width: 1536
  height: 1024
  focus: { x: number; y: number }
  sources: { webp: string; jpeg: string }
  fallback: string
}

function responsiveSource(id: LoginVisualID, extension: 'webp' | 'jpg') {
  return [640, 1024, 1536]
    .map((width) => `/auth-brand/v1/${id}-${width}.${extension} ${width}w`)
    .join(', ')
}

export const builtInLoginVisuals: readonly BuiltInLoginVisual[] = Object.freeze([
  {
    id: 'login-studio',
    labelKey: 'loginVisualStudio',
    descriptionKey: 'loginVisualStudioDescription',
    width: 1536,
    height: 1024,
    focus: { x: 0.52, y: 0.46 },
    sources: { webp: responsiveSource('login-studio', 'webp'), jpeg: responsiveSource('login-studio', 'jpg') },
    fallback: '/auth-brand/v1/login-studio-1536.jpg',
  },
  {
    id: 'login-canvas',
    labelKey: 'loginVisualCanvas',
    descriptionKey: 'loginVisualCanvasDescription',
    width: 1536,
    height: 1024,
    focus: { x: 0.48, y: 0.5 },
    sources: { webp: responsiveSource('login-canvas', 'webp'), jpeg: responsiveSource('login-canvas', 'jpg') },
    fallback: '/auth-brand/v1/login-canvas-1536.jpg',
  },
  {
    id: 'login-botanical',
    labelKey: 'loginVisualBotanical',
    descriptionKey: 'loginVisualBotanicalDescription',
    width: 1536,
    height: 1024,
    focus: { x: 0.58, y: 0.48 },
    sources: { webp: responsiveSource('login-botanical', 'webp'), jpeg: responsiveSource('login-botanical', 'jpg') },
    fallback: '/auth-brand/v1/login-botanical-1536.jpg',
  },
])
