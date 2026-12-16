import { createApp } from "vue";
import { createVuetify } from "vuetify";
import App from "./App.vue";
import { bootstrapI18nLanguage, i18n } from "./i18n";
import { router } from "./router";
import { authSession } from './features/auth/session'
import "./styles.css";
import "./studio.css";
import "./features/appearance/workbench-skins.css";
import "./layouts/workbench-layout.css";

const app = createApp(App);
const vuetify = createVuetify();

bootstrapI18nLanguage(window.localStorage, document);

app.use(vuetify);
app.use(i18n);
if (import.meta.env.DEV) {
  app.config.performance = true;
}

app.config.errorHandler = (error, _instance, info) => {
  console.error(`Vue error [${info}]`, error);
};

async function bootstrapApplication() {
  try {
    await authSession.migrateLegacySession(window.localStorage)
  } catch {
    // The compatibility credential is intentionally never restored. The
    // route guard performs a normal Cookie session restore next.
  }
  app.use(router)
  await router.isReady()
  app.mount('#app')
}

void bootstrapApplication()
