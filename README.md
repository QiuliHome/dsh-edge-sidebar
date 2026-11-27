<div align="center">

# DSH Edge Sidebar

**Run DeepSeek Harness (DSH) in the Edge side panel — with a browser bridge that lets your DSH agent read and operate the pages you're browsing.**

简体中文 | [English](#english)

</div>

---

## 中文

在 Microsoft Edge 侧边栏中使用本机 [DeepSeek Harness](https://www.deepseek.com)（DSH）Web 界面，并附带一个**浏览器桥接**：DSH Agent 可以直接读取你正在浏览的网页内容、点击、填表、执行页面 JS —— 全程保留真实登录态，无需另起 Playwright。

### 功能

- 🪟 **侧边栏 DSH**：Edge 侧边栏内嵌完整 DSH Web GUI，随 browsing 随时可用
- 🔐 **自动认证**：本地铸造 DSH 会话 Cookie（与 DSH 服务端算法一致，HMAC-SHA256），无需每次粘贴 token URL
- 🔄 **自愈**：DSH 桌面端重启后端口变化，扩展自动扫描本机端口找回
- 📄 **问本页**：一键读取当前网页（标题/正文/链接/表单字段）并填入 DSH 输入框
- 🤖 **Agent 可控浏览器**：`dsh-browser` 命令行让 DSH Agent `read / click / fill / eval / open` 任意页面
- 🌓 明暗主题自适应

### 架构

```
DSH Agent ──运行 dsh-browser──▶ 桥接服务(127.0.0.1:65400)
                                    ▲│ 扩展每 1.5s 轮询取任务 / 推回结果
                                    │▼
                              Edge 扩展 Service Worker
                                    │ content script
                              你正在浏览的网页
```

- **扩展**（`extension/`）：MV3，侧边栏 + 自动认证 + 标签页桥接
- **桥接服务**（`bridge/`）：Node 无依赖单文件，HTTP API + 任务队列
- 安全：全部通信仅限 `127.0.0.1` 回环 + 本机 token；不采集任何数据

### 安装

#### 方式 A：一键脚本（推荐）

1. 下载 Release 中的 `DSH-Webextensions-<ver>.zip` 并解压
2. 双击 `start-all.cmd`（启动桥接服务 + 带扩展的 Edge）
3. Edge 会提示加载扩展，确认后点工具栏 **DSH 图标** 打开侧边栏

或使用安装脚本（复制到固定目录 + 创建桌面快捷方式 + 注册开机自启计划任务）：

```powershell
powershell -ExecutionPolicy Bypass -File scripts\install.ps1
```

#### 方式 B：手动加载（开发者模式）

1. Edge 打开 `edge://extensions`，开启左下角 **开发人员模式**
2. **加载解压缩的扩展** → 选择 `extension/` 文件夹
3. 启动桥接服务：`node bridge/bridge.js`（或双击 `start-bridge.cmd`）

#### 首次认证

扩展不内置任何凭据。两种方式任选：

- **Token URL**：从 DSH 桌面端复制带 `?token=...` 的地址，用 Edge 打开一次 —— 扩展会读取浏览器里的 DSH 会话 Cookie
- **会话密钥**：把 `%USERPROFILE%\.dsh\.credentials.yaml` 里 `records › client-connection/browser-session › payload › secret` 的值粘贴到扩展 ⚙ 设置（推荐，29 天免维护）

### 让 DSH Agent 操作浏览器

DSH 会话终端里运行（详细命令见 [`bridge/BRIDGE.md`](bridge/BRIDGE.md)）：

```cmd
bridge\dsh-browser.cmd read                  :: 读取当前页面（标题/正文/链接/表单）
bridge\dsh-browser.cmd fill "#kw" "关键词"    :: 填表单
bridge\dsh-browser.cmd click "#su"           :: 点击
bridge\dsh-browser.cmd eval "document.title" :: 执行页面 JS
bridge\dsh-browser.cmd tabs                  :: 列出标签页
bridge\dsh-browser.cmd open "https://..."    :: 打开新标签页
```

### 环境要求

| 组件 | 要求 |
|---|---|
| Edge | 110+（MV3 sidePanel 支持） |
| DSH | DeepSeek Harness 桌面版，Web GUI 已启用 |
| Node.js | 18+（仅桥接服务需要，扩展本身不需要） |
| 系统 | Windows 10/11 |

### 隐私与安全

- 所有通信仅限 `127.0.0.1` 回环；桥接服务不接受外部连接
- 会话凭据只保存在本机（扩展 storage / 桥接 token 文件），不上传任何服务器
- 扩展无远程代码加载，无遥测

---

<a id="english"></a>

## English

Run the local [DeepSeek Harness](https://www.deepseek.com) (DSH) Web UI inside the Microsoft Edge side panel, with a **browser bridge** that lets your DSH agent read the pages you browse, click, fill forms, and execute page JS — using your real login state, no separate Playwright instance.

### Features

- 🪟 DSH in the Edge side panel, always available while browsing
- 🔐 Automatic local authentication (mint the DSH session cookie locally, HMAC-SHA256, same algorithm as the DSH server)
- 🔄 Self-healing: rescans local ports when the DSH desktop app restarts on a new port
- 📄 "Ask this page": one click reads the current page (title/text/links/forms) into the DSH composer
- 🤖 Agent-controllable browser via the `dsh-browser` CLI (`read / click / fill / eval / open`)
- 🌓 Light/dark theme aware

### Install

**Option A — one-click scripts**: download the release zip, extract, run `start-all.cmd`.

**Option B — manual**: load `extension/` via `edge://extensions` → Developer mode → *Load unpacked*; then run `node bridge/bridge.js`.

**First-time auth**: open the token URL printed by DSH once in Edge, or paste the `secret` from `%USERPROFILE%\.dsh\.credentials.yaml` into the extension settings.

### Requirements

Edge 110+, DeepSeek Harness desktop with Web GUI enabled, Node.js 18+ (bridge only), Windows 10/11.

### Privacy

Loopback-only communication (127.0.0.1), credentials never leave your machine, no remote code, no telemetry.

### License

[MIT](LICENSE)

---

<div align="center">

**Disclaimer**: Not an official DeepSeek product. An independent integration for the DeepSeek Harness desktop app.

</div>
