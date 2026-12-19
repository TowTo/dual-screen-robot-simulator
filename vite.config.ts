import { defineConfig } from 'vite'

import { sharedViteConfig } from './vite.shared'

/**
 * 双屏机械手仿真器 · 浏览器本地开发与构建配置
 *
 * dev：`npm run dev` 启动 Vite（监听局域网地址，方便手机直接打开同一个页面）。
 * build：输出到 `dist/client/web`，`npm run lan` 会用同目录起一个只做配对的信令服务。
 */
export default defineConfig({
  ...sharedViteConfig,
  define: { 'import.meta.env.VITE_APP_TARGET': JSON.stringify('native') },
  server: {
    host: true,
    port: 5173,
  },
  preview: {
    host: true,
    port: 4173,
  },
  build: {
    ...(sharedViteConfig.build ?? {}),
    outDir: 'dist/client/web',
    emptyOutDir: true,
  },
})
