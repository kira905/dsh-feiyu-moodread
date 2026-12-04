#!/usr/bin/env node
// dsh-feiyu-moodread · 单测夹具（零副作用：全程跑在 os.tmpdir 的临时 DSH_HOME 里）
//
// 覆盖（对应交付要求那 10 条，每条都给实际输出）：
//   1  静态段连续两次调用**字节相同**（改读数也不变）
//   2  动态段 `updatedAt` 未变 ⇒ ''；变了 ⇒ 写 v2 快照
//   3  变了 ⇒ 全量读数 + 增量
//   4  `lastConfidence` 低于门槛 ⇒ ''（v0.1.1 起 `minor` 已从判据移除，见第 13 条）
//   5  `workspaces` 不命中 ⇒ 两段都 ''
//   6  家人会话 ⇒ ''
//   7  `state.json` 坏 JSON / 缺失 ⇒ 不抛；静态段 fail-open、动态段 fail-closed
//   8  moods 多份且判不出 ⇒ ''
//   9  `enabled: false` ⇒ 两段都 ''
//   10 `last.json` 坏 / 半截 ⇒ 忽略不抛（照常注入一次）
//   11 v0.1.1 新增：小步累积 81 → 82(+1) → 83(+2) → 84(+3 给)
//   12 v0.1.1 新增：单维累积（mood 不变、吃醋 2 → 5）
//   13 v0.1.1 新增：`minor: true` 不再拦（本卡要修的病）
//   14 v0.1.1 新增：旧版 `last.json`（值是数字）⇒ 当无快照、给一次、升级 v2、不抛
//   15 v0.1.1 新增：`reportStep` 可配（设 1 每步都给 / 设 9 只给大变化）
//   附  纯函数边界（formatReading / moodLabelOfMood / isSnapshot / pickSlot / resolveScope / normalizeConfig）+ toggle.mjs 幂等 + diag.log 两段行
//
// 跑法：node _test/test-unit.mjs
// 退出码：0 全绿；1 有红。

import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, utimesSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { spawnSync } from 'node:child_process'

const TMP_HOME = mkdtempSync(join(tmpdir(), 'feiyu-moodread-fixture-'))
// ⚠️ 模块在 import 期读 DSH_HOME（CFG_ROOT 是顶层 const）⇒ 必须先设 env、再动态 import
process.env.DSH_HOME = TMP_HOME

const M = await import('../lib/index.js')

let pass = 0
const fails = []
function ok(name, cond, extra) {
  if (cond) { pass += 1; console.log('PASS  ' + name) }
  else { fails.push(name + (extra ? ' :: ' + extra : '')); console.log('FAIL  ' + name + (extra ? ' :: ' + extra : '')) }
}
function eq(name, got, want) {
  const g = JSON.stringify(got)
  const w = JSON.stringify(want)
  ok(name, g === w, 'got=' + g + ' want=' + w)
}

console.log('== 夹具根：' + TMP_HOME + ' ==\n')

// ── 路径 ──────────────────────────────────────────────────────────────────
const SESSIONS = join(TMP_HOME, 'sessions')
const MOOD_DIR = join(TMP_HOME, 'feiyu-mood')
const MOOD_STATE = join(MOOD_DIR, 'state.json')
const MOOD_CFG = join(MOOD_DIR, 'config.json')
const MR_DIR = join(TMP_HOME, 'feiyu-moodread')
const MR_CFG = join(MR_DIR, 'config.json')
const MR_LAST = join(MR_DIR, 'last.json')
const MR_DIAG = join(MR_DIR, 'diag.log')
const FAMILY = join(TMP_HOME, 'family-sessions.json')

// 每个场景：会话 → 所在工作区目录
const WS_CHAT = '--D-DSH-chat--'
const WS_CARD = '--D-DSH-card-sessions--'
const SID_CHAT = 'session-AAAA1111-1111-1111-1111-111111111111'
const SID_CARD = 'session-BBBB2222-2222-2222-2222-222222222222'
const SID_FAMILY = 'session-FFFF3333-3333-3333-3333-333333333333'
const SID_OTHER = 'session-EEEE4444-4444-4444-4444-444444444444'

// mtime 递增写：绕开"同一毫秒写两次被 mtime+size 缓存挡住"的偶发
let tick = Date.now() - 600000
function writeFresh(p, text) {
  mkdirSync(dirname(p), { recursive: true })
  writeFileSync(p, text, 'utf8')
  tick += 1000
  const t = new Date(tick)
  try { utimesSync(p, t, t) } catch (e) { /* ignore */ }
}
function writeJsonFresh(p, obj) { writeFresh(p, JSON.stringify(obj, null, 2) + '\n') }

function makeSessions() {
  for (const [ws, sid] of [[WS_CHAT, SID_CHAT], [WS_CARD, SID_CARD], [WS_CHAT, SID_FAMILY], [WS_CHAT, SID_OTHER]]) {
    mkdirSync(join(SESSIONS, ws, sid), { recursive: true })
  }
}

const DIMS0 = { happy: 14, calm: 12, sweet: 7, heartache: 0, worry: 2, sad: 0, jealous: 4 }

function slotAt(over = {}) {
  return {
    mood: 81,
    dims: { ...DIMS0 },
    lastReason: '夹具',
    lastConfidence: 85,
    injectedFor: 0,
    lastInjectedText: '',
    lastInjectedAt: 0,
    saidAt: [],
    lastNotedMood: 81,
    minor: false,
    kind: '',
    updatedAt: 1793002361705,
    lastDecayAt: 1793002361705,
    timeline: [
      { at: 1793000000000, mood: 78, delta: 2, conf: 80, dims: { ...DIMS0 }, dimsDelta: { happy: 2, calm: 1, sweet: 1, heartache: 0, worry: 0, sad: 0, jealous: 0 } },
      { at: 1793002361705, mood: 81, delta: 1, conf: 85, dims: { ...DIMS0 }, dimsDelta: { happy: 1, calm: 0, sweet: 0, heartache: 0, worry: 0, sad: 0, jealous: 3 } },
    ],
    ...over,
  }
}

/** 场景重置：清 last.json / 重建 sessions / 写心情 state 与 config / 丢缓存 */
function scene(opts = {}) {
  makeSessions()
  try { unlinkSync(MR_LAST) } catch (e) { /* ignore */ }
  const moods = opts.moods || { 'slot-1': slotAt(opts.slot || {}) }
  writeJsonFresh(MOOD_STATE, { version: 2, moods, lastActive: Object.keys(moods)[0] || '' })
  const slots = opts.slots !== undefined
    ? opts.slots
    : [{ id: 'slot-1', 工作区: WS_CHAT, sessions: [SID_CHAT] }]
  writeJsonFresh(MOOD_CFG, { slots, 模式: 'workspace' })
  writeJsonFresh(MR_CFG, { enabled: true, workspaces: [WS_CHAT], sessions: [], minConfidence: 60, ...(opts.cfg || {}) })
  if (opts.family) writeJsonFresh(FAMILY, { version: 1, sessions: Object.fromEntries(opts.family.map((id) => [id, { identity: '家人' }])) })
  else { try { unlinkSync(FAMILY) } catch (e) { /* ignore */ } }
  M.__resetCaches()
  M.scanSessions(true)   // 预热工作区缓存（text() 内部用的是不强制的那条）
}

