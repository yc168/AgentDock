import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// 开发时把 /api 与 /ws 代理到桌面节点（npm run node），
// 手机访问 5173 也能直接配对，不需要额外填写节点地址。
const nodeTarget = process.env.CB_NODE_TARGET || 'http://127.0.0.1:8787'
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }

export default defineConfig({
  plugins: [react()],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  server: {
    port: 5173,
    host: '0.0.0.0',
    proxy: {
      '/api': { target: nodeTarget, changeOrigin: true },
      '/ws': { target: nodeTarget, changeOrigin: true, ws: true },
    },
  },
  preview: {
    port: 4173,
    host: '0.0.0.0',
  },
})
