#!/usr/bin/env node
/**
 * 一键打包 Android APK：
 *   1. 执行前端构建（tsc --noEmit && vite build），可用 --skip-web 跳过；
 *   2. 同步 dist/ 到 android/app/src/main/assets/www/；
 *   3. 调用本机 Android 工具链（JDK 17 + Gradle 8.7 + AGP 8.5.2 + SDK 34）执行 assembleRelease / assembleDebug；
 *   4. 把产物复制到 release/ 并输出体积与 SHA-256。
 *
 * 用法：
 *   node scripts/build-apk.mjs            # 签名 release 构建
 *   node scripts/build-apk.mjs --debug    # debug 构建（applicationId 带 .debug 后缀）
 *   node scripts/build-apk.mjs --skip-web # 复用已有 dist/
 * 可通过环境变量 JAVA_HOME / ANDROID_HOME / GRADLE_BIN 覆盖默认工具链路径。
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const androidDir = path.join(root, 'android')
const distDir = path.join(root, 'dist')
const wwwDir = path.join(androidDir, 'app', 'src', 'main', 'assets', 'www')
const isWin = process.platform === 'win32'
const args = new Set(process.argv.slice(2))
const debug = args.has('--debug')
const skipWeb = args.has('--skip-web')

const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
const version = pkg.version ?? '0.0.0'

function fail(message) {
  console.error(`\n[build-apk] ✗ ${message}`)
  process.exit(1)
}

function listDirs(parent) {
  if (!existsSync(parent)) return []
  return readdirSync(parent)
    .map((name) => path.join(parent, name))
    .filter((full) => statSync(full).isDirectory())
    .sort()
    .reverse()
}

function resolveJdk() {
  const candidates = [
    process.env.JAVA_HOME,
    ...listDirs('D:/WorkBuddy/_toolchain/jdk'),
    ...listDirs('C:/Program Files/Java'),
    ...listDirs('C:/Program Files/Eclipse Adoptium'),
  ].filter(Boolean)
  for (const dir of candidates) {
    const java = path.join(dir, 'bin', isWin ? 'java.exe' : 'java')
    if (existsSync(java)) return dir
  }
  return null
}

function resolveSdk() {
  const candidates = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    'D:/WorkBuddy/_toolchain/sdk',
    'C:/Android/Sdk',
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk') : null,
  ].filter(Boolean)
  for (const dir of candidates) {
    if (existsSync(path.join(dir, 'platforms')) && existsSync(path.join(dir, 'build-tools'))) return dir
  }
  return null
}

function resolveFromPath(names) {
  const dirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean)
  for (const dir of dirs) {
    for (const name of names) {
      const full = path.join(dir, name)
      if (existsSync(full)) return full
    }
  }
  return null
}

function resolveGradle() {
  const binName = isWin ? 'gradle.bat' : 'gradle'
  const candidates = [
    process.env.GRADLE_BIN,
    process.env.GRADLE_HOME ? path.join(process.env.GRADLE_HOME, 'bin', binName) : null,
    ...listDirs('D:/WorkBuddy/_toolchain/gradle').map((dir) => path.join(dir, 'bin', binName)),
    resolveFromPath([binName, 'gradle']),
  ].filter(Boolean)
  for (const bin of candidates) {
    if (existsSync(bin)) return bin
  }
  return null
}

function quoteArg(value) {
  return /[\s"&|<>^]/.test(value) ? `"${value.replace(/"/g, '\\"')}"` : value
}

function run(command, cmdArgs, options = {}) {
  let result
  if (isWin && /\.(cmd|bat)$/i.test(command)) {
    // Windows 下 .cmd/.bat 必须经 cmd.exe 执行；手动拼一行命令，避免 shell:true + args 的注入风险与弃用告警。
    const line = [quoteArg(command), ...cmdArgs.map(quoteArg)].join(' ')
    result = spawnSync('cmd.exe', ['/d', '/s', '/c', `"${line}"`], {
      stdio: 'inherit',
      windowsVerbatimArguments: true,
      ...options,
    })
  } else {
    result = spawnSync(command, cmdArgs, { stdio: 'inherit', ...options })
  }
  return result.status === 0
}

/* ------------------------------ 1. Web 构建 ------------------------------ */

if (!skipWeb) {
  console.log('\n[build-apk] 1/4 构建前端（tsc --noEmit && vite build）…')
  const ok = run(isWin ? 'npm.cmd' : 'npm', ['run', 'build'], { cwd: root })
  if (!ok) fail('前端构建失败，已中止打包')
} else {
  console.log('\n[build-apk] 1/4 跳过前端构建（--skip-web）')
}