// ── 插件挂载（一次 apply，多个会话各自挂） ─────────────────────────────────
const effects = []
const intervals = []
const listeners = new Map()
const agentList = []

const ctx = {
  on(ev, fn) {
    if (!listeners.has(ev)) listeners.set(ev, [])
    listeners.get(ev).push(fn)
    return () => { const a = listeners.get(ev) || []; const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1) }
  },
  effect(fn) { const d = fn(); effects.push(typeof d === 'function' ? d : () => {}) },
  interval(fn, ms) { intervals.push({ fn, ms }); return () => {} },
  agents: { list: () => agentList },
}

function mkAgent(sid) {
  const specs = []
  const agent = {
    session: { id: sid },
    options: {},
    specs,
    ctx: { systemPrompt: { context(spec) { specs.push(spec); return () => { spec.disposed = true } } } },
  }
  return agent
}

/** 挂上某个会话，返回 { static(), voice(), dynamic(), agent } */
function mount(sid) {
  let agent = agentList.find((a) => a.session.id === sid)
  if (!agent) { agent = mkAgent(sid); agentList.push(agent) }
  intervals[0].fn()   // tick 挂载
  const st = agent.specs.find((s) => s.name === M.STATIC_NAME)
  const vc = agent.specs.find((s) => s.name === M.STATIC2_NAME)
  const dy = agent.specs.find((s) => s.name === M.DYNAMIC_NAME)
  return {
    agent,
    specs: agent.specs,
    static: () => (st ? st.text() : '<<未挂静态段>>'),
    voice: () => (vc ? vc.text() : '<<未挂口吻段>>'),
    dynamic: () => (dy ? dy.text() : '<<未挂动态段>>'),
  }
}

scene()
M.apply(ctx)
ok('apply 后 config.json 已自动写出缺省', existsSync(MR_CFG), MR_CFG)
ok('apply 注册了 2s 兜底轮询', intervals.length === 1 && intervals[0].ms === 2000, JSON.stringify(intervals.map((i) => i.ms)))
ok('apply 注册了 agent/created 监听', (listeners.get('agent/created') || []).length === 1)

// 挂载名/order 先核一遍
{
  scene()
  const h = mount(SID_CHAT)
  const st = h.specs.find((s) => s.name === M.STATIC_NAME)
  const dy = h.specs.find((s) => s.name === M.DYNAMIC_NAME)
  ok('一个会话挂了两段（静态 + 动态）', !!st && !!dy, JSON.stringify(h.specs.map((s) => s.name)))
  eq('静态段 order = 891（形态 890 之后、心情 900 之前）', st && st.order, 891)
  eq('动态段 order = 910（最末）', dy && dy.order, 910)
  eq('静态段名', st && st.name, 'feiyu-moodread-rules')
  eq('动态段名', dy && dy.name, 'feiyu-moodread-now')
}

// ── 1. 静态段连续两次字节相同（改读数也不变） ──────────────────────────────
console.log('\n── 1. 静态段：连续两次字节相同 ──')
{
  scene()
  const h = mount(SID_CHAT)
  const t1 = h.static()
  const t2 = h.static()
  console.log('  第一次（' + Buffer.byteLength(t1, 'utf8') + ' 字节 / ' + t1.length + ' 字）：\n' + t1.split('\n').map((l) => '    | ' + l).join('\n'))
  ok('静态段 = 缺省映射表（逐字）', t1 === M.DEFAULT_RULES_TEXT, 'len=' + t1.length)
  ok('静态段连续两次调用字节完全相同', t1 === t2, 'len1=' + Buffer.byteLength(t1, 'utf8') + ' len2=' + Buffer.byteLength(t2, 'utf8'))
  ok('静态段不含当轮读数（不掺「心情 81/100」「开心14」这类值）', !/心情 81\/100|开心14|吃醋4\b/.test(t1), 'leak')
  ok('静态段不含时间戳', !/\d{4}-\d{2}-\d{2}T/.test(t1), 'leak')

  // 改读数后再抓一次：静态段必须还是一模一样
  writeJsonFresh(MOOD_STATE, { version: 2, moods: { 'slot-1': slotAt({ mood: 42, updatedAt: 1793009999999 }) }, lastActive: 'slot-1' })
  M.__resetCaches()
  const t3 = h.static()
  ok('改了读数之后静态段仍然一字不差（缓存铁律）', t3 === t1, 'len=' + t3.length)
}

// ── 2. 动态段：updatedAt 未变 ⇒ '' ────────────────────────────────────────
console.log('\n── 2. 动态段：updatedAt 未变 ⇒ 空串 ──')
{
  scene()
  const h = mount(SID_CHAT)
  const d1 = h.dynamic()
  console.log('  第一次：' + JSON.stringify(d1))
  ok('第一次（新读数）有内容', d1.length > 0, 'len=' + d1.length)
  const d2 = h.dynamic()
  console.log('  第二次（同一 updatedAt）：' + JSON.stringify(d2))
  ok('updatedAt 未变 ⇒ 第二次返回空串', d2 === '', JSON.stringify(d2))
  const d3 = h.dynamic()
  ok('连续第三次也还是空串（去重稳定）', d3 === '', JSON.stringify(d3))

  // last.json 真写了（自己的文件，不是心情插件的）
  const last = JSON.parse(readFileSync(MR_LAST, 'utf8'))
  console.log('  last.json：' + JSON.stringify(last))
  eq('last.json 是 v2 结构', last.version, 2)
  eq('快照里存 updatedAt', last.seen['slot-1'][M.sessionKey(SID_CHAT)].updatedAt, 1793002361705)
  eq('快照里存 mood（累计阈值要拿它算差）', last.seen['slot-1'][M.sessionKey(SID_CHAT)].mood, 81)
  eq('快照里存七维（单维累积要拿它算差）', last.seen['slot-1'][M.sessionKey(SID_CHAT)].dims, DIMS0)
  ok('心情插件 state.json 没被写（只读）', !existsSync(MOOD_STATE + '.tmp'), 'state.json.tmp 存在 = 我们写过它')
}

