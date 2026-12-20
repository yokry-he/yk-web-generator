import hero from './assets/hero.webp'
import cabin from './assets/cabin.webp'
import museum from './assets/museum.webp'

export const samples = { hero, cabin, museum }
export function imageUrl(key: string) {
  if (Object.hasOwn(samples, key)) return samples[key as keyof typeof samples]
  return /^data:image\/(?:png|webp|jpeg);base64,/.test(key) ? key : ''
}

export function readData(file: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}
