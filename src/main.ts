// ⚠️ URL polyfill **不在这里**注入：实测独立模块在鸿蒙产物里会被摇掉
// （uni-app 的构建链会重排 main.ts 的 import，副作用模块不保证求值）。
// 真正的注入点是 vite.config.ts 的 build.rollupOptions.output.banner ——
// 逻辑层产物是单文件 IIFE，banner 必然早于所有模块代码执行。
// 背景与证据见 vite.config.ts 的 URL_POLYFILL_BANNER 注释。
import { createSSRApp } from "vue";
import { createPinia } from "pinia";
import App from "./App.vue";
import { i18n } from "./locale";

export function createApp() {
  const app = createSSRApp(App);
  app.use(createPinia());
  app.use(i18n);
  // App 端没有微信的转发/朋友圈钩子，分发能力统一由 src/utils/share.ts 封装
  return { app };
}