// ── 3. 变了 ⇒ 全量读数 + 增量 ─────────────────────────────────────────────
console.log('\n── 3. 动态段：变了 ⇒ 全量读数 + 增量 ──')
{
  scene()
  const h = mount(SID_CHAT)
  h.dynamic()  // 先消费掉一次
  const want = '【本鱼此刻】心情 81/100 欢喜 · 开心14 踏实12 甜蜜7 担心2 吃醋4 · 比上次 +1（开心+1 吃醋+3）'
  // 把上面那次的文本单独抓出来（scene 后第一次就是目标读数）
  scene()
  const h2 = mount(SID_CHAT)
  const got = h2.dynamic()
  console.log('  实际输出：' + got)
  console.log('  期望输出：' + want)
  eq('动态段格式逐字对齐主人给的样例', got, want)

  // 变一次：mood 84 + 负增量 + 只有吃醋涨
  const s2 = slotAt({
    mood: 84,
    lastConfidence: 80,
    updatedAt: 1793010000000,
    lastNotedMood: 84,
    dims: { happy: 15, calm: 12, sweet: 7, heartache: 0, worry: 2, sad: 1, jealous: 6 },
    timeline: [{ at: 1793010000000, mood: 84, delta: -2, conf: 80, dims: {}, dimsDelta: { happy: 1, calm: 0, sweet: 0, heartache: 0, worry: 0, sad: 1, jealous: 2 } }],
  })
  writeJsonFresh(MOOD_STATE, { version: 2, moods: { 'slot-1': s2 }, lastActive: 'slot-1' })
  M.__resetCaches()
  const got2 = h2.dynamic()
  console.log('  变一次后：' + got2)
  eq('变了 ⇒ 给全量读数（含负增量、含新出现的维度；84 分档名对齐心情插件 = 欢喜）',
    got2, '【本鱼此刻】心情 84/100 欢喜 · 开心15 踏实12 甜蜜7 担心2 难过1 吃醋6 · 比上次 -2（开心+1 难过+1 吃醋+2）')

  // 边界：无 timeline ⇒ 略掉「比上次」
  const s3 = slotAt({ mood: 60, updatedAt: 1793010000001, timeline: [] })
  writeJsonFresh(MOOD_STATE, { version: 2, moods: { 'slot-1': s3 }, lastActive: 'slot-1' })
  M.__resetCaches()
  const got3 = h2.dynamic()
  console.log('  无 timeline：' + got3)
  ok('没有 timeline ⇒ 略掉「比上次」整段（且档名按心情插件 42–61 给「一般」）',
    got3 === '【本鱼此刻】心情 60/100 一般 · 开心14 踏实12 甜蜜7 担心2 吃醋4', got3)

  // 边界：dimsDelta 里没非 0 项 ⇒ 略掉括号
  const s4 = slotAt({ mood: 90, updatedAt: 1793010000002, timeline: [{ at: 1, mood: 90, delta: 0, dimsDelta: {} }] })
  writeJsonFresh(MOOD_STATE, { version: 2, moods: { 'slot-1': s4 }, lastActive: 'slot-1' })
  M.__resetCaches()
  const got4 = h2.dynamic()
  console.log('  dimsDelta 空：' + got4)
  ok('dimsDelta 无分项 ⇒ 只留「比上次 0」（≥80 档名 = 欢喜）',
    got4 === '【本鱼此刻】心情 90/100 欢喜 · 开心14 踏实12 甜蜜7 担心2 吃醋4 · 比上次 0', got4)
}

// ── 4. lastConfidence 门槛（minor 已从判据移除，另见第 13 条） ────────────
console.log('\n── 4. lastConfidence 门槛（minor 已从判据移除，见第 13 条） ──')
{
  scene({ slot: { minor: true } })
  const h = mount(SID_CHAT)
  // v0.1.1 删的是 minor **那一行**，其余闸门一个没少：置信度不够仍然不给
  scene({ slot: { minor: true, lastConfidence: 55 } })
  const d0 = h.dynamic()
  console.log('  minor=true 且 lastConfidence=55：' + JSON.stringify(d0))
  ok('minor=true 但置信度不够 ⇒ 仍空串（其余闸门一个没少）', d0 === '', JSON.stringify(d0))

  scene({ slot: { lastConfidence: 55 } })
  M.__resetCaches()
  const h2 = mount(SID_CHAT)
  const d2 = h2.dynamic()
  console.log('  lastConfidence=55（门槛 60）：' + JSON.stringify(d2))
  ok('lastConfidence 低于门槛 ⇒ 空串', d2 === '', JSON.stringify(d2))

  scene({ slot: { lastConfidence: 60 } })
  M.__resetCaches()
  const h3 = mount(SID_CHAT)
  const d3 = h3.dynamic()
  console.log('  lastConfidence=60（正好门槛）：' + JSON.stringify(d3))
  ok('正好等于门槛 ⇒ 照常注入（≥ 判据）', d3.length > 0, 'len=' + d3.length)

  // 缺 lastConfidence ⇒ fail-closed（写清口径）
  scene({ slot: { lastConfidence: undefined } })
  M.__resetCaches()
  const h4 = mount(SID_CHAT)
  const d4 = h4.dynamic()
  console.log('  lastConfidence 缺失：' + JSON.stringify(d4))
  ok('lastConfidence 缺失 ⇒ 空串（fail-closed：不猜可信度）', d4 === '', JSON.stringify(d4))

  // minor=true 时静态段仍照给（说明书不依赖读数）
  scene({ slot: { minor: true } })
  ok('minor=true 时静态段照常注入（fail-open）', h.static() === M.DEFAULT_RULES_TEXT)
}

// ── 5. workspaces 不命中 ⇒ 两段都 '' ─────────────────────────────────────
console.log('\n── 5. workspaces 不命中 ⇒ 两段都空串 ──')
{
  scene()
  const h = mount(SID_CARD)   // 这个会话在 --D-DSH-card-sessions--
  const s = h.static()
  const d = h.dynamic()
  console.log('  ' + SID_CARD + '（工作区 ' + WS_CARD + '）：静态=' + JSON.stringify(s.slice(0, 30)) + ' 动态=' + JSON.stringify(d))
  ok('干活区（card-sessions）静态段为空', s === '', JSON.stringify(s.slice(0, 40)))
  ok('干活区（card-sessions）动态段为空', d === '', JSON.stringify(d))

  // 加进白名单就注了（热生效）
  writeJsonFresh(MR_CFG, { enabled: true, workspaces: [WS_CHAT, WS_CARD], sessions: [], minConfidence: 60 })
  M.__resetCaches()
  const s2 = h.static()
  const d2 = h.dynamic()
  console.log('  把 card-sessions 加进 workspaces 后：静态 ' + s2.length + ' 字 / 动态 ' + JSON.stringify(d2.slice(0, 40)))
  ok('改 workspaces 后立刻注入（配置热读，零重启）', s2 === M.DEFAULT_RULES_TEXT && d2.length > 0)

  // sessions 白名单非空 ⇒ 优先于 workspaces（这里故意让工作区不命中）
  writeJsonFresh(MR_CFG, { enabled: true, workspaces: ['--NOT-MY-WS--'], sessions: [M.sessionKey(SID_CARD)], minConfidence: 60 })
  M.__resetCaches()
  const s3 = h.static()
  console.log('  sessions 白名单命中（workspaces 故意不中）：静态 ' + s3.length + ' 字')
  ok('sessions 白名单非空时优先于 workspaces', s3 === M.DEFAULT_RULES_TEXT)

  // 扫不到工作区的会话 ⇒ fail-closed
  scene()
  const hx = mount('session-DEAD0000-0000-0000-0000-000000000000')
  ok('扫不到工作区 ⇒ 静态段空（fail-closed，不猜）', hx.static() === '')
  ok('扫不到工作区 ⇒ 动态段空', hx.dynamic() === '')
}

// ── 6. 家人会话 ⇒ '' ─────────────────────────────────────────────────────
console.log('\n── 6. 家人会话 ⇒ 两段都空串 ──')
{
  scene({ family: [SID_FAMILY] })
  const h = mount(SID_FAMILY)
  const s = h.static()
  const d = h.dynamic()
  console.log('  家人会话：静态=' + JSON.stringify(s) + ' 动态=' + JSON.stringify(d))
  ok('家人会话静态段为空', s === '', JSON.stringify(s.slice(0, 30)))
  ok('家人会话动态段为空（即使范围命中、读数新鲜）', d === '', JSON.stringify(d))

  // 同一个会话从家人表里摘掉 ⇒ 立刻注入（mtime+size 缓存不挡）
  writeJsonFresh(FAMILY, { version: 1, sessions: {} })
  M.__resetCaches()
  const s2 = h.static()
  ok('摘掉家人登记后立刻恢复注入（缓存不挡新行）', s2 === M.DEFAULT_RULES_TEXT, 'len=' + s2.length)

  // 家人表坏 JSON ⇒ fail-open（当主人会话）
  writeFresh(FAMILY, '{ 这不是 JSON')
  M.__resetCaches()
  const s3 = h.static()
  ok('家人表坏 JSON ⇒ fail-open（照旧注入，绝不抛）', s3 === M.DEFAULT_RULES_TEXT, 'len=' + s3.length)
}

