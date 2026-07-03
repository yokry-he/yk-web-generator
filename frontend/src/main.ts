import { createApp } from "vue";
import { createVuetify } from "vuetify";
import App from "./App.vue";
import { i18n } from "./i18n";
import { router } from "./router";
import "./styles.css";
import "./naive-ui-cus.css";

const app = createApp(App);
const vuetify = createVuetify();

app.use(vuetify);
app.use(i18n);
app.use(router);

if (import.meta.env.DEV) {
  app.config.performance = true;
}

app.config.errorHandler = (error, _instance, info) => {
  console.error(`Vue error [${info}]`, error);
};

app.mount("#app");
