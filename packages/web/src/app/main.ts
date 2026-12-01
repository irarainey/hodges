import { createPinia } from "pinia";
import { createApp } from "vue";
import { createRouter, createWebHashHistory } from "vue-router";
import { loggedWebClient, webActivity } from "../api/activity";
import { HttpApiClient } from "../api/http";
import { apiKey } from "../api/injection";
import { IpcApiClient } from "../api/ipc";
import App from "./App.vue";
import "../styles/index.css";

const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: "/", component: () => import("./HomePage.vue") },
    { path: "/setup", component: () => import("../repository/SetupPage.vue") },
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
  : loggedWebClient(new HttpApiClient());
const app = createApp(App);
const ready = webActivity("application");
app.config.errorHandler = (error) =>
  webActivity("application")("failed", undefined, error);
router.onError((error) =>
  webActivity("application")("failed", undefined, error),
);
router.afterEach((to, _from, failure) => {
  webActivity(to.path === "/setup" ? "openSetup" : "openWorkspace")(
    failure ? "cancelled" : "completed",
  );
});
app.provide(apiKey, api).use(createPinia()).use(router).mount("#app");
ready("completed");
