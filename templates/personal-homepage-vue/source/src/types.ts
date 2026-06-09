import type { Project, SocialLink, TimelineItem, Writing } from './data/profileContent'

export type ThemeMode = 'light' | 'dark'

export interface Profile {
  name: string
  role: string
  location: string
  headline: string
  intro: string
  email: string
  availability: string
  socials: SocialLink[]
}

export interface Snapshot {
  focus: string
  shipping: string
  reading: string
  note: string
}

export type { Project, TimelineItem, Writing }
