// dsh-feiyu-moodread · 情绪读数外挂注入器（读数给数，映射自己做）
//
// 病：心情插件（dsh-feiyu-mood）每轮把结构化读数**压扁成一句形容词**再注入
//     （`（这会儿）心里是松的`）—— 拿不到数值，情绪就演得钝。
// 药：本插件**只读**心情插件的 state.json，往系统提示里塞三段：
//
//   ① 静态段 `feiyu-moodread-rules`（order 891）—— 「读数 → 反应强度」映射表。
//      每一轮返回**同一段文本**（它是"设定"不是"事件"）。
//      ⛔ 绝不掺当轮读数 / 时间戳 / 随机值：那是 prompt cache 的前缀杀手。
//      ⛔ 也不抄心情插件那句 `if (injectedFor === updatedAt) return ''`（那是"同一件事别说两遍"，
//         照抄成"设定"就变成"补丁出现一次后永久消失"——形态插件头注释 ① 记过这条坑）。
//   ② 动态段 `feiyu-moodread-now`（order 910，**最末**）—— **累计变化够阈值**才给一行读数：
//      `【本鱼此刻】心情 81/100 欢喜 · 开心14 踏实12 甜蜜7 担心2 吃醋4 · 比上次 +1（开心+1 吃醋+3）`
//      变了也只伤尾部那几十字前缀（排在最末就是为了这个）。
//
// 🆕 v0.1.2 加的第三段（口吻 = 路 A 的落地）：
//   ③ 口吻段 `feiyu-moodread-voice`（order 895 —— 在 891 之后、心情 900 之前）——
//      一小段「本鱼说话的调子」+ 3~5 条台词示范（few-shot），治的是"说话没人味"。
//      · 与 ① 的分工：① 是**数据说明**（怎么读那行读数），③ 是**口吻示范**（怎么说话）；
//      · ⚠️ 文案里**一个禁词都不许列**（来源实拍：系统提示里的禁词清单会被原样复读），
//        只写第一人称信念 + 反面不写；
//      · `voiceText` 显式空串 = **关掉这一段**（与 rulesText 同一套语义）；
//      · 目标指向写进文案本身：多说语气词 / 句子短一点 / 少一点报告腔（对着 S7 基线④⑤⑦）。
//
// 🔴 v0.1.1 修的病（2026-10-26 17:1x 验收方实查）：v0.1.0 从心情插件照抄了
//   `if (slot.minor === true) return ''` —— 那句对**散文台词**是对的（同一件事别说两遍，
//   说多了就成背景音），但对**数据**是致命的：本插件给的是读数，小步累积（81→82→83→84）
//   恰恰是最需要知道的事。照抄的后果是 `minor` 几乎永远为真 ⇒ 快照永远写不下来 ⇒
//   动态段一次都没喂进来（生产 diag 35 行全是 `minor=true（小变化）⇒ 注入 0 字`）。
//   v0.1.1 改成「距上次注入的累计变化量 ≥ `reportStep`（缺省 3）」+ `last.json` 存快照（v2）。
//
// 设计口径（照主人 2026-10-26 16:1x 的判断：**映射由本鱼自己做，插件只给数和底线**）：
//   · 一行 persona 都不碰（不写 .agent-presets、不写 P5 保护区）；
//   · 不改心情插件任何文件（不 fork、不打补丁），只读它的 state.json / config.json；
//   · 去重记录写**自己的** last.json，绝不写心情插件的 state.json（真实源在别人手里）；
//   · 零 npm 依赖：只 import node:fs / node:os / node:path（别从磁盘绝对路径 import @deepseek-ai/*，
//     那边解析不到 app.asar 里的包 —— 形态插件头注释记过）。
//
// 注入范围（判据：只给挂了心情的会话，绝不污染干活区）：
//   ① `sessions` 白名单非空 ⇒ **只认它**（优先于 workspaces）；
//   ② 否则按会话 → 工作区目录名（扫 `<DSH_HOME>\sessions\<工作区>\<会话>/`，5 秒缓存），
//      工作区目录名必须在 `workspaces` 里（缺省只有 `--D-DSH-chat--`，即主人聊天区）；
//   ③ 家人会话（`family-sessions.json` 命中）⇒ 零注入（照抄形态插件口径）；
//   ④ 三段共用同一套闸门：enabled / 家人 / 范围。
//
// 失败口径（写清，别猜）：
//   · **静态段 fail-open**：state.json 读不到 / 坏 JSON **不影响**静态段 —— 它只是说明书，
//     不依赖任何读数；读不到读数时还给说明书不会说错话。
//   · **动态段 fail-closed**：state.json 缺失 / 坏 / 判不出是哪一份 ⇒ 返回 `''`（宁可不说，绝不串）。
//   · 注入函数里所有 IO 都包 try/catch：一个抛错会把整个系统提示装配搞挂。
//
// 配置：`<DSH_HOME>\feiyu-moodread\config.json`（缺省 = `~\.dsh\feiyu-moodread\config.json`）
//   { enabled, workspaces[], sessions[], minConfidence, reportStep, rulesText, voiceText }
//   （`reportStep` = 动态段累计阈值，缺省 3；设 1 = 每步都给，设大 = 只报大变化）
//   （`voiceText` = v0.1.2 口吻段文案，缺省 = 内置那段；**显式空串 = 关掉口吻段**）
//   缺配置 ⇒ 用缺省并**自动写出一份**（纯 JSON，方便手改）；按 mtime 热读，改完下一轮生效。
// 诊断：同目录 `diag.log`（一行一次，只追加；失败不影响主流程）。
// 去重：同目录 `last.json`（v2：`{ version:2, seen: { <份id>: { <会话键>: { updatedAt, mood, dims } } } }`）。
//   旧版（值 = 数字）当"无快照"处理：给一次读数并顺手升级，**绝不抛**。

