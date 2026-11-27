# Deepseek Harness Webextensions

Edge 侧边栏运行本机 DSH + 让 DSH Agent 读写/操作你的网页。

## 目录结构

```
Deepseek Harness Webextensions/
├── start-all.cmd              ← 双击这个：一键启动（桥接 + 带扩展的 Edge）
├── start-bridge.cmd           单独启动桥接服务（127.0.0.1:65400）
├── start-edge-with-dsh.cmd    单独启动带扩展的 Edge
├── cleanup-old-install.cmd    清理旧安装残留（注册表/旧目录/旧快捷方式）
├── extension/                 Edge 扩展本体（edge://extensions 手动加载时选这里）
│   ├── manifest.json / background.js / sidebar.* / content.js
│   └── icons/
├── bridge/
│   ├── bridge.js              桥接服务（扩展轮询 ↔ HTTP）
│   ├── bridge-token           本机通信令牌（勿外传）
│   ├── dsh-browser.cmd        DSH Agent 命令行入口
│   └── BRIDGE.md              Agent 浏览器操作手册
└── START-HERE.md              本文件
```

## 快速开始

1. **双击 `start-all.cmd`** —— 启动桥接服务 + 带扩展的 Edge
2. Edge 里点工具栏 **DSH 图标**（或 🧩 里找「DSH 侧边栏」）→ 侧边栏打开，显示「已连接」
3. 直接对话，或点 **📄 问本页** 让 DSH 读当前网页

## 永久安装（推荐，一次即可）

1. Edge 打开 `edge://extensions` → 开启「开发人员模式」
2. 「加载解压缩的扩展」→ 选择 `extension` 文件夹
3. 之后正常启动 Edge 即有扩展，不再依赖 start-all.cmd（桥接服务仍需 start-bridge.cmd）

## 让 DSH Agent 操作浏览器

Agent 在终端里运行（详细见 bridge/BRIDGE.md）：

```
bridge\dsh-browser.cmd read                    读当前页面
bridge\dsh-browser.cmd fill "#kw" "文本"        填搜索框
bridge\dsh-browser.cmd click "#su"             点按钮
bridge\dsh-browser.cmd eval "document.title"   执行页面 JS
bridge\dsh-browser.cmd tabs / open <url>       列出/打开标签页
```

## 配置要点

- DSH Web 端口写在 `extension/background.js` 的 `DEFAULT_CFG.base`（当前 51430）
  改了记得在 `edge://extensions` 里 ↻ 重载扩展
- 扩展内置本机凭据（~/.dsh/.credentials.yaml 的 secret），DSH 重启换端口后点侧边栏「扫描端口」即可自动找回
- 桥接 token 在 `bridge/bridge-token`，勿泄露

## 故障排查

| 现象 | 处理 |
|---|---|
| 侧边栏「离线」 | DSH 桌面端没开，或点「扫描端口」 |
| 侧边栏「待认证」 | 重载扩展（↻）；或设置里粘贴新的 secret |
| 「读取页面失败」 | 确认当前标签页是普通网页（http/https） |
| `browser response timeout` | 双击 start-bridge.cmd，确认 65400 端口监听 |
