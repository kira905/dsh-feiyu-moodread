#!/usr/bin/env node
// dsh-feiyu-moodread · 开关（**默认 dry-run**，`--apply` 才真写）
//
// 只改 `<DSH_HOME>\feiyu-moodread\config.json` 的 `enabled` —— 一行代码都不动、
// 不碰 dsh 进程、不碰心情插件。config 按 mtime 热读 ⇒ **下一轮就生效，零重启**。
//
// 用法：
//   node toggle.mjs                # dry-run：看"取反"会变成什么
//   node toggle.mjs --off          # dry-run：看关掉会变成什么
//   node toggle.mjs --on           # dry-run：看打开会变成什么
//   node toggle.mjs --off --apply  # 真关
//   node toggle.mjs --apply        # 真取反
//
// 幂等：已经是目标值 ⇒ 不写文件，只打印「已经是 X（幂等，未改）」。
// 退出码：0 成功（含幂等/dry-run）· 1 写失败 · 2 用法错

import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync, copyFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const CFG_ROOT = process.env.DSH_HOME || join(homedir(), '.dsh')
const STORE_DIR = join(CFG_ROOT, 'feiyu-moodread')
const CONFIG_PATH = join(STORE_DIR, 'config.json')

const argv = process.argv.slice(2)
const has = (f) => argv.includes(f)

// 缺省与 lib/index.js 的 DEFAULTS 对齐（这里不 import，免得把插件模块拉起来）
// ⚠️ 不写 `rulesText`：缺键 ⇒ 插件用那段缺省映射表；写空串 = 故意关静态段，别在这误伤
const DEFAULTS = {
  enabled: true,
  workspaces: ['--D-DSH-chat--'],
  sessions: [],
  minConfidence: 60,
  reportStep: 3,
}

function readRaw() {
  if (!existsSync(CONFIG_PATH)) return { json: null, why: '配置不存在（会按缺省写出一份）' }
  try {
    return { json: JSON.parse(readFileSync(CONFIG_PATH, 'utf8')), why: '' }
  } catch (e) {
    return { json: null, why: '配置是坏 JSON（' + ((e && e.message) || e) + '）' }
  }
}

function main() {
  if (has('--help') || has('-h')) {
    console.log('用法：node toggle.mjs [--on|--off] [--apply]\n默认 dry-run；不带 --on/--off 就是取反；幂等。')
    return
  }
  if (has('--on') && has('--off')) {
    console.error('✗ --on 与 --off 不能同时给')
    process.exitCode = 2
    return
  }
  const { json, why } = readRaw()
  const cur = json && typeof json.enabled === 'boolean' ? json.enabled : DEFAULTS.enabled
  const want = has('--on') ? true : has('--off') ? false : !cur
  const apply = has('--apply')

  console.log('配置：' + CONFIG_PATH + (why ? '（' + why + '）' : ''))
  console.log('当前 enabled = ' + cur)
  console.log('目标 enabled = ' + want)

  if (cur === want && json) {
    console.log('✅ 已经是 ' + want + '（幂等，未改）')
    return
  }

  // 拼新配置：保留用户已有字段，只动 enabled；缺文件 ⇒ 从缺省补
  const next = { ...DEFAULTS, ...(json && typeof json === 'object' && !Array.isArray(json) ? json : {}), enabled: want }
  const text = JSON.stringify(next, null, 2) + '\n'

  if (!apply) {
    console.log('（dry-run：会写 enabled=' + want + '；加 --apply 真写）')
    return
  }

  // 写前备份（坏 JSON 那份也留着，别吞）
  try {
    if (existsSync(CONFIG_PATH)) {
      const bak = CONFIG_PATH + '.bak-' + new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
      copyFileSync(CONFIG_PATH, bak)
      console.log('改前备份：' + bak + '（sha 前 12 位已由 copyFileSync 原样保留）')
    }
  } catch (e) { console.error('（备份失败，继续写）' + ((e && e.message) || e)) }

  mkdirSync(STORE_DIR, { recursive: true })
  writeFileSync(CONFIG_PATH, text, 'utf8')   // node utf8 = 无 BOM
  // 写完立刻复核：合法 JSON + 无 BOM + 值真的是目标值
  const back = JSON.parse(readFileSync(CONFIG_PATH, 'utf8'))
  const bom = (() => { const b = readFileSync(CONFIG_PATH).subarray(0, 3); return b.length === 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf })()
  console.log('✅ 已写：enabled = ' + back.enabled + '（合法 JSON · ' + (bom ? '⚠️ 带 BOM' : '无 BOM') + '）')
  console.log('新值下一轮注入就生效（config 按 mtime 热读；不用重启 dsh）。')
  if (back.enabled !== want) { console.error('✗ 写回后值不对'); process.exitCode = 1 }
}

try { main() } catch (e) {
  console.error('✗ ' + ((e && e.message) || e))
  process.exitCode = 1
}
