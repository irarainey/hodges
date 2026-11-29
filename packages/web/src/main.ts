import { createPinia } from "pinia";
import { createApp } from "vue";
import { createRouter, createWebHashHistory } from "vue-router";
import App from "./App.vue";
import { HttpApiClient } from "./api/http";
import { apiKey } from "./api/injection";
import { IpcApiClient } from "./api/ipc";
import "./style.css";

const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: "/", component: () => import("./pages/HomePage.vue") },
    { path: "/setup", component: () => import("./pages/SetupPage.vue") },
    { path: "/sign-in", redirect: "/setup" },
    {
      path: "/connection",
      redirect: { path: "/", query: { preferences: "accounts" } },
    },
    { path: "/:pathMatch(.*)*", redirect: "/" },
  ],
});

const api = window.desktopApi
  ? new IpcApiClient(window.desktopApi)
  : new HttpApiClient();
createApp(App)
  .provide(apiKey, api)
  .use(createPinia())
  .use(router)
  .mount("#app");
