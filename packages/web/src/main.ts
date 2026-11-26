import { displayName } from "@workspace/core/contracts";
import { createPinia } from "pinia";
import { createApp } from "vue";
import { createRouter, createWebHashHistory } from "vue-router";
import App from "./App.vue";
import { HttpApiClient } from "./api/http";
import { apiKey } from "./api/injection";
import { IpcApiClient } from "./api/ipc";
import ConnectionPage from "./pages/ConnectionPage.vue";
import SignInPage from "./pages/SignInPage.vue";
import "./style.css";

const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: "/", component: ConnectionPage },
    { path: "/sign-in", component: SignInPage },
    { path: "/:pathMatch(.*)*", redirect: "/" },
  ],
});

const api = window.desktopApi
  ? new IpcApiClient(window.desktopApi)
  : new HttpApiClient();
document.title = displayName;
createApp(App)
  .provide(apiKey, api)
  .use(createPinia())
  .use(router)
  .mount("#app");
