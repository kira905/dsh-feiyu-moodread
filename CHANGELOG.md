# Changelog

本仓自 0.1.2 起对外（此前只作为本机插件存在，未建仓）。版本号跟 `package.json` 走。

## 0.1.2 - 2026-12-04

**首个公开版本。**

「情绪读数」外挂注入器：**只读**心情插件的 `state.json`，把「读数 → 反应强度」映射表 + 当前读数一行 + 一段口吻样例塞进系统提示。一行 persona 都不碰。零 npm 依赖。

### 当前能力

- 三段式注入：静态说明段（怎么用读数）· 当前读数一行 · 口吻样例段（v0.1.2 起，小剂量 few-shot）。
- 每段都可在 `config.json` 里覆盖，**显式空串 = 关掉该段**（一行回滚）。
- 频控：`reportStep` 累计阈值 + `last.json` 快照（v0.1.1 起不再用 minor 闸门），同一增益不重复播报。
- 只读心情插件的 `state.json` / `config.json`，不 fork、不打补丁。
- 单测 `node _test/test-unit.mjs`（临时 DSH_HOME，零副作用）。

### 说明

- 零 npm 依赖（只用 `node:` 内置模块）；安装 = 把包实体放进 `<DSH_HOME>/profiles/web/node_modules/`，
  并在 profile 的 `dsh.profile.bundles` 里登记（详见 README）。
- 本仓不含依赖本机装配的活体验收脚本（判据写在 README 里，脚本不进仓）。
