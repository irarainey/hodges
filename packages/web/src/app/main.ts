import { createPinia } from "pinia";
import { createApp } from "vue";
import { createRouter, createWebHashHistory } from "vue-router";
import { loggedWebClient, webActivity } from "../api/activity";
import { HttpApiClient } from "../api/http";
import { apiKey } from "../api/injection";
import { IpcApiClient } from "../api/ipc";
import { loadDesktopDiagnostics } from "../preferences/diagnostic-settings";
import App from "./App.vue";
import {
  listenForInterfaceErrors,
  recordInterfaceError,
} from "./interface-errors";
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

const api = loggedWebClient(
  window.desktopApi ? new IpcApiClient(window.desktopApi) : new HttpApiClient(),
);
const app = createApp(App);
listenForInterfaceErrors(window);
app.config.errorHandler = recordInterfaceError;
router.onError(recordInterfaceError);
router.afterEach((to, _from, failure) => {
  webActivity(to.path === "/setup" ? "openSetup" : "openWorkspace")(
    failure ? "cancelled" : "completed",
  );
});
async function start() {
  if (window.desktopApi) {
    try {
      await loadDesktopDiagnostics(window.desktopApi);
    } catch {
      // Preferences reports a read failure. Diagnostics must never block use of the app.
      webActivity.setSink();
    }
  }
  const ready = webActivity("application");
  app.provide(apiKey, api).use(createPinia()).use(router).mount("#app");
  ready("completed");
}
void start();
