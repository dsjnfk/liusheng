# 上传到 GitHub 并自动构建下载最新 APK 指南

本仓库已内置 GitHub Actions 自动编译流水线（[`.github/workflows/release-apk.yml`](.github/workflows/release-apk.yml)）。今后只要开发完新功能并推送版本标签（或在 GitHub 网页点一下按钮），云端会自动完成 **单元测试 → 构建前端 → 同步 Android → 编译 Release APK → 签名校验 → 发布到 GitHub Releases**，手机直接打开 Releases 页面即可下载最新安装包。

---

## 第一步：在 GitHub 创建仓库并推送源码

1. 登录 GitHub，点击右上角 **New repository**（建议选择 **Private 私有仓库**，名称例如 `liusheng-journal`），**不要**勾选初始化 README / `.gitignore`。
2. 在本机 PowerShell 执行（将仓库地址替换为你的实际地址）：

```powershell
Set-Location 'C:\Users\min\.gemini\antigravity\scratch\liusheng\v2_voice_transcript'

# 若首次在本机使用 git，请先配置提交人信息：
git config user.name "你的名字"
git config user.email "你的邮箱"

git remote add origin https://github.com/<你的用户名>/<仓库名>.git
git push -u origin main
```

---

## 第二步：配置正式签名密钥（只需配置一次，确保今后能覆盖升级不丢日记）

> **重要**：签名私钥（`.jks`）和密码文件**绝对不要提交到 Git 仓库**（已在 `.gitignore` 中排除），而是安全存放在 GitHub 的 **Repository Secrets** 中。

在 GitHub 仓库页面打开：**Settings → Secrets and variables → Actions → New repository secret**，添加以下 3 项：

| Secret 名称 | 内容说明 |
| :--- | :--- |
| `ANDROID_KEYSTORE_BASE64` | 原签名密钥文件（`.jks`）的 Base64 编码字符串 |
| `ANDROID_KEYSTORE_PASSWORD` | 原密钥密码（`liusheng-android-signing-private` 中的密码文件内容，去除首尾换行） |
| `ANDROID_KEY_ALIAS` | 密钥别名，沿用 v1.1.0 时填 `journal` |

**一键把本机 `.jks` 转为 Base64 并复制到剪贴板（不会在终端打印私钥内容）：**

```powershell
$jks = Get-ChildItem 'C:\Users\min\Documents\Codex\2026-09-10\w-x\outputs\liusheng-android-signing-private' -Filter '*.jks' | Select-Object -First 1
[Convert]::ToBase64String([IO.File]::ReadAllBytes($jks.FullName)) | Set-Clipboard
Write-Output "已复制 $($jks.Name) 的 Base64 到剪贴板，直接粘贴到 GitHub Secret ANDROID_KEYSTORE_BASE64 即可。"
```

> 如果暂时不配 Secrets，流水线仍会自动用临时测试证书打出一个 `*-testkey.apk` 供体验，但后续覆盖升级时必须使用同一把正式密钥。

---

## 第三步：今后如何发布新版本并下载最新 APK

每次改完代码、推送到 `main` 后，任选下面**任意一种**方式即可触发出包（约 3~5 分钟完成）：

### 方式 A：命令行打标签自动发布（最快捷）
```powershell
git add -A
git commit -m "feat: 新功能说明"
git push origin main
git tag v2.0.0
git push origin v2.0.0
```
（下一次更新用 `v2.1.0`、`v2.2.0`，以此类推，`versionCode` 会自动递增。）

### 方式 B：GitHub 网页一键手动触发
打开仓库的 **Actions → 自动编译并发布 Android APK → Run workflow**，填入版本号（如 `2.0.0`），点击绿色 **Run workflow** 即可。

### 手机下载安装最新版
构建完成后，手机浏览器直接访问：
`https://github.com/<你的用户名>/<仓库名>/releases/latest`
点击 Assets 下的 `liusheng-android-vX.Y.Z.apk` 下载安装即可。
