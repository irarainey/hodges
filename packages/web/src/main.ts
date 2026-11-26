import { displayName } from "@workspace/core/contracts";
import { createPinia } from "pinia";
import { createApp } from "vue";
import { createRouter, createWebHashHistory } from "vue-router";
import App from "./App.vue";
import { HttpApiClient } from "./api/http";
import { apiKey } from "./api/injection";
import { IpcApiClient } from "./api/ipc";
import HomePage from "./pages/HomePage.vue";
import SetupPage from "./pages/SetupPage.vue";
import "./style.css";

const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: "/", component: HomePage },
    { path: "/setup", component: SetupPage },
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
document.title = displayName;
createApp(App)
  .provide(apiKey, api)
  .use(createPinia())
  .use(router)
  .mount("#app");