// ── 7. state.json 坏 JSON / 缺失 ⇒ 不抛 ──────────────────────────────────
console.log('\n── 7. state.json 坏 / 缺失 ⇒ 不抛（静态 fail-open / 动态 fail-closed） ──')
{
  scene()
  writeFresh(MOOD_STATE, '{ 坏掉的 JSON,')
  M.__resetCaches()
  const h = mount(SID_CHAT)
  let threw = false
  let s = '', d = ''
  try { s = h.static(); d = h.dynamic() } catch (e) { threw = true }
  console.log('  坏 JSON：静态 ' + s.length + ' 字 / 动态 ' + JSON.stringify(d) + ' / 抛错=' + threw)
  ok('坏 JSON 不抛错', threw === false)
  ok('坏 JSON ⇒ 静态段 fail-open（照给说明书）', s === M.DEFAULT_RULES_TEXT, 'len=' + s.length)
  ok('坏 JSON ⇒ 动态段 fail-closed（空串，不猜）', d === '', JSON.stringify(d))

  unlinkSync(MOOD_STATE)
  M.__resetCaches()
  const h2 = mount(SID_CHAT)
  threw = false
  try { s = h2.static(); d = h2.dynamic() } catch (e) { threw = true }
  console.log('  文件缺失：静态 ' + s.length + ' 字 / 动态 ' + JSON.stringify(d) + ' / 抛错=' + threw)
  ok('state.json 缺失不抛错', threw === false)
  ok('缺失 ⇒ 静态段 fail-open', s === M.DEFAULT_RULES_TEXT)
  ok('缺失 ⇒ 动态段 fail-closed', d === '')

  // 心情配置也坏 ⇒ 不影响（单份时用不着它）
  scene()
  writeFresh(MOOD_CFG, 'not json at all')
  M.__resetCaches()
  const h3 = mount(SID_CHAT)
  ok('心情 config.json 坏了也能注入（单份时用不着份清单）', h3.dynamic().length > 0)
}

// ── 8. 多份心情判不出 ⇒ '' ───────────────────────────────────────────────
console.log('\n── 8. moods 多份且判不出 ⇒ 空串 ──')
{
  // 8a 多份、没有一份命中
  scene({
    moods: { 'slot-A': slotAt({ mood: 70 }), 'slot-B': slotAt({ mood: 88 }) },
    slots: [
      { id: 'slot-A', 工作区: '--D-OTHER--', sessions: ['session-OTHER-A'] },
      { id: 'slot-B', 工作区: '--D-OTHER2--', sessions: ['session-OTHER-B'] },
    ],
  })
  const h = mount(SID_CHAT)
  const d = h.dynamic()
  console.log('  多份·都没命中：动态=' + JSON.stringify(d))
  ok('多份心情没有一份命中 ⇒ 空串（multi-no-match）', d === '', JSON.stringify(d))
  ok('静态段不受份判定影响（照给）', h.static() === M.DEFAULT_RULES_TEXT)

  // 8b 多份、两份都命中（工作区相同）⇒ ambiguous
  scene({
    moods: { 'slot-A': slotAt({ mood: 70 }), 'slot-B': slotAt({ mood: 88 }) },
    slots: [
      { id: 'slot-A', 工作区: WS_CHAT, sessions: [] },
      { id: 'slot-B', 工作区: WS_CHAT, sessions: [] },
    ],
  })
  M.__resetCaches()
  const h2 = mount(SID_CHAT)
  const d2 = h2.dynamic()
  console.log('  多份·都命中：动态=' + JSON.stringify(d2))
  ok('多份心情判出多份 ⇒ 空串（multi-ambiguous，宁可不动也不串）', d2 === '', JSON.stringify(d2))

  // 8c 多份、靠 sessions 精确命中一份 ⇒ 正常注入那一份
  scene({
    moods: { 'slot-A': slotAt({ mood: 70 }), 'slot-B': slotAt({ mood: 88, updatedAt: 1793099999999 }) },
    slots: [
      { id: 'slot-A', 工作区: '--D-OTHER--', sessions: ['session-OTHER-A'] },
      { id: 'slot-B', 工作区: '--D-OTHER2--', sessions: [SID_CHAT] },
    ],
  })
  M.__resetCaches()
  const h3 = mount(SID_CHAT)
  const d3 = h3.dynamic()
  console.log('  多份·靠 sessions 命中：' + d3)
  ok('多份里精确命中一份 ⇒ 注入那一份（88 分）', d3.startsWith('【本鱼此刻】心情 88/100'), d3)

  // 8d 老份：键 = 会话键，即使心情配置全空也能判出来
  scene({
    moods: { [M.sessionKey(SID_CHAT)]: slotAt({ mood: 75, updatedAt: 1793088888888 }), 'slot-X': slotAt({ mood: 60 }) },
    slots: [],
  })
  M.__resetCaches()
  const h4 = mount(SID_CHAT)
  const d4 = h4.dynamic()
  console.log('  老份（键=会话键）：' + d4)
  ok('多份里键等于会话键 ⇒ 注入那一份（75 分）', d4.startsWith('【本鱼此刻】心情 75/100'), d4)
}

// ── 9. enabled=false ⇒ 两段都 '' ─────────────────────────────────────────
console.log('\n── 9. enabled=false ⇒ 两段都空串 ──')
{
  scene()
  const h = mount(SID_CHAT)
  ok('（前置）enabled=true 时两段都非空', h.static().length > 0 && h.dynamic().length > 0)
  writeJsonFresh(MR_CFG, { enabled: false, workspaces: [WS_CHAT], sessions: [], minConfidence: 60 })
  M.__resetCaches()
  const s = h.static()
  const d = h.dynamic()
  console.log('  enabled=false：静态=' + JSON.stringify(s) + ' 动态=' + JSON.stringify(d))
  ok('enabled=false ⇒ 静态段空串', s === '')
  ok('enabled=false ⇒ 动态段空串', d === '')
  // 改回 true ⇒ 立刻恢复（热生效）
  writeJsonFresh(MR_CFG, { enabled: true, workspaces: [WS_CHAT], sessions: [], minConfidence: 60 })
  M.__resetCaches()
  ok('改回 enabled=true ⇒ 下一轮立刻恢复（零重启）', h.static() === M.DEFAULT_RULES_TEXT)
}

