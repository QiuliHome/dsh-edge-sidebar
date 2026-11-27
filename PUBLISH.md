# GitHub 发布操作指南

两条路径：**gh CLI（推荐，5 分钟全自动）** 或 **网页操作（无需安装工具）**。
`github/` 目录就是要推送的仓库根目录。

---

## 路径 A：gh CLI（推荐）

### 0. 准备

本机当前**未安装** git 和 gh CLI。先安装（PowerShell 管理员或普通窗口均可）：

```powershell
winget install Git.Git
winget install GitHub.cli
gh auth login                    # 浏览器登录一次
```

若 winget 网络受限（如本机刚才 `InternetOpenUrl failed`），改为浏览器下载安装包：

- Git: <https://git-scm.com/download/win>
- gh CLI: <https://cli.github.com/>

装完重开 PowerShell 再继续。也可以跳过 gh，只用 git 推送（发布 Release 改走路径 B 第 3 步）。

### 1. 初始化并推送

```powershell
cd "C:\Users\chenx\Desktop\Deepseek Harness Webextensions\github"

git init
git add .
git commit -m "feat: DSH Edge Sidebar v2.0.0 - side panel + browser bridge"

# 建远端仓库（public；不想公开用 --private）并推送
gh repo create dsh-edge-sidebar --public --source=. --push
```

### 2. 打 tag 触发自动发布

```powershell
git tag v2.0.0
git push origin v2.0.0
```

推送 tag 后 GitHub Actions 自动：语法检查 → 凭据泄露扫描 → 打包 zip → 创建 Release 并上传附件。

### 3. 验证

```powershell
gh run watch                     # 看构建进度
gh release view v2.0.0           # 查看发布结果
```

浏览器打开 `https://github.com/<你的用户名>/dsh-edge-sidebar/releases` 即见 Release 与 zip 附件。

### 以后发新版本

```powershell
# 改 extension/manifest.json 的 "version" → CHANGELOG.md 加条目 → 然后：
git add . ; git commit -m "feat: ..." ; git push
git tag v2.1.0 ; git push origin v2.1.0
```

---

## 路径 B：网页操作

### 1. 建仓库

1. 打开 <https://github.com/new>
2. Repository name：`dsh-edge-sidebar`
3. 选 Public（或 Private）
4. **不要**勾选任何初始化选项（README/.gitignore/license 都不要，本地已有）
5. Create repository

### 2. 推送代码（PowerShell）

```powershell
cd "C:\Users\chenx\Desktop\Deepseek Harness Webextensions\github"
git init
git add .
git commit -m "feat: DSH Edge Sidebar v2.0.0"
git branch -M main
git remote add origin https://github.com/<你的用户名>/dsh-edge-sidebar.git
git push -u origin main
```

（推送时弹窗登录 GitHub 即可）

### 3. 手动创建 Release

1. 仓库页 → **Releases** → **Create a new release**
2. **Choose a tag**：输入 `v2.0.0` → Create new tag on publish
3. Release title：`v2.0.0 — Side panel + Browser bridge`
4. Describe：点 **Generate release notes** 自动生成，再补充要点
5. 附件：把打包好的 zip 拖进去
   （本地打包：把 `extension/`+`bridge/`+`scripts/`+README/LICENSE 压成一个
   `DSH-Webextensions-2.0.0.zip`；或装了 gh 后用路径 A 自动打包）
6. **Publish release**

---

## 发布前检查清单

- [ ] `github/` 里搜不到 `35Pwgp`（你的本机 secret 已净化，`Select-String -Path extension\*.js -Pattern "35Pwgp"` 无结果）
- [ ] `bridge/bridge-token` 已被 `.gitignore` 排除（`git status` 不应出现）
- [ ] manifest.json 的 `version` 与 tag 名一致
- [ ] CHANGELOG.md 有对应版本条目
- [ ] `node --check` 四个 js 全过（Release 工作流也会再查一遍）
- [ ] README 里的截图/录屏链接有效（可选：录制一张侧边栏 gif 放 `docs/`）

## 常见问题

**tag 推了但 Actions 没跑？**
仓库 → Settings → Actions → General → Actions permissions 选 Allow all。

**Release 工作流失败说 zip 里包含 bridge-token？**
`.gitignore` 已排除；若你手动打包，删除 token 文件再压。

**想改仓库名/改为公开？**
Settings → General → 改名；Danger Zone → Change visibility。

**用户报"待认证"？**
README 已写：先开一次 token URL，或在扩展设置粘贴 `.credentials.yaml` 里的 secret。
