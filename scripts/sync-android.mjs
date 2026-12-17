#!/usr/bin/env node
/**
 * 把 Vite 构建产物 dist/ 同步到 Android 壳的 assets/www/。
 * 原生壳通过 https://appassets.androidplatform.net/ 虚拟域名直接读取这些静态文件。
 */
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dist = path.join(root, 'dist')
const target = path.join(root, 'android', 'app', 'src', 'main', 'assets', 'www')

function walk(dir) {
  let files = 0
  let bytes = 0
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry)
    const stat = statSync(full)
    if (stat.isDirectory()) {
      const sub = walk(full)
      files += sub.files
      bytes += sub.bytes
    } else {
      files += 1
      bytes += stat.size
    }
  }
  return { files, bytes }
}

if (!existsSync(path.join(dist, 'index.html'))) {
  console.error('[sync-android] 未找到 dist/index.html，请先执行 npm run build')
  process.exit(1)
}

rmSync(target, { recursive: true, force: true })
mkdirSync(target, { recursive: true })
cpSync(dist, target, { recursive: true })

const { files, bytes } = walk(target)
console.log(`[sync-android] 已同步 ${files} 个文件（${(bytes / 1024 / 1024).toFixed(2)} MB）→ android/app/src/main/assets/www`)
