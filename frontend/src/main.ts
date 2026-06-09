import { createApp } from 'vue'
import App from './App.vue'
import './styles.css'

const app = createApp(App)

if (import.meta.env.DEV) {
  app.config.performance = true
}

app.config.errorHandler = (error, _instance, info) => {
  console.error(`Vue error [${info}]`, error)
}

app.mount('#app')