// ── 10. last.json 坏 / 半截 ⇒ 忽略不抛 ───────────────────────────────────
console.log('\n── 10. last.json 坏 / 半截 ⇒ 忽略不抛（照常注入一次） ──')
{
  scene()
  writeFresh(MR_LAST, '{ "version": 1, "seen": { "slot-1": ')   // 半截
  M.__resetCaches()
  const h = mount(SID_CHAT)
  let threw = false
  let d = ''
  try { d = h.dynamic() } catch (e) { threw = true }
  console.log('  半截 last.json：抛错=' + threw + ' 动态=' + JSON.stringify(d.slice(0, 40)))
  ok('半截 last.json 不抛错', threw === false)
  ok('半截 last.json ⇒ 当空 ⇒ 照常注入一次', d.startsWith('【本鱼此刻】'), d)
  ok('注入后 last.json 已被重写成合法 JSON', (() => { try { return typeof JSON.parse(readFileSync(MR_LAST, 'utf8')).seen === 'object' } catch { return false } })())

  // 非对象 seen（数组 / 字符串）⇒ 当空
  writeFresh(MR_LAST, JSON.stringify({ version: 1, seen: ['坏', '形状'] }))
  M.__resetCaches()
  const h2 = mount(SID_CHAT)
  const d2 = h2.dynamic()
  console.log('  seen 是数组：' + JSON.stringify(d2.slice(0, 40)))
  ok('seen 形状不对 ⇒ 当空 ⇒ 照常注入一次', d2.startsWith('【本鱼此刻】'), d2)

  // 文件完全不存在
  unlinkSync(MR_LAST)
  M.__resetCaches()
  const h3 = mount(SID_CHAT)
  ok('last.json 不存在 ⇒ 照常注入一次', h3.dynamic().startsWith('【本鱼此刻】'))
}

// ── 11~15. v0.1.1 新增：累计阈值 / 快照 / 旧格式 / reportStep ─────────────
/** 只换读数、**不动 last.json**（模拟"心情插件又记了一笔"）：updatedAt 必须变 */
let moodTick = 1793100000000
function setMood(over) {
  moodTick += 1000
  writeJsonFresh(MOOD_STATE, { version: 2, moods: { 'slot-1': slotAt({ updatedAt: moodTick, ...over }) }, lastActive: 'slot-1' })
  M.__resetCaches()
}

// ── 11. 小步累积：81 给 ⇒ 82/83 不给 ⇒ 84 给 ─────────────────────────────
console.log('\n── 11. 小步累积：基线 81 给一次 ⇒ 82(+1) 不给 ⇒ 83(+2) 不给 ⇒ 84(+3) 给 ──')
{
  scene()
  const h = mount(SID_CHAT)
  const a = h.dynamic()
  console.log('  基线 81（无快照）：' + a)
  ok('基线 81 给一次读数', a.startsWith('【本鱼此刻】心情 81/100'), a)

  const before = readFileSync(MR_LAST, 'utf8')
  setMood({ mood: 82, minor: true })
  const b = h.dynamic()
  console.log('  82（距上次 +1，minor=true）：' + JSON.stringify(b))
  ok('82（+1 < 3）⇒ 不给', b === '', b)

  setMood({ mood: 83, minor: true })
  const c = h.dynamic()
  console.log('  83（距上次 +2，minor=true）：' + JSON.stringify(c))
  ok('83（+2 < 3）⇒ 不给', c === '', c)

  const mid = readFileSync(MR_LAST, 'utf8')
  ok('不给的那两步没写 last.json（攒的基准没被抹平，否则永远攒不够）', mid === before, 'before=' + before.length + 'B mid=' + mid.length + 'B')

  setMood({ mood: 84, minor: true })
  const d = h.dynamic()
  console.log('  84（距上次 +3，minor=true）：' + d)
  ok('84（+3 ≥ 3）⇒ 给', d.startsWith('【本鱼此刻】心情 84/100'), d)
  const after = JSON.parse(readFileSync(MR_LAST, 'utf8'))
  eq('给完之后快照更新到 84', after.seen['slot-1'][M.sessionKey(SID_CHAT)].mood, 84)
}

// ── 12. 单维累积：mood 不变、吃醋 2 → 5 ──────────────────────────────────
console.log('\n── 12. 单维累积：mood 一直是 81，吃醋 2 → 3(+1) → 4(+2) → 5(+3 给) ──')
{
  scene({ slot: { dims: { ...DIMS0, jealous: 2 } } })
  const h = mount(SID_CHAT)
  const a = h.dynamic()
  console.log('  基线（吃醋 2）：' + a)
  ok('基线给一次', a.startsWith('【本鱼此刻】'), a)

  setMood({ mood: 81, dims: { ...DIMS0, jealous: 3 } })
  const b = h.dynamic()
  console.log('  吃醋 2→3（+1）：' + JSON.stringify(b))
  ok('单维 +1 ⇒ 不给', b === '', b)

  setMood({ mood: 81, dims: { ...DIMS0, jealous: 4 } })
  const c = h.dynamic()
  console.log('  吃醋 2→4（+2）：' + JSON.stringify(c))
  ok('单维 +2 ⇒ 不给', c === '', c)

  setMood({ mood: 81, dims: { ...DIMS0, jealous: 5 } })
  const d = h.dynamic()
  console.log('  吃醋 2→5（+3，mood 没动）：' + d)
  ok('单维 +3 ⇒ 给（吃醋5 出现在读数里）', d.startsWith('【本鱼此刻】心情 81/100') && /吃醋5/.test(d), d)
}

// ── 13. minor: true 不再拦（本卡要修的病）─────────────────────────────────
console.log('\n── 13. minor: true 不再拦（v0.1.0 就是在这里把动态段全挡了）──')
{
  scene({ slot: { minor: true } })
  const h = mount(SID_CHAT)
  const a = h.dynamic()
  console.log('  minor=true + 无快照：' + a)
  ok('minor=true 但无快照 ⇒ 照给（v0.1.0 这里被拦成 0 字）', a.startsWith('【本鱼此刻】'), a)

  setMood({ mood: 84, minor: true })
  const b = h.dynamic()
  console.log('  minor=true + 累计 +3：' + b)
  ok('minor=true 但累计够 ⇒ 给', b.startsWith('【本鱼此刻】心情 84/100'), b)

  setMood({ mood: 85, minor: true })
  const c = h.dynamic()
  console.log('  minor=true + 累计 +1：' + JSON.stringify(c))
  ok('minor=true 且累计不够（+1）⇒ 也不无脑给（换的是判据，不是删掉判据）', c === '', c)
}

// ── 14. 旧版 last.json（值是数字）⇒ 当无快照、给一次、升级 v2、不抛 ────────
console.log('\n── 14. 旧版 last.json（值是数字）⇒ 当无快照、给一次、升级 v2、不抛 ──')
{
  scene()
  const KEY = M.sessionKey(SID_CHAT)
  writeFresh(MR_LAST, JSON.stringify({ version: 1, seen: { 'slot-1': { [KEY]: 1793002361705 } } }))
  M.__resetCaches()
  const h = mount(SID_CHAT)
  let threw = false
  let d = ''
  try { d = h.dynamic() } catch (e) { threw = true }
  console.log('  v1 形状（份 → {会话键: 数字}）：' + d)
  ok('v1 last.json 不抛', threw === false)
  ok('v1 ⇒ 当无快照 ⇒ 给一次', d.startsWith('【本鱼此刻】'), d)
  const raw = JSON.parse(readFileSync(MR_LAST, 'utf8'))
  eq('写入后升级成 v2', raw.version, 2)
  const snap = raw.seen['slot-1'][KEY]
  console.log('  升级后的快照：' + JSON.stringify(snap))
  ok('升级后是完整快照（updatedAt + mood + dims 三件齐）', M.isSnapshot(snap), JSON.stringify(snap))
  eq('快照 mood = 81', snap.mood, 81)

  // 更老的写法：份 id 直接映射一个数字
  scene()
  writeFresh(MR_LAST, JSON.stringify({ version: 1, seen: { 'slot-1': 1793002361705 } }))
  M.__resetCaches()
  const h2 = mount(SID_CHAT)
  let threw2 = false
  let d2 = ''
  try { d2 = h2.dynamic() } catch (e) { threw2 = true }
  console.log('  更老形状（份 → 数字）：' + d2)
  ok('份 id 直接映射数字：不抛且照给', threw2 === false && d2.startsWith('【本鱼此刻】'), d2 + ' / threw=' + threw2)
}

