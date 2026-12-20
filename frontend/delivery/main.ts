import { createApp } from 'vue'
import Site from './visitor/Site.vue'
import { validateDesign } from './designer/engine'
import type { DesignDoc } from './designer/model'
import raw from './site.json?raw'

try {
  const site = JSON.parse(raw) as { name: string; design: DesignDoc; builtins: string[] }
  validateDesign(site.design)
  createApp(Site, { site }).mount('#site')
} catch (error) {
  document.getElementById('site')!.textContent = '页面配置无效，请联系站点管理员。'
  throw error
}
