#!/usr/bin/env node
// dsh-feiyu-moodread · 装/更新脚本（**默认 dry-run**，`--apply` 才真写）
//
// 干四件事（照 `plugin-deploy` 技能第 3 节的实体路线，与 dsh-feiyu-shape 的 install.mjs 同款）：
//   ① 把源码实体复制到 `<profile>\node_modules\dsh-feiyu-moodread\`（不用 link，别跑 pnpm）
//   ② `<profile>\package.json` 的 `dependencies` 加 `"dsh-feiyu-moodread": "0.0.0-local"`
//   ③ 同文件 `dsh.profile.bundles` 追加 `"dsh-feiyu-moodread"`（**必须**：包声明了 dsh.bundle 才能进 bundles）
//   ④ `<profile>\node_modules\.package-map.json`：`packages["."].dependencies` + 顶层 `{ url: "./dsh-feiyu-moodread" }`
//
// 硬约束：
//   · 两个 JSON **必须无 BOM**（BOM ⇒ dsh 起不来）；
//   · 每份写前先备份（`--backup <目录>` 给了就备份到那儿；不给就就近备份成 `<文件>.bak-<时间戳>`）；
//   · 写前写后各算 sha256 并打印，便于报告取证；
//   · **不重启 dsh、不碰进程、不碰心情插件**（服务端 lib 进内存 ⇒ 生效要重启，那走 P0 闸门 + 主人择时）。
//
// 用法：
//   node install.mjs                                  # dry-run 看生产 profile 会怎么变
//   node install.mjs --target "<测试实例 .dsh>/profiles/web" --apply
//   node install.mjs --apply --backup "<备份目录>"
// 退出码：0 成功/dry-run · 1 失败 · 2 用法错

import { readFileSync, writeFileSync, mkdirSync, copyFileSync, readdirSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { homedir, tmpdir } from 'node:os'
import { join, dirname, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const PKG = 'dsh-feiyu-moodread'
const PKG_VERSION = '0.0.0-local'
const argv = process.argv.slice(2)
const has = (f) => argv.includes(f)
const val = (f, d) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : d }

const SRC = dirname(fileURLToPath(import.meta.url))
const FILES = ['package.json', 'cordis.patch.yml', 'README.md', 'toggle.mjs', join('lib', 'index.js')]

const HELP = `dsh-feiyu-moodread 安装器（默认 dry-run）

  --target <profile 目录>   缺省 = ${join(homedir(), '.dsh', 'profiles', 'web')}
  --apply                  真写（缺省只预览）
  --backup <目录>           把改动前的两个 JSON + 旧插件目录备份到这儿
  --manifest <path>        写一份回滚 manifest（给 restore.mjs 用）
  --json                   机读输出

装完**必须重启 dsh 才生效**（服务端 lib 进内存）；重启走 P0 闸门 + 主人择时 —— 本脚本绝不重启。`

const sha256 = (p) => createHash('sha256').update(readFileSync(p)).digest('hex')
const hasBom = (p) => { const b = readFileSync(p).subarray(0, 3); return b.length === 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf }
const ts = () => new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)

function readJson(path, label) {
  const raw = readFileSync(path, 'utf8')
  try { return { path, label, raw, json: JSON.parse(raw), bom: hasBom(path), sha: sha256(path) } } catch (e) {
    throw new Error(label + ' 不是合法 JSON（' + path + '）：' + e.message)
  }
}

function writeJson(path, obj, label, backupDir) {
  const before = sha256(path)
  let backupPath = ''
  if (backupDir) {
    mkdirSync(backupDir, { recursive: true })
    backupPath = join(backupDir, label + '.before-' + ts() + '.json')
    copyFileSync(path, backupPath)
    if (sha256(backupPath) !== before) throw new Error('备份校验失败（备份件与原件 sha 不一致）：' + backupPath)
  }
  const text = JSON.stringify(obj, null, 2) + '\n'
  writeFileSync(path, text, 'utf8')   // node writeFileSync utf8 = **无 BOM**
  const after = sha256(path)
  // 写完立刻复核：合法 JSON + 无 BOM
  JSON.parse(readFileSync(path, 'utf8'))
  if (hasBom(path)) throw new Error('写完带上了 BOM：' + path)
  return { before, after, backupPath }
}