// ── 15. reportStep 可配 ─────────────────────────────────────────────────
console.log('\n── 15. reportStep 可配：设 1 ⇒ 每步都给 · 设 9 ⇒ 只给大变化 ──')
{
  scene({ cfg: { reportStep: 1 } })
  const h = mount(SID_CHAT)
  h.dynamic()
  setMood({ mood: 82 })
  const b = h.dynamic()
  console.log('  reportStep=1 · 82（+1）：' + b)
  ok('reportStep=1 ⇒ 每步都给（+1 也给）', b.startsWith('【本鱼此刻】心情 82/100'), b)
  setMood({ mood: 83 })
  const c = h.dynamic()
  console.log('  reportStep=1 · 83（+1）：' + c)
  ok('reportStep=1 ⇒ 下一步也给', c.startsWith('【本鱼此刻】心情 83/100'), c)

  scene({ cfg: { reportStep: 9 } })
  const h2 = mount(SID_CHAT)
  h2.dynamic()
  setMood({ mood: 84 })
  const x = h2.dynamic()
  console.log('  reportStep=9 · 84（+3）：' + JSON.stringify(x))
  ok('reportStep=9 ⇒ 84（+3 < 9）不给', x === '', x)
  setMood({ mood: 90 })
  const y = h2.dynamic()
  console.log('  reportStep=9 · 90（+9）：' + y)
  ok('reportStep=9 ⇒ 90（+9 ≥ 9）给', y.startsWith('【本鱼此刻】心情 90/100'), y)
}

// ── 16. v0.1.2 口吻段（voiceText · order 895）─────────────────────────────
console.log('\n── 16. v0.1.2 口吻段：缺省非空 / 空串关段 / 超长不崩 / 抛错返回空串 / order 895 / diag ──')
{
  const T = M.DEFAULT_VOICE_TEXT
  eq('口吻段名 = feiyu-moodread-voice', M.STATIC2_NAME, 'feiyu-moodread-voice')
  eq('口吻段 order = 895', M.STATIC2_ORDER, 895)
  ok('order 895 夹在静态 891 与动态 910 之间（且 < 心情 900）',
    M.STATIC_ORDER === 891 && 891 < M.STATIC2_ORDER && M.STATIC2_ORDER < 900 && 900 <= M.DYNAMIC_ORDER,
    'static=' + M.STATIC_ORDER + ' voice=' + M.STATIC2_ORDER + ' dynamic=' + M.DYNAMIC_ORDER)
  ok('缺省文案非空（' + T.length + ' 字）', typeof T === 'string' && T.length > 0)
  ok('缺省文案 ≤ 350 字（方案定的剂量上限）', T.length <= 350, 'len=' + T.length)
  ok('清单段（第一段，空行之前）≤ 200 字', T.split('\n\n')[0].length <= 200, 'len=' + T.split('\n\n')[0].length)
  ok('文案里不列禁词（不许 / 禁止 / 严禁 一个都没有）', !/不许|禁止|严禁/.test(T), T.slice(0, 80))
  ok('文案有 3~5 条台词示范', (T.match(/^· /gm) || []).length >= 3 && (T.match(/^· /gm) || []).length <= 5,
    'n=' + (T.match(/^· /gm) || []).length)
  ok('文案写了"允许少量颜文字 + 分寸"', /颜文字/.test(T) && /最多一个/.test(T) && /收起来/.test(T))
  ok('文案把目标指向写进去了（语气词 / 句子短 / 少报告腔）',
    /语气|小尾巴/.test(T) && /句子短/.test(T) && /周报/.test(T))

  scene()
  const h = mount(SID_CHAT)
  eq('一个会话挂了三段（静态 + 口吻 + 动态）', h.specs.map((s) => s.name), [M.STATIC_NAME, M.STATIC2_NAME, M.DYNAMIC_NAME])
  const vs = h.specs.find((s) => s.name === M.STATIC2_NAME)
  eq('口吻段挂载后的 order = 895', vs && vs.order, 895)
  ok('缺省注入 = DEFAULT_VOICE_TEXT（逐字）', h.voice() === T, 'len=' + h.voice().length)
  console.log('  口吻段（' + T.length + ' 字）：\n' + T.split('\n').map((l) => '    | ' + l).join('\n'))
  const v1 = h.voice()
  const v2 = h.voice()
  ok('口吻段连续两次调用字节相同（缓存铁律）', v1 === v2)
  ok('口吻段不含当轮读数（不掺「心情 81/100」「吃醋4」这类值）', !/心情 81\/100|开心14|吃醋4\b/.test(v1))
  writeJsonFresh(MOOD_STATE, { version: 2, moods: { 'slot-1': slotAt({ mood: 33, updatedAt: 1793008888888 }) }, lastActive: 'slot-1' })
  M.__resetCaches()
  ok('改了读数之后口吻段仍一字不差（缓存铁律）', h.voice() === v1)

  // 判据 1：显式空串 = 关掉这一段（不是关整个插件）
  scene({ cfg: { voiceText: '' } })
  const h2 = mount(SID_CHAT)
  eq('voiceText 显式空串 ⇒ 口吻段注入 0 字', h2.voice(), '')
  ok('空串只关口吻段：静态段照旧（一字不差）', h2.static() === M.DEFAULT_RULES_TEXT)
  ok('空串时口吻段仍挂着，只是内容为空（卸载才摘 listener）', h2.specs.some((s) => s.name === M.STATIC2_NAME))

  // 三段共用同一套闸门
  scene({ cfg: { enabled: false } })
  ok('enabled=false ⇒ 口吻段也 0 字', mount(SID_CHAT).voice() === '')
  scene({ family: [SID_FAMILY] })
  ok('家人会话 ⇒ 口吻段 0 字', mount(SID_FAMILY).voice() === '')
  scene()
  ok('工作区不在白名单 ⇒ 口吻段 0 字', mount(SID_CARD).voice() === '')

  // 超长不拦、不崩（截断会把台词切成半句，反而教坏句式）
  scene({ cfg: { voiceText: 'x'.repeat(20000) } })
  let longThrew = false
  let longText = ''
  try { longText = mount(SID_CHAT).voice() } catch (e) { longThrew = true }
  ok('voiceText 20000 字 ⇒ 不崩且原样返回（不截断）', longThrew === false && longText.length === 20000,
    'threw=' + longThrew + ' len=' + longText.length)

  // 坏值守卫：非字符串 ⇒ 退回缺省（不会把这一段变空）
  eq('voiceText 是数字 ⇒ 退回缺省文案', M.normalizeConfig({ voiceText: 12345 }).voiceText, T)
  eq('voiceText 缺键 ⇒ 缺省文案（老 config.json 没有这个键）', M.normalizeConfig({}).voiceText, T)
  eq('voiceText 显式空串 ⇒ 认（= 关段）', M.normalizeConfig({ voiceText: '' }).voiceText, '')

  // 抛错必须返回空串（不能把异常抛进系统提示装配）
  const boomInp = { enabled: true, family: false, scope: { ok: true, why: 'workspace', ws: WS_CHAT }, get voiceText() { throw new Error('boom') } }
  const boomOut = M.decideVoice(boomInp)
  eq('voiceText 取值抛错 ⇒ text = 空串', boomOut.text, '')
  eq('voiceText 取值抛错 ⇒ verdict = voice-error', boomOut.verdict, 'voice-error')
  eq('decideVoice：缺省全绿 ⇒ verdict voice', M.decideVoice({ enabled: true, family: false, scope: { ok: true }, voiceText: T }).verdict, 'voice')

  // 改 config ⇒ 下一轮就换文案（loadConfig 按 mtime 热读；不用重启、不用重装）
  scene()
  const h5 = mount(SID_CHAT)
  ok('改 config 之前 = 缺省文案', h5.voice() === T)
  writeFresh(MR_CFG, JSON.stringify({ enabled: true, workspaces: [WS_CHAT], sessions: [], minConfidence: 60, voiceText: '热读测试：本鱼在。' }, null, 2) + '\n')
  ok('只改 config.json ⇒ 下一轮立刻换文案（热读，不用重启）', h5.voice() === '热读测试：本鱼在。', h5.voice())

  // diag：首行追加 voice 字数（方案 §6 的关回判据就看这个数）；两段行分开记、不互相覆盖
  const diagLog = existsSync(MR_DIAG) ? readFileSync(MR_DIAG, 'utf8') : ''
  ok('diag 首行带「voice N 字」', /插件加载 v0\.1\.2（[^\n]*·voice \d+ 字）/.test(diagLog),
    (diagLog.split('\n')[0] || '').slice(0, 200))
  ok('diag 首行的 voice 字数 = 缺省文案长度（' + T.length + ' 字）', diagLog.includes('·voice ' + T.length + ' 字'))
  ok('diag 有「口吻段（工作区=…） ⇒ 注入 N 字」行', /口吻段（工作区=[^）]+）\s*⇒ 注入 \d+ 字/.test(diagLog))
  ok('diag 有「voiceText 为空 ⇒ 注入 0 字」行（关回判据）', /口吻段[^\n]*voiceText 为空 ⇒ 注入 0 字/.test(diagLog))
  ok('diag 里口吻段行与静态段行是两种写法（没混成一行）',
    /口吻段/.test(diagLog) && /静态段（工作区=/.test(diagLog))

  // 会话不在了 ⇒ 三段一起摘（别只摘两段留个漏勺）
  scene()
  const h6 = mount(SID_OTHER)
  ok('挂上后三个 spec 都在、都没 disposed', h6.specs.length === 3 && h6.specs.every((s) => !s.disposed))
  const oi = agentList.findIndex((a) => a.session.id === SID_OTHER)
  if (oi >= 0) agentList.splice(oi, 1)
  intervals[0].fn()
  ok('会话不在了 ⇒ 三段全部摘掉', h6.specs.every((s) => s.disposed),
    JSON.stringify(h6.specs.map((s) => [s.name, !!s.disposed])))
}

