import IconImage from '@arco-design/web-vue/es/icon/icon-image'
import IconApps from '@arco-design/web-vue/es/icon/icon-apps'
import IconUser from '@arco-design/web-vue/es/icon/icon-user'
import IconEmail from '@arco-design/web-vue/es/icon/icon-email'
import { i18n } from '../../../i18n'

export const label = (key: string) => i18n.global.t('v2.' + key)
export const icons = { hero: IconImage, works: IconApps, about: IconUser, contact: IconEmail }
export const themes = { forest: '#1a3229', ink: '#191a1e', clay: '#753729', blue: '#183d7d' }