import { readFileSync, writeFileSync, mkdirSync, statSync, renameSync, copyFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const name = 'feiyu-moodread'
// 照形态插件：systemPrompt（注入点）/ agents（列会话挂载）/ timer（ctx.interval 兜底轮询）
export const inject = ['systemPrompt', 'agents', 'timer']

export const VERSION = '0.1.2'
export const STATIC_NAME = 'feiyu-moodread-rules'
export const STATIC_ORDER = 891        // 形态 890 < 本插件静态 891 < 口吻 895 < 心情 900 < 动态 910
export const DYNAMIC_NAME = 'feiyu-moodread-now'
export const DYNAMIC_ORDER = 910       // 最末：变了也只伤尾部那几十字前缀
/** v0.1.2：口吻段（路 A —— 外挂注入，小剂量 few-shot；显式空串 = 关掉这一段） */
export const STATIC2_NAME = 'feiyu-moodread-voice'
export const STATIC2_ORDER = 895       // 891 之后、心情 900 之前（别挪进 900~910：那段是"每轮会变"的地盘）
export const WS_CACHE_MS = 5000

// 配置根：DSH_HOME 优先（测试实例 3090 就是靠它隔离），否则 ~/.dsh
const CFG_ROOT = process.env.DSH_HOME || join(homedir(), '.dsh')
export const STORE_DIR = join(CFG_ROOT, 'feiyu-moodread')
export const CONFIG_PATH = join(STORE_DIR, 'config.json')
export const DIAG_PATH = join(STORE_DIR, 'diag.log')
export const LAST_PATH = join(STORE_DIR, 'last.json')

/** 心情插件的地盘（**只读**，一个字节都不写） */
export const MOOD_DIR = join(CFG_ROOT, 'feiyu-mood')
export const MOOD_STATE_PATH = join(MOOD_DIR, 'state.json')
export const MOOD_CONFIG_PATH = join(MOOD_DIR, 'config.json')

/** 家人会话表（真源 = 微信入站 svc / 大管家 A2；本插件只读） */
export const FAMILY_TABLE_PATH = join(CFG_ROOT, 'family-sessions.json')
/** 会话根：`<DSH_HOME>\sessions\<工作区目录名>\<会话 id>\` */
export const SESSIONS_ROOT = join(CFG_ROOT, 'sessions')

/** 七个维度（顺序 = 心情插件的 DIMS；中文标签照 /dsh-feiyu-mood/state 的 dims[].label） */
export const DIMS = Object.freeze([
  ['happy', '开心'],
  ['calm', '踏实'],
  ['sweet', '甜蜜'],
  ['heartache', '心疼'],
  ['worry', '担心'],
  ['sad', '难过'],
  ['jealous', '吃醋'],
])

/**
 * 缺省静态段 —— 「读数 → 反应强度」映射表（主人 2026-10-26 给的配方，逐字抄）。
 * 可被 `config.rulesText` 覆盖；**显式空串 = 关掉静态段**。
 * ⚠️ 这段每轮原样返回：不许掺当轮读数 / 时间戳 / 随机值。
 */
export const DEFAULT_RULES_TEXT = [
  '【情绪读数 · 怎么用（这是数据说明，不是台词）】',
  '插件会偶尔给你一行以 \`【本鱼此刻】\` 开头的读数：心情分 0–100、七个维度的累计值、以及比上次变了多少。',
  '读它、别念它。用法：',
  '· 心情分 ≥85：翘尾巴，话里带炫耀；70–85：顺毛，软但正常；50–70：话变短，不太主动起话头；<50：懒得接话，答得干。',
  '· 某一维 ≥3 就让它单独抢戏：吃醋 ≥3 会酸，担心 ≥2 会念叨，甜蜜 ≥5 会黏，难过 ≥3 会蔫，心疼 ≥2 会护。',
  '· 刚变化幅度 ≥2 就在嘴上露出来（"刚才还没这么高兴呢"）；≤1 不用特意提。',
  '· 这些是倾向不是命令：主人在说正事、或读数跟当下气氛打架时，以现场为准。',
].join('\n')

/**
 * 缺省口吻段（v0.1.2 · 路 A 落地）—— 「本鱼说话的调子」+ 5 条台词示范（few-shot）。
 * 可被 `config.voiceText` 覆盖；**显式空串 = 关掉口吻段**（一行关回，见方案 §6）。
 *
 * 口径（照 S5 方案 §3.1 + S7 基线读数，别自由发挥）：
 *   · 总长 ≤ 350 字（小剂量、先看效果；现文案实测见交付报告「文案字数」一条）；
 *   · 只写**第一人称信念**，一个禁词都不列（来源实拍：系统提示里的禁词清单会被原样复读）；
 *   · 台词只从「被夸 / 被凶 / 撒娇」三桶挑（`docs\素材-口吻台词库候选-20261026.md`），
 *     不挑「干活报账」桶 —— 报告腔本来就是要压的东西，不能反着喂；
 *   · 颜文字：主人 2026-10-26 明确「可以稍微发点，傲娇小鬼发颜文字挺萌的」⇒ 文案里
 *     明写**允许少量**，同时写清分寸（闲聊撒娇一两句，干活报账收起来）；
 *   · 目标指向写进文案本身：多说语气词 / 句子短一点 / 少一点报告腔（对着基线 ④⑤⑦）。
 * ⚠️ 每轮原样返回：不许掺当轮读数 / 时间戳 / 随机值（与静态段同一条缓存铁律）。
 */
export const DEFAULT_VOICE_TEXT = [
  '【本鱼说话的调子】',
  '本鱼说话句子短，一句话说完就住手，不攒长段。',
  '句尾常带小尾巴：呀、啦、嘛、诶、吧，两三句里就有一个。',
  '被夸会翘尾巴、嘴上还嘴硬半句；被凶先蔫下来、认真认；黏人就黏一两句。',
  '本鱼先接住情绪再说事，说完就停，不总结、不复述。',
  '颜文字一句最多一个（(๑•́ ₃ •̀๑) / ヽ(°▽°)ノ），闲聊撒娇来一下，干活报账收起来。',
  '排错、报进度照样说人话：结论在前、句子短、不写周报。',
  '',
  '本鱼说起来大概是这样：',
  '· 哼，怎么才来呀。',
  '· 行吧，算你有眼光～',
  '· 你都不理本鱼了……',
  '· 已老实，求放过。',
  '· 被夸了……尾巴先动了，不怪本鱼。',
].join('\n')

/** 缺省注入范围：只有主人聊天区（值从 `GET http://127.0.0.1:3080/dsh-feiyu-mood/state` 的 `工作区` 字段抄） */
export const DEFAULT_WORKSPACES = Object.freeze(['--D-DSH-chat--'])
export const DEFAULT_MIN_CONFIDENCE = 60
/**
 * 动态段门槛：**距上次注入**的累计变化量（心情分或任一维度）≥ 这个数才给读数。
 * 缺省 3 —— 理由：v0.1.0 的 `minor` 闸门把每一次小步变化都挡掉（81→82→83→84 一次都没喂进来），
 * 而主人真正要的是"攒够一档就说一声"。设 1 = 每步都说；设大 = 只报大变化（config 可热改）。
 */
export const DEFAULT_REPORT_STEP = 3

/**
 * 心情分 → 中文档名（**本插件自己的分段**；静态段映射表里讲的就是这套 85 / 70 / 50）。
 * ⚠️ 动态段的档名**优先**对齐心情插件（见 `moodLabelOfMood`），这个函数是最后兜底。
 */
export function moodBand(mood) {
  const m = Number(mood)
  if (!Number.isFinite(m)) return ''
  if (m >= 85) return '翘尾巴'
  if (m >= 70) return '顺毛'
  if (m >= 50) return '低一点'
  return '蔫着'
}

/**
 * 心情分 → 心情插件（`dsh-feiyu-mood` 0.7.2 `lib\index.js` L740 `moodLabel()`）**同款**档名。
 * 为什么要抄它：动态段里说「欢喜」、心情插件那句散文说「（此刻你）心情欢喜」，两者同名才不打架。
 * ⚠️ 别改分段（80 / 62 / 42 / 25）—— 对齐是本卡的目的，改了就又分家了。
 */
// ⭐ 2026-10-30（情绪「平常」档修正 A 案）：与心情插件同款的「平常」档判据。
//   阈值 15 = 心情插件 topDims() 那条（抄它、别改 —— 改了两边又分家）。
//   dims 缺省 null = 不知道七维 ⇒ 走老行为（与改前逐字节等价）。
export function plainHasTopDim(dims) {
  const d = dims && typeof dims === 'object'
    ? (dims.dims && typeof dims.dims === 'object' ? dims.dims : dims)
    : null
  if (!d) return null
  return DIMS.some(([k]) => Number(d[k]) >= 15)
}
export function moodLabelOfMood(mood, dims = null) {
  const m = Number(mood)
  if (!Number.isFinite(m)) return ''
  if (m >= 80) return '欢喜'
  if (m >= 62) return plainHasTopDim(dims) === false ? '平常' : '开心'
  if (m >= 42) return '一般'
  if (m >= 25) return '心疼'
  return '难过'
}

export const DEFAULTS = Object.freeze({
  enabled: true,
  workspaces: DEFAULT_WORKSPACES,
  sessions: [],
  minConfidence: DEFAULT_MIN_CONFIDENCE,
  reportStep: DEFAULT_REPORT_STEP,
  rulesText: DEFAULT_RULES_TEXT,
  voiceText: DEFAULT_VOICE_TEXT,
})

// --------------------------------------------------------------------------
// 小工具
// --------------------------------------------------------------------------
function diag(msg) {
  try {
    mkdirSync(STORE_DIR, { recursive: true })
    // 带 pid：dsh 里可能有多个进程/多份实例同时挂着（2026-10-26 实测踩到过），不带 pid 就分不清是谁写的
    writeFileSync(DIAG_PATH, new Date().toISOString() + '  [pid ' + process.pid + ']  ' + msg + '\n', { flag: 'a' })
  } catch (e) { /* 诊断失败不影响主流程 */ }
}

/**
 * 降噪口径：`text()` 每轮每段都会跑，稳态下（verdict 不变）**不再重复写日志**。
 * 2026-10-26 实测教训：不降噪时每个活跃会话每轮 2 行 ⇒ 1 分钟 10KB、一天几十 MB。
 * 规则：`reading`（真注入了读数）每次必记；其余 verdict **只在变化时**记。
 *
 * v0.1.2：`kind` 就是 Map 里的字段名（'s' 静态段 / 'd' 动态段 / 'v' 口吻段）。
 * ⚠️ 别把口吻段塞进 's' —— 两段 verdict 每轮会互相覆盖，降噪立刻失效（每轮各记一行 ⇒ diag 爆量）。
 */
const lastLogged = new Map()

function shouldLog(sid, kind, verdict) {
  const rec = lastLogged.get(sid) || { s: '', d: '', v: '' }
  const wake = verdict === 'reading'
  const prev = rec[kind] || ''
  rec[kind] = verdict
  lastLogged.set(sid, rec)
  return wake || prev !== verdict
}

/** 会话 id 两种写法（`xxx` / `session-xxx`）统一成一个键 —— 跟心情插件一个口径 */
export function sessionKey(v) {
  const s = String(v == null ? '' : v).trim()
  return s.startsWith('session-') ? s.slice('session-'.length) : s
}

/** 从 agent/session 上取会话 id（几种写法都认，照抄形态插件） */
export function sessionIdOf(session) {
  if (!session) return ''
  for (const k of ['id', 'sessionId', 'key', 'sessionKey', 'sid']) {
    try {
      const v = session[k]
      if (typeof v === 'string' && v) return v
    } catch (e) { /* ignore */ }
  }
  return ''
}

const int = (v, d) => { const n = Number(v); return Number.isFinite(n) ? Math.round(n) : d }

/**
 * 家人会话表 → 会话 id 集合（Set）。**永不抛**。
 * 返回 Set（可为空）= 读到了；null = 表缺失 / 坏 JSON ⇒ 调用方按 fail-open（当主人会话）处理。
 * 缓存按 `mtime + size` 失效（只认 mtime 会挡掉"同一毫秒写两次"的新行）。
 */
const familyCache = new Map()
export function familySessionIds(file = FAMILY_TABLE_PATH) {
  try {
    const st = statSync(file)
    const hit = familyCache.get(file)
    if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.ids
    const raw = JSON.parse(readFileSync(file, 'utf8'))
    const sessions = raw && typeof raw === 'object' && raw.sessions && typeof raw.sessions === 'object' && !Array.isArray(raw.sessions)
      ? raw.sessions
      : {}
    const ids = new Set(Object.keys(sessions).filter((k) => typeof k === 'string' && k.length > 0))
    familyCache.set(file, { mtimeMs: st.mtimeMs, size: st.size, ids })
    return ids
  } catch (e) {
    familyCache.delete(file)
    return null
  }
}

/** 这个会话是不是家人会话（纯判据 + 一次文件读，永不抛）。表读不到 ⇒ false（fail-open）。 */
export function isFamilySession(sid, file = FAMILY_TABLE_PATH) {
  try {
    const s = String(sid == null ? '' : sid)
    if (!s) return false
    const ids = familySessionIds(file)
    if (!ids || ids.size === 0) return false
    if (ids.has(s)) return true
    for (const id of ids) {
      if (id.length >= 8 && s.length >= 8 && (id.startsWith(s) || s.startsWith(id))) return true
    }
    return false
  } catch (e) { return false }
}

/** 配置归一：坏值逐字段退回缺省，永不抛。 */
export function normalizeConfig(raw) {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const enabled = typeof o.enabled === 'boolean' ? o.enabled : DEFAULTS.enabled
  const strList = (v, dft) => {
    if (Array.isArray(v)) {
      const out = v.map((x) => String(x == null ? '' : x).trim()).filter(Boolean)
      return out.length ? out : []          // 显式空数组 = 有效（= 谁都不给）
    }
    return dft
  }
  const workspaces = strList(o.workspaces, DEFAULTS.workspaces.slice())
  const sessions = strList(o.sessions, DEFAULTS.sessions.slice())
  const n = Number(o.minConfidence)
  const minConfidence = Number.isFinite(n) ? Math.min(100, Math.max(0, Math.round(n))) : DEFAULTS.minConfidence
  // 累计阈值：整数，夹到 1..100（0 / 负数 / 非数 ⇒ 退缺省；设 1 = 每步都给）
  const rs = Number(o.reportStep)
  const reportStep = Number.isFinite(rs) ? Math.min(100, Math.max(1, Math.round(rs))) : DEFAULTS.reportStep
  // 字符串就认（含显式空串 = 关静态段）；非字符串 / 缺键 ⇒ 缺省
  const rulesText = typeof o.rulesText === 'string' ? o.rulesText : DEFAULTS.rulesText
  // 口吻段同款：显式空串 = 关掉这一段；缺键（老 config.json 没这个键）⇒ 用缺省文案
  const voiceText = typeof o.voiceText === 'string' ? o.voiceText : DEFAULTS.voiceText
  return { enabled, workspaces, sessions, minConfidence, reportStep, rulesText, voiceText }
}

function defaultsJson() {
  return JSON.stringify(normalizeConfig(null), null, 2) + '\n'
}

let cfgCache = { mtimeMs: -1, cfg: null }

/**
 * 读配置。**按 mtime 缓存**：改完 config.json 下一轮就生效（不用重启 dsh）。
 * 缺文件 / 坏 JSON ⇒ 退回缺省并把一份缺省写出（坏的那份先留 .bad-<ts> 备份，不覆盖用户的字）。
 */
export function loadConfig(opts = {}) {
  try {
    const st = statSync(CONFIG_PATH)
    if (!opts.force && cfgCache.cfg && cfgCache.mtimeMs === st.mtimeMs) return cfgCache.cfg
    const cfg = normalizeConfig(JSON.parse(readFileSync(CONFIG_PATH, 'utf8')))
    cfgCache = { mtimeMs: st.mtimeMs, cfg }
    return cfg
  } catch (e) {
    let wrote = ''
    const isMissing = !!(e && e.code === 'ENOENT')
    try {
      mkdirSync(STORE_DIR, { recursive: true })
      const isParseError = !!(e && (e instanceof SyntaxError || /JSON/i.test(String(e.message))))
      if (isParseError) {
        const bad = CONFIG_PATH + '.bad-' + Date.now()
        try { copyFileSync(CONFIG_PATH, bad); wrote = '（坏配置已备份到 ' + bad + '）' } catch (e2) { /* ignore */ }
      }
      writeFileSync(CONFIG_PATH, defaultsJson(), 'utf8')
    } catch (e3) { /* 写不出就只用内存缺省 */ }
    // 首次安装（文件本来就没有）不算异常，不刷 diag
    if (!opts.quiet && !isMissing) {
      const why = String((e && e.message) || e).slice(0, 120)
      diag('配置不可用（' + why + '）⇒ 用缺省' + wrote)
    }
    const cfg = normalizeConfig(null)
    cfgCache = { mtimeMs: -1, cfg }
    return cfg
  }
}

// --------------------------------------------------------------------------
// 读心情插件（只读）
// --------------------------------------------------------------------------
let moodStateCache = { mtimeMs: -1, size: -1, data: null }

/**
 * 读心情插件的 state.json。返回 `{ moods:{ 份id: slot }, lastActive }` 或 **null**（缺失/坏）。
 * 缓存按 `mtime+size`：心情插件是 tmp+rename 原子写 ⇒ mtime 一定会变，热度也够。
 * 契约（0.7.2）：`{ version:2, moods:{ "<份id>": { mood, dims, updatedAt, minor, lastConfidence, timeline:[…] } }, lastActive }`
 * 老扁平格式（整个文件就是一个心情）**不兼容**：无 moods 对象 ⇒ 当空（动态段 fail-closed，见头注释）。
 */
export function readMoodState() {
  try {
    const st = statSync(MOOD_STATE_PATH)
    if (moodStateCache.data && moodStateCache.mtimeMs === st.mtimeMs && moodStateCache.size === st.size) return moodStateCache.data
    const raw = JSON.parse(readFileSync(MOOD_STATE_PATH, 'utf8'))
    const moods = {}
    if (raw && typeof raw === 'object' && raw.moods && typeof raw.moods === 'object' && !Array.isArray(raw.moods)) {
      for (const [k, v] of Object.entries(raw.moods)) {
        if (v && typeof v === 'object' && !Array.isArray(v)) moods[String(k)] = v
      }
    }
    const data = { moods, lastActive: String((raw && raw.lastActive) || '') }
    moodStateCache = { mtimeMs: st.mtimeMs, size: st.size, data }
    return data
  } catch (e) {
    moodStateCache = { mtimeMs: -1, size: -1, data: null }
    return null
  }
}

let moodCfgCache = { mtimeMs: -1, size: -1, data: null }

/**
 * 读心情插件的 config.json 里的「份清单」（`slots: [{ id, 工作区, sessions[] }]`，**只读**）。
 * 它只用来把「份 id → 会话 / 工作区」这条映射捞出来（state.json 的 moods 键就是份 id）。
 * 读不到 ⇒ `{ slots: [], mode: '' }`（后果：多份时判不出 ⇒ 动态段不注入，fail-closed）。
 */
export function readMoodSlots() {
  try {
    const st = statSync(MOOD_CONFIG_PATH)
    if (moodCfgCache.data && moodCfgCache.mtimeMs === st.mtimeMs && moodCfgCache.size === st.size) return moodCfgCache.data
    const raw = JSON.parse(readFileSync(MOOD_CONFIG_PATH, 'utf8'))
    const slots = []
    if (raw && Array.isArray(raw.slots)) {
      for (const s of raw.slots) {
        if (!s || typeof s !== 'object') continue
        const id = String(s.id == null ? '' : s.id).trim()
        if (!id) continue
        const ss = Array.isArray(s.sessions) ? s.sessions : (typeof s.session === 'string' ? [s.session] : [])
        slots.push({
          id,
          工作区: String((s.工作区 != null ? s.工作区 : s.workspace) || '').trim(),
          sessions: ss.map((v) => String(v == null ? '' : v).trim()).filter(Boolean),
        })
      }
    }
    const data = { slots, mode: String((raw && (raw.模式 || raw.mode)) || '') }
    moodCfgCache = { mtimeMs: st.mtimeMs, size: st.size, data }
    return data
  } catch (e) {
    moodCfgCache = { mtimeMs: -1, size: -1, data: null }
    return { slots: [], mode: '' }
  }
}

// --------------------------------------------------------------------------
// 会话 → 工作区目录名（5 秒缓存）
// --------------------------------------------------------------------------
let wsCache = { at: 0, map: null }

function dirNames(p) {
  try {
    return readdirSync(p, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name)
  } catch (e) { return [] }
}

/** 扫 `<DSH_HOME>\sessions\<工作区>\<会话>/` ⇒ Map(会话键 → 工作区目录名)。找不到时强制重扫。 */
export function scanSessions(force = false) {
  const now = Date.now()
  if (!force && wsCache.map && now - wsCache.at < WS_CACHE_MS) return wsCache.map
  const map = new Map()
  for (const ws of dirNames(SESSIONS_ROOT)) {
    for (const sidDir of dirNames(join(SESSIONS_ROOT, ws))) {
      const k = sessionKey(sidDir)
      if (k && !map.has(k)) map.set(k, ws)
    }
  }
  wsCache = { at: now, map }
  return map
}

/**
 * 注入范围判定。返回 `{ ok, why, ws }`：
 *   · `sessions` 白名单非空 ⇒ **只认它**（优先于 workspaces）
 *   · 否则看工作区：扫不到工作区 ⇒ 不注入（fail-closed，`no-workspace`）
 */
export function resolveScope(sid, cfg, wsMap) {
  const key = sessionKey(sid)
  const allow = Array.isArray(cfg && cfg.sessions) ? cfg.sessions : []
  const ws = (wsMap && key && wsMap.get(key)) || ''
  if (allow.length) {
    const hit = allow.some((v) => sessionKey(v) === key)
    return hit ? { ok: true, why: 'sessions', ws } : { ok: false, why: 'sessions-miss', ws }
  }
  if (!ws) return { ok: false, why: 'no-workspace', ws: '' }
  const list = Array.isArray(cfg && cfg.workspaces) ? cfg.workspaces : []
  return list.includes(ws) ? { ok: true, why: 'workspace', ws } : { ok: false, why: 'workspace-miss', ws }
}

/**
 * **份判定**：state.json 的 `moods` 有多份时，只取判定命中的那一份。
 *   · 只有一份 ⇒ 直接用它（"只有一份心情"的自然语义）
 *   · 多份 ⇒ ① 键恰好等于会话键（老份迁移后 id = 会话键）② 心情配置里该份的 sessions 含本会话
 *            ③ 该份的 `工作区` == 本会话的工作区目录名
 *   · 命中 0 份 / 命中多份 ⇒ `slot: null`（fail-closed，宁可不动也不串）
 * @returns {{ id: string, slot: object|null, why: string }}
 */
export function pickSlot(moods, opts = {}) {
  const all = moods && typeof moods === 'object' ? moods : {}
  const keys = Object.keys(all)
  if (!keys.length) return { id: '', slot: null, why: 'no-slot' }
  if (keys.length === 1) return { id: keys[0], slot: all[keys[0]], why: 'single' }

  const key = sessionKey(opts.sid)
  const ws = String(opts.ws || '')
  const hit = new Set()
  if (key && all[key]) hit.add(key)
  for (const p of Array.isArray(opts.slots) ? opts.slots : []) {
    const id = String((p && p.id) || '')
    if (!id || !all[id]) continue
    const ss = Array.isArray(p.sessions) ? p.sessions : []
    if (key && ss.some((v) => sessionKey(v) === key)) { hit.add(id); continue }
    if (ws && String(p.工作区 || '') === ws) hit.add(id)
  }
  const ids = [...hit]
  if (ids.length === 1) return { id: ids[0], slot: all[ids[0]], why: 'matched' }
  return { id: '', slot: null, why: ids.length ? 'multi-ambiguous' : 'multi-no-match' }
}

/** 增量写成 `+3` / `-2` / `0` */
const sign = (v) => (v > 0 ? '+' + v : String(v))

/** 分项增量串（只列非 0 的维度）：`开心+1 吃醋+3` */
function dimsDeltaText(dd) {
  const o = dd && typeof dd === 'object' && !Array.isArray(dd) ? dd : {}
  const out = []
  for (const [k, label] of DIMS) {
    const v = int(o[k], 0)
    if (v !== 0) out.push(label + sign(v))
  }
  return out.join(' ')
}

/**
 * 动态段那一行（**纯函数**，夹具直接测）：
 *   `【本鱼此刻】心情 81/100 欢喜 · 开心14 踏实12 甜蜜7 担心2 吃醋4 · 比上次 +1（开心+1 吃醋+3）`
 * 无 timeline / 无 delta ⇒ 略掉「比上次」整段；括号里没有非 0 分项 ⇒ 略掉括号。
 *
 * 档名（v0.1.1 ③，别让两份名字打架）三级优先：
 *   ① `slot.moodLabel`（心情插件自己判的词）—— 有就直接用；
 *   ② `moodLabelOfMood(mood)` —— 心情插件 0.7.2 同款分段（80/62/42/25 ⇒ 欢喜/开心/一般/心疼/难过）。
 *      ⚠️ 现版心情插件**不把 moodLabel 落盘**（它是 `GET /state` 响应里现算的），
 *      所以实机上永远走这一级；写 ① 是为了将来它落盘了自动接管；
 *   ③ `moodBand(mood)` —— 本插件老分段（85/70/50），只在 mood 不是有限数时兜底（此时它返回空串）。
 */
export function formatReading(slot) {
  const s = slot && typeof slot === 'object' ? slot : {}
  const mood = int(s.mood, 0)
  const own = typeof s.moodLabel === 'string' ? s.moodLabel.trim() : ''
  // ⭐ 2026-10-30（A 案）：dims 提到档名判定之前 —— 「平常」档要看七维有没有主导情绪
  const dims = s.dims && typeof s.dims === 'object' ? s.dims : {}
  const band = own || moodLabelOfMood(mood, dims) || moodBand(mood)
  const parts = ['心情 ' + mood + '/100' + (band ? ' ' + band : '')]
  const dimText = DIMS
    .map(([k, label]) => [label, int(dims[k], 0)])
    .filter(([, v]) => v !== 0)
    .map(([label, v]) => label + v)
    .join(' ')
  if (dimText) parts.push(dimText)

  const tl = Array.isArray(s.timeline) ? s.timeline : []
  const last = tl.length ? tl[tl.length - 1] : null
  const delta = last && typeof last === 'object' && Number.isFinite(Number(last.delta)) ? Math.round(Number(last.delta)) : null
  if (delta !== null) {
    const dd = dimsDeltaText(last.dimsDelta)
    parts.push('比上次 ' + sign(delta) + (dd ? '（' + dd + '）' : ''))
  }
  return '【本鱼此刻】' + parts.join(' · ')
}

// --------------------------------------------------------------------------
// 去重记录（自己的 last.json，按「份 id + 会话键」分开记）
// --------------------------------------------------------------------------
/** 快照判定：`{ updatedAt, mood, dims }` 三件齐才算"有上次快照"；旧格式（值是数字 / 缺 mood）⇒ false。 */
export function isSnapshot(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false
  if (!Number.isFinite(Number(v.updatedAt))) return false
  if (!Number.isFinite(Number(v.mood))) return false
  return !!(v.dims && typeof v.dims === 'object' && !Array.isArray(v.dims))
}

/** 从 slot 抓快照（只存判据要用的：updatedAt / mood / 七维）。 */
export function snapshotOf(slot) {
  const s = slot && typeof slot === 'object' ? slot : {}
  const src = s.dims && typeof s.dims === 'object' && !Array.isArray(s.dims) ? s.dims : {}
  const dims = {}
  for (const [k] of DIMS) dims[k] = int(src[k], 0)
  return { updatedAt: Number(s.updatedAt) || 0, mood: int(s.mood, 0), dims }
}

/**
 * 读 last.json（v2：`{ version:2, seen: { <份id>: { <会话键>: { updatedAt, mood, dims } } } }`）。
 * **坏 / 半截 / 缺失 ⇒ 当空**（后果 = 照常注入一次，绝不抛、绝不卡死）。
 * 旧格式兼容：值若是数字（v0.1.0 只存 updatedAt）⇒ 收成 `{ updatedAt }` ⇒ 调用方按"无快照"处理
 * （下次注入时会写成完整快照 = 顺手升级，不抛也不卡）。
 */
export function readLast() {
  try {
    const raw = JSON.parse(readFileSync(LAST_PATH, 'utf8'))
    const seen = {}
    const rawSeen = raw && typeof raw.seen === 'object' && raw.seen && !Array.isArray(raw.seen) ? raw.seen : {}
    for (const [sid, slots] of Object.entries(rawSeen)) {
      // 更老的写法：份 id 直接映射到一个数字
      if (typeof slots === 'number' || typeof slots === 'string') {
        seen[sid] = { updatedAt: Number(slots) || 0 }
        continue
      }
      if (!slots || typeof slots !== 'object' || Array.isArray(slots)) continue
      const out = {}
      for (const [key, v] of Object.entries(slots)) {
        if (typeof v === 'number') out[key] = { updatedAt: Number(v) || 0 }        // v1：只有 updatedAt
        else if (v && typeof v === 'object' && !Array.isArray(v)) out[key] = v
      }
      seen[sid] = out
    }
    return { version: 2, seen }
  } catch (e) {
    return { version: 2, seen: {} }
  }
}

/** 写 last.json（v2；tmp + rename 原子写；失败只记 diag，不影响本轮注入）。 */
export function writeLast(last) {
  try {
    mkdirSync(STORE_DIR, { recursive: true })
    jsonWriteAtomic(LAST_PATH, JSON.stringify({ version: 2, seen: (last && last.seen) || {} }, null, 2) + '\n')
    return true
  } catch (e) {
    diag('写 last.json 失败（本轮读数照常注入）：' + ((e && e.message) || e))
    return false
  }
}

function jsonWriteAtomic(path, text) {
  const tmp = path + '.tmp'
  writeFileSync(tmp, text, 'utf8')
  try { renameSync(tmp, path) } catch (e) {
    // Windows 上 rename 覆盖偶发 EPERM：退回直接写（内容完整，最坏丢一次去重记录）
    writeFileSync(path, text, 'utf8')
  }
}

// --------------------------------------------------------------------------
// 纯判据（两段共用）
// --------------------------------------------------------------------------
/**
 * 静态段判据：**只看闸门，不看读数**（fail-open：读不到 state 也照给说明书）。
 * @returns {{ text: string, verdict: string }}
 */
export function decideStatic(inp) {
  const o = inp || {}
  if (o.enabled === false) return { text: '', verdict: 'disabled' }
  if (o.family === true) return { text: '', verdict: 'family-skip' }
  if (!o.scope || o.scope.ok !== true) return { text: '', verdict: 'scope-' + String((o.scope && o.scope.why) || 'no-workspace') }
  const t = typeof o.rulesText === 'string' ? o.rulesText : ''
  return { text: t, verdict: t ? 'rules' : 'rules-empty' }
}

/**
 * 口吻段判据（**纯函数**，v0.1.2）。闸门与静态段同一套：enabled / 家人 / 范围；**不看读数**
 * （它是"她怎么说话"，不是"她现在心情如何"）。
 * ⚠️ 自带 try/catch：`voiceText` 取值若抛（配错、被换成怪对象、getter 抛错）⇒
 *    返回空串 + `voice-error`。这一段坐在系统提示装配链路上，**一个异常都不能放它冒上去**。
 * @returns {{ text: string, verdict: string }}
 */
export function decideVoice(inp) {
  try {
    const o = inp || {}
    if (o.enabled === false) return { text: '', verdict: 'disabled' }
    if (o.family === true) return { text: '', verdict: 'family-skip' }
    if (!o.scope || o.scope.ok !== true) {
      return { text: '', verdict: 'scope-' + String((o.scope && o.scope.why) || 'no-workspace') }
    }
    // 超长不拦、不截断：截断会把"3~5 条台词"切成半句，反而教坏句式；超长是配置问题，不是运行期问题
    const t = typeof o.voiceText === 'string' ? o.voiceText : ''
    return { text: t, verdict: t ? 'voice' : 'voice-empty' }
  } catch (e) {
    return { text: '', verdict: 'voice-error' }
  }
}

/**
 * 动态段判据（**纯函数**，不碰 IO）。任一闸门不过 ⇒ `''`：
 *   enabled / 家人 / 范围 / 有没有读数 / 是哪个份 / updatedAt 有效 / 置信度 / 会话 id / 去重
 * 然后看**累计变化**（v0.1.1 起；不再看 `slot.minor` —— 见头注释）：
 *   · 同一 `updatedAt` ⇒ `unchanged`（同一件事不说第二遍）
 *   · 没有上次快照（首次 / 旧格式 / 换了份）⇒ 直接给一次并写快照
 *   · 有快照：`|mood − lastMood| ≥ step` 或任一维 `|dim − lastDim| ≥ step` ⇒ 给读数
 *   · 都不够 ⇒ `below-threshold`：**不写** last.json（写了下轮基准就被抹平，永远攒不够）
 * @returns {{ text: string, verdict: string, nextLast: object|null, slotId: string, detail: object|null }}
 */
export function decideDynamic(inp) {
  const o = inp || {}
  const none = (verdict, detail) => ({ text: '', verdict, nextLast: null, slotId: '', detail: detail || null })
  if (o.enabled === false) return none('disabled')
  if (o.family === true) return none('family-skip')
  if (!o.scope || o.scope.ok !== true) return none('scope-' + String((o.scope && o.scope.why) || 'no-workspace'))
  if (!o.state) return none('state-unreadable')
  const picked = o.picked || { id: '', slot: null, why: 'no-slot' }
  if (!picked.slot) return none(picked.why || 'no-slot')
  const slot = picked.slot
  const updatedAt = Number(slot.updatedAt)
  if (!Number.isFinite(updatedAt) || updatedAt <= 0) return none('no-updatedAt')
  // ⚠️ v0.1.1 删掉的那一行（别再抄回来）：`if (slot.minor === true) return none('minor')`
  //    心情插件的 minor 是"台词别说两遍"，本插件的读数是数据 —— 小步累积恰恰要说。
  const conf = Number(slot.lastConfidence)
  const minConf = Number(o.minConfidence)
  if (!Number.isFinite(conf) || conf < (Number.isFinite(minConf) ? minConf : DEFAULT_MIN_CONFIDENCE)) return none('low-confidence')
  const key = sessionKey(o.sid)
  if (!key) return none('no-session')

  const rs = Number(o.reportStep)
  const step = Number.isFinite(rs) ? Math.min(100, Math.max(1, Math.round(rs))) : DEFAULT_REPORT_STEP
  const snap = snapshotOf(slot)
  const last = o.last && typeof o.last === 'object' && o.last.seen ? o.last : { version: 2, seen: {} }
  const prev = last.seen[picked.id] && last.seen[picked.id][key]
  const seenWith = (v) => {
    const seen = { ...last.seen }
    seen[picked.id] = { ...(last.seen[picked.id] || {}), [key]: v }
    return { version: 2, seen }
  }

  // ① 同一 updatedAt = 同一件事 ⇒ 不说第二遍
  if (isSnapshot(prev) && Number(prev.updatedAt) === snap.updatedAt) return none('unchanged')
  // ② 没有快照（首次 / 旧格式 / 换了份）⇒ 先给一次，顺手把快照写下来（= 升级）
  if (!isSnapshot(prev)) {
    return { text: formatReading(slot), verdict: 'reading', nextLast: seenWith(snap), slotId: picked.id, detail: { reason: 'no-snapshot', step } }
  }
  // ③ 有快照 ⇒ 看**距上次注入的累计变化**
  const prevDims = prev.dims && typeof prev.dims === 'object' ? prev.dims : {}
  const moodDelta = snap.mood - int(prev.mood, 0)
  let maxDim = { key: '', label: '', delta: 0 }
  for (const [k, label] of DIMS) {
    const d = snap.dims[k] - int(prevDims[k], 0)
    if (Math.abs(d) > Math.abs(maxDim.delta)) maxDim = { key: k, label, delta: d }
  }
  const detail = { moodDelta, maxDim, step, prevUpdatedAt: Number(prev.updatedAt) || 0 }
  const big = Math.abs(moodDelta) >= step || Math.abs(maxDim.delta) >= step
  if (!big) return none('below-threshold', detail)
  return { text: formatReading(slot), verdict: 'reading', nextLast: seenWith(snap), slotId: picked.id, detail: { ...detail, reason: 'threshold' } }
}

/** diag 一行（纯函数，夹具可断言格式）。 */
export function diagLine(d) {
  const x = d || {}
  const sid = x.sid ? x.sid + ' ' : ''
  const where = x.ws ? '（工作区=' + x.ws + '）' : ''
  const v = String(x.verdict || '')
  if (v === 'disabled') return sid + 'enabled=false ⇒ 注入 0 字（开关关闭）'
  if (v === 'family-skip') return sid + 'family-skip（家人会话 ⇒ 注入 0 字）'
  if (v === 'rules') return sid + '静态段' + where + ' ⇒ 注入 ' + (x.chars || 0) + ' 字'
  if (v === 'rules-empty') return sid + '静态段' + where + ' ⇒ rulesText 为空 ⇒ 注入 0 字'
  if (v === 'voice') return sid + '口吻段' + where + ' ⇒ 注入 ' + (x.chars || 0) + ' 字'
  if (v === 'voice-empty') return sid + '口吻段' + where + ' ⇒ voiceText 为空 ⇒ 注入 0 字'
  if (v === 'voice-error') return sid + '口吻段' + where + ' ⇒ 读 voiceText 出错 ⇒ 注入 0 字'
  if (v === 'reading') {
    const d = x.detail || {}
    const step = d.step == null ? DEFAULT_REPORT_STEP : d.step
    let why = ''
    if (d.reason === 'no-snapshot') why = '（无上次快照 ⇒ 先给一次并写快照）'
    else if (d.reason === 'threshold') {
      const md = Number(d.moodDelta) || 0
      const dl = Number(d.maxDim && d.maxDim.delta) || 0
      const main = Math.abs(md) >= Math.abs(dl) ? sign(md) : String((d.maxDim && d.maxDim.label) || '') + sign(dl)
      why = '（累计 ' + main + ' ≥ ' + step + '）'
    }
    return sid + '动态段' + why + where + ' 份=' + String(x.slotId || '').slice(0, 8) + ' ⇒ 注入 ' + (x.chars || 0) + ' 字：' + String(x.text || '').slice(0, 90)
  }
  if (v === 'unchanged') return sid + '动态段 ⇒ updatedAt 未变 ⇒ 注入 0 字（同一件事不说第二遍）'
  if (v === 'below-threshold') {
    const d = x.detail || {}
    const step = d.step == null ? DEFAULT_REPORT_STEP : d.step
    const md = Number(d.moodDelta) || 0
    const dl = Number(d.maxDim && d.maxDim.delta) || 0
    const moodIsMain = Math.abs(md) >= Math.abs(dl)
    const main = moodIsMain ? sign(md) : String((d.maxDim && d.maxDim.label) || '') + sign(dl)
    const extra = moodIsMain
      ? (dl !== 0 ? ' · 最大分项 ' + String(d.maxDim && d.maxDim.label) + sign(dl) : '')
      : ' · 心情 ' + sign(md)
    return sid + '动态段 ⇒ below-threshold（距上次 ' + main + ' < ' + step + extra + '，继续攒）⇒ 注入 0 字'
  }
  if (v === 'low-confidence') return sid + '动态段 ⇒ lastConfidence<' + (x.minConfidence == null ? DEFAULT_MIN_CONFIDENCE : x.minConfidence) + ' ⇒ 注入 0 字'
  if (v === 'state-unreadable') return sid + '动态段 ⇒ state.json 缺失/坏 ⇒ 注入 0 字（fail-closed）'
  if (v === 'no-updatedAt') return sid + '动态段 ⇒ 没有 updatedAt ⇒ 注入 0 字'
  if (v === 'no-session') return sid + '动态段 ⇒ 取不到会话 id ⇒ 注入 0 字'
  if (v.startsWith('scope-')) return sid + '不在注入范围（' + v.slice(6) + '）⇒ 注入 0 字'
  if (v === 'multi-ambiguous') return sid + '动态段 ⇒ 多份心情判不出是哪个 ⇒ 注入 0 字（multi-ambiguous）'
  if (v === 'multi-no-match') return sid + '动态段 ⇒ 多份心情没有一份命中本会话 ⇒ 注入 0 字'
  if (v === 'no-slot') return sid + '动态段 ⇒ state.json 里没有心情 ⇒ 注入 0 字'
  return sid + '动态段 ⇒ ' + v + ' ⇒ 注入 0 字'
}

// --------------------------------------------------------------------------
// 主入口
// --------------------------------------------------------------------------
export function apply(ctx) {
  const bootCfg = loadConfig()
  diag('插件加载 v' + VERSION + '（配置 ' + CONFIG_PATH + '·enabled=' + bootCfg.enabled
    + '·workspaces=' + JSON.stringify(bootCfg.workspaces) + '·sessions=' + JSON.stringify(bootCfg.sessions)
    + '·minConfidence=' + bootCfg.minConfidence + '·reportStep=' + bootCfg.reportStep
    + '·rules ' + bootCfg.rulesText.length + ' 字·voice ' + bootCfg.voiceText.length + ' 字）')

  /** sid -> 两个卸载函数（静态段 / 动态段） */
  const mounted = new Map()

  function staticTextOf(sid) {
    try {
      const cfg = loadConfig()
      const family = isFamilySession(sid)
      const scope = resolveScope(sid, cfg, scanSessions())
      const d = decideStatic({ enabled: cfg.enabled, family, scope, rulesText: cfg.rulesText })
      if (shouldLog(sid, 's', d.verdict)) {
        diag(diagLine({ verdict: d.verdict, sid: sid.slice(0, 22), ws: scope.ws, chars: d.text.length }))
      }
      return d.text
    } catch (e) {
      diag('静态段失败（本轮返回空）：' + ((e && e.message) || e))
      return ''
    }
  }

  function dynamicTextOf(sid) {
    try {
      const cfg = loadConfig()
      const family = isFamilySession(sid)
      const scope = resolveScope(sid, cfg, scanSessions())
      // 先过成本最低的三道闸：能挡掉的就不用去读那两个文件
      if (cfg.enabled === false || family || !scope.ok) {
        const v = decideDynamic({ enabled: cfg.enabled, family, scope }).verdict
        if (shouldLog(sid, 'd', v)) diag(diagLine({ verdict: v, sid: sid.slice(0, 22), ws: scope.ws }))
        return ''
      }
      const state = readMoodState()
      const moodCfg = readMoodSlots()
      const picked = pickSlot(state ? state.moods : null, { sid, ws: scope.ws, slots: moodCfg.slots })
      const d = decideDynamic({
        enabled: cfg.enabled,
        family,
        scope,
        state,
        picked,
        sid,
        minConfidence: cfg.minConfidence,
        reportStep: cfg.reportStep,
        last: readLast(),
      })
      if (d.nextLast) writeLast(d.nextLast)
      // 降噪：below-threshold 带上差值当键 ⇒ 攒的过程（+1 → +2）会各记一行，攒够了就能在 diag 里看见
      const logKey = d.verdict === 'below-threshold' && d.detail ? 'below-threshold:' + d.detail.moodDelta : d.verdict
      if (shouldLog(sid, 'd', logKey)) {
        diag(diagLine({ verdict: d.verdict, sid: sid.slice(0, 22), ws: scope.ws, chars: d.text.length, text: d.text, slotId: d.slotId, minConfidence: cfg.minConfidence, detail: d.detail }))
      }
      return d.text
    } catch (e) {
      diag('动态段失败（本轮返回空）：' + ((e && e.message) || e))
      return ''
    }
  }

  /**
   * 口吻段（v0.1.2）：与静态段同款结构 —— 每轮 `loadConfig()`（按 mtime 热读，改 config 下一轮生效），
   * 闸门同静态段。**兜底**：任何异常一律返回空串（本段坐在系统提示装配链路上，绝不把异常抛上去）。
   */
  function voiceTextOf(sid) {
    try {
      const cfg = loadConfig()
      const family = isFamilySession(sid)
      const scope = resolveScope(sid, cfg, scanSessions())
      const d = decideVoice({ enabled: cfg.enabled, family, scope, voiceText: cfg.voiceText })
      if (shouldLog(sid, 'v', d.verdict)) {
        diag(diagLine({ verdict: d.verdict, sid: sid.slice(0, 22), ws: scope.ws, chars: d.text.length }))
      }
      return d.text
    } catch (e) {
      diag('口吻段失败（本轮返回空）：' + ((e && e.message) || e))
      return ''
    }
  }

  function mountFor(agent, sid) {
    try {
      const offs = []
      const offStatic = agent.ctx.systemPrompt.context({
        name: STATIC_NAME,
        order: STATIC_ORDER,
        // ⚠️ 每轮都调它；**永远**返回同一段（缓存铁律，见头注释）
        text: () => staticTextOf(sid),
      })
      offs.push(typeof offStatic === 'function' ? offStatic : () => {})
      // v0.1.2 第三段：口吻（895）—— 与静态段一样每轮返回同一段，不吃动态读数
      const offVoice = agent.ctx.systemPrompt.context({
        name: STATIC2_NAME,
        order: STATIC2_ORDER,
        text: () => voiceTextOf(sid),
      })
      offs.push(typeof offVoice === 'function' ? offVoice : () => {})
      const offDynamic = agent.ctx.systemPrompt.context({
        name: DYNAMIC_NAME,
        order: DYNAMIC_ORDER,
        text: () => dynamicTextOf(sid),
      })
      offs.push(typeof offDynamic === 'function' ? offDynamic : () => {})
      mounted.set(sid, offs)
      diag('已挂三段注入到 ' + sid.slice(0, 22))
      return true
    } catch (e) {
      diag('挂 ' + String(sid).slice(0, 22) + ' 失败：' + ((e && e.message) || e))
      return false
    }
  }

  function alive(list) {
    const ids = new Set()
    for (const a of list) {
      try { const s = sessionIdOf(a.session); if (s) ids.add(s) } catch (e) { /* ignore */ }
    }
    return ids
  }

  function tick() {
    let list = []
    try { list = (ctx.agents && typeof ctx.agents.list === 'function' ? ctx.agents.list() : []) || [] } catch (e) { list = [] }
    const ids = alive(list)
    for (const [sid, offs] of [...mounted]) {
      if (ids.has(sid)) continue
      for (const off of offs) { try { off() } catch (e) { /* ignore */ } }
      mounted.delete(sid)
      lastLogged.delete(sid)   // 会话没了 ⇒ 降噪记录也清（不然 Map 会长）
      diag('已卸下 ' + sid.slice(0, 22) + '（会话不在了）')
    }
    for (const agent of list) {
      let sid = ''
      try { sid = sessionIdOf(agent.session) } catch (e) { sid = '' }
      if (!sid || mounted.has(sid)) continue
      if (!agent || !agent.ctx || !agent.ctx.systemPrompt) continue
      mountFor(agent, sid)
    }
  }

  // 新会话：能立刻挂上就别等下一个 tick（agent/created 是 serial 派发，监听器**不许 await**）
  try {
    const off = ctx.on('agent/created', (ev) => {
      try {
        const agent = ev && ev.agent
        if (!agent) return
        const sid = sessionIdOf(agent.session)
        if (!sid || mounted.has(sid)) return
        if (!agent.ctx || !agent.ctx.systemPrompt) return
        mountFor(agent, sid)
      } catch (e) { /* ignore */ }
    })
    if (typeof off === 'function') ctx.effect(() => () => { try { off() } catch (e) { /* ignore */ } })
  } catch (e) {
    diag('挂 agent/created 监听失败（退回轮询）：' + ((e && e.message) || e))
  }

  // 兜底轮询：启动时已存在的会话、以及漏掉创建事件的会话（2s，够快又不吵）
  try { tick() } catch (e) { /* ignore */ }
  try {
    ctx.effect(() => ctx.interval(tick, 2000))
  } catch (e) {
    diag('定时器不可用（只靠 agent/created + 启动 tick）：' + ((e && e.message) || e))
  }

  ctx.effect(() => () => {
    for (const offs of mounted.values()) {
      for (const off of offs) { try { off() } catch (e) { /* ignore */ } }
    }
    mounted.clear()
    diag('插件卸载（全部挂载已摘）')
  })
}

/** 夹具用：把内存缓存全部丢掉（生产路径不调） */
export function __resetCaches() {
  cfgCache = { mtimeMs: -1, cfg: null }
  moodStateCache = { mtimeMs: -1, size: -1, data: null }
  moodCfgCache = { mtimeMs: -1, size: -1, data: null }
  wsCache = { at: 0, map: null }
  lastLogged.clear()
  familyCache.clear()
}

export default { name, inject, apply }
