import { createApp } from 'vue'
import App from './App.vue'
import { router } from './router/index.ts'
import './styles.css'
// 在 styles.css 之后引入生成器主题 token：生成项目时该文件携带所选主题，
// 独立开发模板时则是仓库内的默认占位值。
import './theme/generated-tokens.css'

createApp(App).use(router).mount('#app')