function copyTree(src, dest, list) {
  mkdirSync(dest, { recursive: true })
  for (const rel of list) {
    const s = join(src, rel)
    const d = join(dest, rel)
    mkdirSync(dirname(d), { recursive: true })
    copyFileSync(s, d)
  }
}

const out = { ok: false, apply: has('--apply'), target: val('--target', join(homedir(), '.dsh', 'profiles', 'web')), steps: [], errors: [] }
const BACKUP = val('--backup', '')

try {
  if (has('--help') || has('-h')) { console.log(HELP); process.exitCode = 0 }
  else {
    const target = out.target
    const pkgPath = join(target, 'package.json')
    const mapPath = join(target, 'node_modules', '.package-map.json')
    if (!existsSync(pkgPath)) throw new Error('目标 profile 没有 package.json：' + pkgPath)
    if (!existsSync(mapPath)) throw new Error('目标 profile 没有 node_modules/.package-map.json：' + mapPath)

    const srcPkg = JSON.parse(readFileSync(join(SRC, 'package.json'), 'utf8'))
    if (srcPkg.name !== PKG) throw new Error('源码 package.json 的 name 不是 ' + PKG)
    if (!srcPkg.dsh || !srcPkg.dsh.bundle || !srcPkg.dsh.bundle.patch) throw new Error('源码 package.json 缺 dsh.bundle.patch（进不了 bundles）')
    for (const rel of FILES) if (!existsSync(join(SRC, rel))) throw new Error('源码缺文件：' + rel)

    const pkg = readJson(pkgPath, 'profile-package')
    const map = readJson(mapPath, 'package-map')

    console.log('目标 profile：' + target)
    console.log('  profile package.json sha256 = ' + pkg.sha + (pkg.bom ? ' ⚠️ 带 BOM' : '（无 BOM）'))
    console.log('  .package-map.json  sha256 = ' + map.sha + (map.bom ? ' ⚠️ 带 BOM' : '（无 BOM）'))

    // ① 插件目录
    const destDir = join(target, 'node_modules', PKG)
    const destFiles = FILES.map((rel) => ({
      rel,
      exists: existsSync(join(destDir, rel)),
      same: existsSync(join(destDir, rel)) ? sha256(join(SRC, rel)) === sha256(join(destDir, rel)) : false,
      sha: sha256(join(SRC, rel)),
    }))
    out.steps.push({ step: 'copy', dest: destDir, files: destFiles })

    // ② dependencies
    pkg.json.dependencies = pkg.json.dependencies || {}
    const depBefore = pkg.json.dependencies[PKG]
    pkg.json.dependencies[PKG] = PKG_VERSION
    out.steps.push({ step: 'deps', before: depBefore === undefined ? '(无)' : depBefore, after: PKG_VERSION })

    // ③ bundles
    const prof = pkg.json.dsh && pkg.json.dsh.profile
    if (!prof || !Array.isArray(prof.bundles)) throw new Error('profile package.json 里没有 dsh.profile.bundles 数组')
    const hadBundle = prof.bundles.includes(PKG)
    if (!hadBundle) prof.bundles.push(PKG)
    out.steps.push({ step: 'bundles', before: hadBundle ? '已有' : '(无)', after: PKG, order: prof.bundles.length })

    // ④ package-map
    map.json.packages = map.json.packages || {}
    map.json.packages['.'] = map.json.packages['.'] || {}
    map.json.packages['.'].dependencies = map.json.packages['.'].dependencies || {}
    const mapDepBefore = map.json.packages['.'].dependencies[PKG]
    map.json.packages['.'].dependencies[PKG] = PKG
    const topBefore = map.json.packages[PKG] ? '已有' : '(无)'
    map.json.packages[PKG] = { url: './' + PKG, dependencies: {} }
    out.steps.push({ step: 'package-map', depsBefore: mapDepBefore === undefined ? '(无)' : mapDepBefore, topBefore, topAfter: { url: './' + PKG } })

    for (const s of out.steps) console.log('  计划：' + JSON.stringify(s))

    if (!out.apply) {
      out.ok = true
      out.dryRun = true
      console.log('\n（dry-run：什么都没写；加 --apply 真装）')
    } else {
      // ⚠️ **老目录要先判存在、先备份，再复制**（形态插件那张卡踩过：先复制再备份 ⇒
      //    "改前"其实是刚复制进去的新件，回滚器会以为"装之前就有" ⇒ 该删的删不掉）。
      const hadOld = existsSync(destDir)
      let oldDir = ''
      if (BACKUP) {
        mkdirSync(BACKUP, { recursive: true })
        copyFileSync(pkgPath, join(BACKUP, 'profile-package.json.before-' + ts()))
        copyFileSync(mapPath, join(BACKUP, 'package-map.json.before-' + ts()))
        // 旧插件目录（若**装之前**就有）也备一份，回滚才有"改前"可退
        if (hadOld) {
          oldDir = join(BACKUP, 'old-plugin-' + ts())
          const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)])
          for (const abs of walk(destDir)) {
            const rel = relative(destDir, abs)
            mkdirSync(dirname(join(oldDir, rel)), { recursive: true })
            copyFileSync(abs, join(oldDir, rel))
          }
        }
        out.backup = BACKUP
        console.log('  备份 → ' + BACKUP + (hadOld ? '（含旧插件目录）' : '（插件目录装前不存在）'))
      }
      copyTree(SRC, destDir, FILES)
      out.copied = FILES.map((rel) => ({ rel, sha: sha256(join(destDir, rel)) }))
      // 没给 --backup 时把"改前"落到系统临时目录（**绝不往 profile 里塞东西**），并打印路径
      const bakDir = BACKUP || join(tmpdir(), 'feiyu-moodread-bak-' + ts())
      if (!BACKUP) console.log('  （未指定 --backup ⇒ 改前备份落到 ' + bakDir + '）')
      const pkgSha = writeJson(pkgPath, pkg.json, 'profile-package', bakDir)
      const mapSha = writeJson(mapPath, map.json, 'package-map', bakDir)
      out.verify = {
        'profile-package.json': { before: pkgSha.before, after: pkgSha.after, bom: hasBom(pkgPath) },
        '.package-map.json': { before: mapSha.before, after: mapSha.after, bom: hasBom(mapPath) },
        pluginFiles: Object.fromEntries(FILES.map((rel) => [rel, sha256(join(destDir, rel))])),
      }
      out.ok = true
      console.log('\n✅ 已装（**未重启 dsh** ⇒ 还没生效）')
      console.log('  profile package.json: ' + pkgSha.before.slice(0, 12) + ' → ' + pkgSha.after.slice(0, 12))
      console.log('  .package-map.json  : ' + mapSha.before.slice(0, 12) + ' → ' + mapSha.after.slice(0, 12))
      for (const [rel, sha] of Object.entries(out.verify.pluginFiles)) console.log('  ' + rel + '   sha=' + sha.slice(0, 12))

      // 给回滚器留一份 manifest（多态守卫靠它：beforeSha / afterSha / 插件文件清单）
      const manifestPath = val('--manifest', '')
      if (manifestPath) {
        const dir = dirname(manifestPath)
        mkdirSync(dir, { recursive: true })
        // 旧插件目录（**装之前**就存在才记；否则回滚器应当整目录撤掉）
        const oldFiles = {}
        if (oldDir && existsSync(oldDir)) {
          const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)])
          for (const abs of walk(oldDir)) oldFiles[relative(oldDir, abs).split('\\').join('/')] = sha256(abs)
        }
        const manifest = {
          createdAt: new Date().toISOString(),
          card: 'dsh-feiyu-moodread v0.1.1（情绪读数外挂注入器）',
          profileDir: target,
          pluginDir: destDir,
          pluginFiles: out.verify.pluginFiles,
          oldPluginDir: oldDir ? relative(dir, oldDir).split('\\').join('/') : '',
          oldPluginFiles: oldFiles,
          targets: [
            { path: pkgPath, label: 'profile-package.json', beforeSha: pkgSha.before, afterSha: pkgSha.after, backup: pkgSha.backupPath },
            { path: mapPath, label: 'package-map.json', beforeSha: mapSha.before, afterSha: mapSha.after, backup: mapSha.backupPath },
          ],
          warning: '本 manifest 走**行级/文件级**校验：任一 before/after sha 都不符 ⇒ 回滚器整份拒动（说明被第三方改过）。',
        }
        writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8')
        console.log('  manifest → ' + manifestPath)
      }

      console.log('\n下一步：重启 dsh（P0 闸门 `request-restart.mjs` + 主人择时）后才生效。')
    }
  }
} catch (e) {
  out.errors.push(String((e && e.message) || e))
  console.error('✗ ' + out.errors[out.errors.length - 1])
  process.exitCode = 1
}

if (has('--json')) console.log(JSON.stringify(out, null, 2))