if (!existsSync(path.join(distDir, 'index.html'))) fail('dist/index.html 不存在，请先执行 npm run build')

/* ------------------------------ 2. 同步资源 ------------------------------ */

console.log('[build-apk] 2/4 同步静态资源到 android/app/src/main/assets/www …')
rmSync(wwwDir, { recursive: true, force: true })
mkdirSync(wwwDir, { recursive: true })
cpSync(distDir, wwwDir, { recursive: true })

/* ------------------------------ 3. 定位工具链 ---------------------------- */

console.log('[build-apk] 3/4 定位 Android 工具链并执行 Gradle 构建 …')
const jdk = resolveJdk()
const sdk = resolveSdk()
const gradle = resolveGradle()
if (!jdk) fail('未找到 JDK 17：请设置 JAVA_HOME')
if (!sdk) fail('未找到 Android SDK：请设置 ANDROID_HOME（需包含 platforms 与 build-tools）')
if (!gradle) fail('未找到 Gradle：请设置 GRADLE_BIN 或把 gradle 加入 PATH')

console.log(`  JAVA_HOME  = ${jdk}`)
console.log(`  ANDROID    = ${sdk}`)
console.log(`  GRADLE     = ${gradle}`)

// 同步 local.properties，避免换机器后 SDK 路径失效。
writeFileSync(path.join(androidDir, 'local.properties'), `sdk.dir=${sdk.replace(/\\/g, '/')}\n`, 'utf8')

if (!args.has('--debug')) {
  const keystoreFile = path.join(androidDir, 'keystore', 'codebuddy-pocket.jks')
  if (!existsSync(keystoreFile)) {
    fail(
      '未找到签名密钥 android/keystore/codebuddy-pocket.jks。\n' +
        '  请用 JDK 的 keytool 生成（示例）：\n' +
        '  keytool -genkeypair -keystore android/keystore/codebuddy-pocket.jks -alias codebuddy-pocket ' +
        '-keyalg RSA -keysize 2048 -validity 10000 -storepass codebuddy2026 -keypass codebuddy2026 ' +
        '-dname "CN=AgentDock, OU=Prototype, O=AgentDock, L=Shanghai, C=CN"',
    )
  }
}

const env = {
  ...process.env,
  JAVA_HOME: jdk,
  ANDROID_HOME: sdk,
  ANDROID_SDK_ROOT: sdk,
  PATH: `${path.join(jdk, 'bin')}${path.delimiter}${path.join(sdk, 'platform-tools')}${path.delimiter}${process.env.PATH ?? ''}`,
}

const task = debug ? 'assembleDebug' : 'assembleRelease'
const gradleArgs = [task, '--console=plain', '--no-daemon']

// 先尝试离线（依赖都已在本机 Gradle 缓存里时最快、最稳）；失败再联网解析镜像源。
console.log(`\n  > gradle ${gradleArgs.join(' ')} --offline`)
let built = run(gradle, [...gradleArgs, '--offline'], { cwd: androidDir, env })
if (!built) {
  console.log('\n[build-apk] 离线构建未完成，改为联网解析依赖后重试 …\n')
  built = run(gradle, gradleArgs, { cwd: androidDir, env })
}
if (!built) fail('Gradle 构建失败，请查看上方日志')

/* ------------------------------ 4. 收集产物 ------------------------------ */

const apkSource = path.join(
  androidDir,
  'app',
  'build',
  'outputs',
  'apk',
  debug ? 'debug' : 'release',
  debug ? 'app-debug.apk' : 'app-release.apk',
)
if (!existsSync(apkSource)) fail(`未找到构建产物：${apkSource}`)

const releaseDir = path.join(root, 'release')
mkdirSync(releaseDir, { recursive: true })
const apkName = debug ? `AgentDock-v${version}-debug.apk` : `AgentDock-v${version}.apk`
const apkTarget = path.join(releaseDir, apkName)
cpSync(apkSource, apkTarget)

const bytes = statSync(apkTarget).size
const sha256 = createHash('sha256').update(readFileSync(apkTarget)).digest('hex')

console.log('\n[build-apk] 4/4 打包完成 ✓')
console.log(`  产物   : ${apkTarget}`)
console.log(`  体积   : ${(bytes / 1024 / 1024).toFixed(2)} MB (${bytes} bytes)`)
console.log(`  SHA256 : ${sha256}`)
console.log(`  变体   : ${debug ? 'debug（applicationId: dev.codebuddy.pocket.debug）' : `release（已签名，applicationId: dev.codebuddy.pocket）`}`)
console.log('  安装   : adb install -r "' + apkTarget + '"')
