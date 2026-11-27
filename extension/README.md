# DSH Edge 侧边栏扩展

在 Microsoft Edge 侧边栏中直接使用本机 **DeepSeek Harness (DSH)** Web GUI，类似 Kimi 浏览器侧边栏插件的体验：

- 📌 浏览任意网页时，侧边栏里随时打开 DSH 对话
- 🔐 自动完成 DSH 本地认证（无需每次粘贴 token URL）
- 🔁 DSH 桌面端重启后自动扫描新端口、自动恢复连接
- 📝 一键「引用页面」：把当前网页 `标题 + URL` 复制为 Markdown，粘贴进 DSH 即可提问

## 安装（Edge 开发者模式加载）

1. 打开 Edge，地址栏输入 `edge://extensions` 回车
2. 打开左下角 **「开发人员模式」** 开关
3. 点击 **「加载解压缩的扩展」**，选择本目录（`dsh-edge-sidebar`）
4. 点击工具栏上的 **DSH 图标**，侧边栏即打开

> 如果工具栏没有图标，点拼图🧩图标 → 找到「DSH 侧边栏」→ 固定到工具栏。

### 推荐：一键启动器（免手动加载）

已安装目录 `C:\Users\chenx\.dsh-browser-ext\`，包含：

- **桌面快捷方式「Edge (DSH 侧边栏)」** — 双击启动即自动加载扩展，无需手动去开发者模式加载
- `start-edge-with-dsh.bat` — 命令行版启动器
- `dsh-edge-sidebar\` — 扩展源码（快捷方式指向这里）

> 注意：`--load-extension` 方式的扩展是会话级的（每次启动自动加载，但不会出现在 `edge://extensions` 列表里）。
> 想要永久安装（出现在扩展列表、可固定图标），仍建议按上面 1–4 步手动加载一次，两种方式可并存。

## 配置

侧边栏打开后进入 **⚙ 设置**：

### DSH Web 地址
- 默认 `http://127.0.0.1:63813`（安装时 DSH 正在运行的实际端口）
- DSH 桌面端每次启动端口会变化；如果连不上，点 **「扫描端口」** 自动找回（扫描 49152–65535 + 常见端口）

### 会话密钥（可选，推荐）
来自 `%USERPROFILE%\.dsh\.credentials.yaml`：

```yaml
records:
  client-connection/browser-session:
    kind: grant
    payload:
      version: 1
      secret: <把这串复制进去>
```

**扩展已内置本机默认密钥，设置里留空即可直接用**。只有当 DSH 桌面端重新初始化凭据
（`.credentials.yaml` 被删除重建）时才需要更新：把新的 secret 填进设置覆盖内置值。

### 自动扫描
勾选「DSH 重启后自动扫描新端口」后，每分钟探测一次；检测到 DSH 掉线时自动重新扫描端口并恢复连接。

## 工作原理

```
┌────────────────┐   ①本地铸造 Cookie(HMAC-SHA256)   ┌──────────────────┐
│ background.sw  │ ────────────────────────────────▶ │ declarativeNetReq │
│  (Service      │                                   │  动态规则：对       │
│   Worker)      │ ◀──────────────────────────────── │  DSH 全部请求注入   │
└──────┬─────────┘   ②storage.local 状态同步           │  Cookie 头        │
       │                                              └────────┬─────────┘
       ▼                                                       ▼
┌────────────────┐                                    ┌──────────────────┐
│ sidebar.html   │ ──── ③iframe 嵌入 DSH Web GUI ───▶ │ 127.0.0.1:63813  │
│  (侧边栏 UI)   │                                    │   (DSH Host)     │
└────────────────┘                                    └──────────────────┘
```

认证 Cookie 格式（与服务端 `BrowserAuth` 完全一致）：

- 名称：`dsh-auth-<sha256(authority) base64url>`
- 值：`v1.<base64url(payload)>.<base64url(HMAC-SHA256(secret, payload))>`
- payload：`{"version":1,"authority":"127.0.0.1:63813","issuedAt":...,"expiresAt":...}`

## 文件结构

```
dsh-edge-sidebar/
├── manifest.json      # MV3 清单（permissions: sidePanel/cookies/DNR/storage/tabs/alarms）
├── background.js      # SW：铸币 Cookie、DNR 注入、探测扫描、状态广播
├── sidebar.html/.css/.js  # 侧边栏 UI：状态渲染、iframe、设置、引用页面
└── icons/             # 16/32/48/128 图标
```

## 常见问题

**侧边栏显示「待认证」**
→ 设置里填 secret；或先用 Edge 访问一次带 token 的 DSH 地址再刷新。

**侧边栏显示「离线」**
→ DSH 桌面端没启动；或点「扫描端口」找回新端口。

**⚠ 不要在普通标签页打开 `extension://…/sidebar.html`**
→ 这是侧边栏容器的内部页面。开在普通标签页时如果渲染进程被杀（如强制结束 Edge），
会出现「RESULT_CODE_KILLED」崩溃对话框且无法关闭，卡死整个窗口。
正确入口：工具栏 DSH 图标 → 侧边栏。万一卡死：任务管理器结束 Edge 后重新启动即可。

**DSH 重启后侧边栏白屏/断开**
→ iframe 会自动重连；若长时间无响应，点侧边栏 ↗ 按钮在完整标签页打开 DSH 确认服务状态。

**想卸载**
→ `edge://extensions` → DSH 侧边栏 → 移除；或运行 `C:\Users\chenx\.dsh-browser-ext\uninstall.bat`。

## 安全说明

- secret 只保存在本机扩展存储（`chrome.storage.local`），不外发
- 铸币逻辑完全在本地 SW 内完成，无任何网络上传
- Cookie 仅注入到 `http://127.0.0.1/*` / `http://localhost/*`，不影响其他网站