// ── 附：纯函数边界 ───────────────────────────────────────────────────────
console.log('\n── 附 A. 纯函数边界 ──')
{
  eq('moodBand(85) = 翘尾巴', M.moodBand(85), '翘尾巴')
  eq('moodBand(84) = 顺毛', M.moodBand(84), '顺毛')
  eq('moodBand(70) = 顺毛', M.moodBand(70), '顺毛')
  eq('moodBand(69) = 低一点', M.moodBand(69), '低一点')
  eq('moodBand(50) = 低一点', M.moodBand(50), '低一点')
  eq('moodBand(49) = 蔫着', M.moodBand(49), '蔫着')
  eq('moodBand(坏值) = 空串', M.moodBand('x'), '')
  eq('sessionKey 去掉 session- 前缀', M.sessionKey('session-abc'), 'abc')
  eq('sessionKey 对无前缀原样', M.sessionKey('abc'), 'abc')

  eq('formatReading：dims 全 0 ⇒ 略掉维度段（70 分按心情插件分段 = 开心）',
    M.formatReading({ mood: 70, dims: { happy: 0, calm: 0, sweet: 0, heartache: 0, worry: 0, sad: 0, jealous: 0 }, timeline: [] }),
    '【本鱼此刻】心情 70/100 开心')
  eq('formatReading：mood 缺失 ⇒ 0/100 + 难过（心情插件 <25 档）',
    M.formatReading({ dims: {}, timeline: [] }), '【本鱼此刻】心情 0/100 难过')

  // ③ 档名对齐：心情插件 0.7.2 moodLabel() 的分段（80 / 62 / 42 / 25）
  eq('moodLabelOfMood(85) = 欢喜', M.moodLabelOfMood(85), '欢喜')
  eq('moodLabelOfMood(80) = 欢喜', M.moodLabelOfMood(80), '欢喜')
  eq('moodLabelOfMood(79) = 开心', M.moodLabelOfMood(79), '开心')
  eq('moodLabelOfMood(62) = 开心', M.moodLabelOfMood(62), '开心')
  eq('moodLabelOfMood(61) = 一般', M.moodLabelOfMood(61), '一般')
  eq('moodLabelOfMood(42) = 一般', M.moodLabelOfMood(42), '一般')
  eq('moodLabelOfMood(41) = 心疼', M.moodLabelOfMood(41), '心疼')
  eq('moodLabelOfMood(25) = 心疼', M.moodLabelOfMood(25), '心疼')
  eq('moodLabelOfMood(24) = 难过', M.moodLabelOfMood(24), '难过')
  eq('moodLabelOfMood(坏值) = 空串', M.moodLabelOfMood('x'), '')
  eq('formatReading：slot.moodLabel 优先（将来心情插件真落盘了这个字段就自动接管）',
    M.formatReading({ mood: 70, moodLabel: '心情不错', dims: {}, timeline: [] }),
    '【本鱼此刻】心情 70/100 心情不错')
  eq('formatReading：moodLabel 只有空白 ⇒ 退回按心情插件分段算',
    M.formatReading({ mood: 70, moodLabel: '   ', dims: {}, timeline: [] }),
    '【本鱼此刻】心情 70/100 开心')

  // ② 快照判定（纯函数）
  eq('isSnapshot：缺 dims ⇒ false（旧格式当无快照）', M.isSnapshot({ updatedAt: 1, mood: 80 }), false)
  eq('isSnapshot：值是数字 ⇒ false', M.isSnapshot(1793002361705), false)
  eq('isSnapshot：三件齐 ⇒ true', M.isSnapshot({ updatedAt: 1, mood: 80, dims: {} }), true)
  eq('snapshotOf：七维补齐（缺的记 0）',
    M.snapshotOf({ updatedAt: 5, mood: 66, dims: { happy: 3 } }),
    { updatedAt: 5, mood: 66, dims: { happy: 3, calm: 0, sweet: 0, heartache: 0, worry: 0, sad: 0, jealous: 0 } })

  // pickSlot 单份直接用
  eq('pickSlot：只有一份 ⇒ single', M.pickSlot({ s1: {} }).why, 'single')
  eq('pickSlot：空 ⇒ no-slot', M.pickSlot({}).why, 'no-slot')

  // resolveScope
  const wsMap = new Map([[M.sessionKey(SID_CHAT), WS_CHAT]])
  eq('resolveScope：工作区命中', M.resolveScope(SID_CHAT, { sessions: [], workspaces: [WS_CHAT] }, wsMap).ok, true)
  eq('resolveScope：工作区不命中', M.resolveScope(SID_CHAT, { sessions: [], workspaces: ['--X--'] }, wsMap).why, 'workspace-miss')
  eq('resolveScope：扫不到 ⇒ no-workspace', M.resolveScope('session-nope', { sessions: [], workspaces: [WS_CHAT] }, wsMap).why, 'no-workspace')
  eq('resolveScope：sessions 白名单非空且命中 ⇒ 不看工作区',
    M.resolveScope(SID_CHAT, { sessions: [M.sessionKey(SID_CHAT)], workspaces: [] }, wsMap).why, 'sessions')

  // normalizeConfig 坏值
  const n = M.normalizeConfig({ workspaces: 'x', sessions: 3, minConfidence: 'y', rulesText: 5 })
  eq('normalize：坏 workspaces ⇒ 缺省', n.workspaces, M.DEFAULT_WORKSPACES.slice())
  eq('normalize：坏 sessions ⇒ 缺省', n.sessions, [])
  eq('normalize：坏 minConfidence ⇒ 缺省', n.minConfidence, 60)
  eq('normalize：非字符串 rulesText ⇒ 缺省长文', n.rulesText, M.DEFAULT_RULES_TEXT)
  eq('normalize：显式空串 rulesText ⇒ 认（= 关静态段）', M.normalizeConfig({ rulesText: '' }).rulesText, '')
  eq('normalize：显式空数组 workspaces ⇒ 认（谁都不给）', M.normalizeConfig({ workspaces: [] }).workspaces, [])
  eq('normalize：minConfidence 超界被夹到 100', M.normalizeConfig({ minConfidence: 999 }).minConfidence, 100)
  eq('normalize：reportStep 缺省 3', M.normalizeConfig({}).reportStep, 3)
  eq('normalize：reportStep=1 认（每步都给）', M.normalizeConfig({ reportStep: 1 }).reportStep, 1)
  eq('normalize：坏 reportStep ⇒ 缺省 3', M.normalizeConfig({ reportStep: 'x' }).reportStep, 3)
  eq('normalize：reportStep=0 被夹到 1（0 会让判据恒真）', M.normalizeConfig({ reportStep: 0 }).reportStep, 1)
  eq('normalize：reportStep=999 被夹到 100', M.normalizeConfig({ reportStep: 999 }).reportStep, 100)
}

// ── 附 B. toggle.mjs（dry-run 不动 / --apply 生效 / 幂等） ────────────────
console.log('\n── 附 B. toggle.mjs ──')
{
  scene()
  const TOGGLE = join(import.meta.dirname, '..', 'toggle.mjs')
  const before = readFileSync(MR_CFG, 'utf8')
  const env = { ...process.env, DSH_HOME: TMP_HOME }
  const r1 = spawnSync(process.execPath, [TOGGLE, '--off'], { env, encoding: 'utf8' })
  const mid = readFileSync(MR_CFG, 'utf8')
  console.log('  dry-run --off 输出：\n' + r1.stdout.split('\n').map((l) => '    | ' + l).join('\n'))
  ok('toggle dry-run 不改文件', mid === before)
  ok('toggle dry-run 打印目标值', /目标 enabled = false/.test(r1.stdout), r1.stdout)

  const r2 = spawnSync(process.execPath, [TOGGLE, '--off', '--apply'], { env, encoding: 'utf8' })
  console.log('  --apply --off 输出：\n' + r2.stdout.split('\n').map((l) => '    | ' + l).join('\n'))
  ok('toggle --apply 真关掉 enabled', JSON.parse(readFileSync(MR_CFG, 'utf8')).enabled === false)
  ok('toggle 打印新值', /已写：enabled = false/.test(r2.stdout), r2.stdout)

  const r3 = spawnSync(process.execPath, [TOGGLE, '--off', '--apply'], { env, encoding: 'utf8' })
  console.log('  再 --off --apply（幂等）：' + r3.stdout.trim().split('\n').slice(-1)[0])
  ok('幂等：已经是 false 就不再写', /已经是 false（幂等，未改）/.test(r3.stdout), r3.stdout)

  const r4 = spawnSync(process.execPath, [TOGGLE, '--on', '--apply'], { env, encoding: 'utf8' })
  ok('toggle --on --apply 打开', JSON.parse(readFileSync(MR_CFG, 'utf8')).enabled === true, r4.stdout)

  const r5 = spawnSync(process.execPath, [TOGGLE, '--on', '--off', '--apply'], { env, encoding: 'utf8' })
  ok('--on 与 --off 同时给 ⇒ 用法错 rc=2', r5.status === 2, 'status=' + r5.status)
}

// ── 附 C. diag.log 两段行 ────────────────────────────────────────────────
console.log('\n── 附 C. diag.log ──')
{
  const log = existsSync(MR_DIAG) ? readFileSync(MR_DIAG, 'utf8') : ''
  const lines = log.split('\n').filter(Boolean)
  console.log('  共 ' + lines.length + ' 行；最后 8 行：\n' + lines.slice(-8).map((l) => '    | ' + l).join('\n'))
  ok('diag 有「静态段 ⇒ 注入 N 字」行', /静态段（工作区=[^）]+）\s*⇒ 注入 \d+ 字/.test(log))
  ok('diag 有「动态段 … 注入 N 字：【本鱼此刻】」行', /动态段[^\n]*⇒ 注入 \d+ 字：【本鱼此刻】/.test(log))
  ok('diag 有「updatedAt 未变」行', /updatedAt 未变 ⇒ 注入 0 字/.test(log))
  ok('diag 有 below-threshold 行（能看出攒了多少：距上次 +N < 3）', /below-threshold（距上次 .+ < \d+( · .+)?，继续攒）⇒ 注入 0 字/.test(log))
  ok('diag 有读数的累计判据（「累计 +N ≥ N」或「无上次快照」）', /（累计 [+-]?\d+ ≥ \d+）|（无上次快照 ⇒ 先给一次并写快照）/.test(log))
  ok('diag 里不再出现 v0.1.0 的 minor 判据行', !/minor=true（小变化）/.test(log))
  ok('diag 有「enabled=false」行', /enabled=false ⇒ 注入 0 字/.test(log))
  ok('diag 有「family-skip」行', /family-skip（家人会话 ⇒ 注入 0 字）/.test(log))
  ok('diag 有「multi-ambiguous」行', /multi-ambiguous/.test(log))
  ok('diag 有「fail-closed」行', /state\.json 缺失\/坏 ⇒ 注入 0 字（fail-closed）/.test(log))
  ok('diag 有「不在注入范围」行', /不在注入范围（workspace-miss）⇒ 注入 0 字/.test(log))
}

// ── 收尾 ─────────────────────────────────────────────────────────────────
for (const d of effects) { try { d() } catch (e) { /* ignore */ } }
try { rmSync(TMP_HOME, { recursive: true, force: true }) } catch (e) { /* ignore */ }
console.log('\n结果：PASS=' + pass + '  FAIL=' + fails.length)
if (fails.length) {
  console.log('失败项：')
  for (const f of fails) console.log('  - ' + f)
  process.exitCode = 1
} else {
  console.log('全绿 ✅')
  process.exitCode = 0
}
