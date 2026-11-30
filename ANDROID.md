# 留声 Android 离线版 1.1.0

这是可以独立安装的 APK，日常使用不需要服务器、联网或开启电脑。已有网页账号和云端服务继续保留；此版本是独立的本机日记，暂不自动导入网页账号里的数据。

## 安装到手机

1. 将交付的 `liusheng-android-v1.1.0.apk` 通过 USB、文件传输工具等复制到安卓手机。
2. 在手机的“文件管理”中点击 APK。若系统提示，允许该文件管理应用“安装未知应用”，然后继续安装。
3. 打开“留声”，直接开始记录；第一次录音时允许麦克风权限。

不需要注册、购买服务器或上架应用商店。安装包最低系统版本为 Android 7.0（API 24），需要能运行现代 Web API 的 Android System WebView。真实手机兼容性尚待装机测试；如果显示白屏或无法录音，先检查系统 WebView 是否可更新。不同品牌的安装和权限入口名称可能不同。

## 使用与保存

- “随手记一页”可以直接记录网上读到的一句话，也可以在书架创建任意标题的阅读主题。
- 录音、摘抄、感受、图片均可选。支持录音暂停、继续、试听，支持上传已有声音、选择或粘贴图片。
- 输入停止约一秒后保存草稿；点击“保存这一页”后才成为正式日记。失败会显示错误并保留可保留的草稿，不会假报成功。
- 手机应用切到后台时会尝试结束当前录音并保留为草稿；本版不提供后台持续录音。强制停止、断电或系统突然杀进程前尚未持久化的内容无法保证保留。请先结束录音并保存，再锁屏或切换应用。
- 日记元数据使用 Android 私有 SQLite；附件使用私有文件，浏览器预览则使用 IndexedDB。图片会转换成适合查看的 WebP，最长边不超过 2400 像素。
- 每页最多 9 张图片（原图单张 10 MB）、5 段声音（单段 10 分钟或 50 MB）。没有成长评分、排名、连续打卡或广告分析服务。

## 备份与换手机

打开底部“我的”→“导出完整备份”，通过系统文件选择器选择存放位置。ZIP 包含阅读主题、日记、图片、录音及本机草稿。请在电脑或其他独立存储设备上另存一份。

新手机安装相同应用后，打开“我的”→“从备份恢复”，选择 ZIP。应用检查格式、附件大小及 SHA-256 完整性，并显示主题、日记、附件和草稿数量；确认后替换当前所有内容。恢复不是合并，建议先导出当前日记。安卓恢复采用新目录暂存附件，再用 SQLite 事务切换元数据和媒体目录；检查失败时不修改当前日记。安卓端流式处理备份，展开上限 8 GB；浏览器预览导入上限 512 MB。

卸载应用、清除应用数据会删除本机日记。本版不依赖系统自动备份，ZIP 文件也未加密，请私下保管。升级时直接覆盖安装同一签名的新版本，不要先卸载。

## 从源码编译

工具：Node.js 24、npm、JDK 21、Android SDK Platform 36、Build Tools 36.0.0、Platform Tools。Gradle 使用项目自带 wrapper 8.14.3；首次构建还会下载 Android Gradle 插件依赖及所需 Build Tools。无需 Docker 或数据库。

```powershell
npm ci
npm run build:android
```

这一步构建离线 Web 资源并同步原生 Android 工程。仅预览离线界面：

```powershell
npm exec -w @journal/web -- vite preview --outDir dist-mobile --host 127.0.0.1 --port 4174
```

该预览网页本身需要本机预览服务器；APK 中的资源全部随安装包携带，不依赖它。

Windows 签名编译示例（路径替换为自己的位置）：

```powershell
.\scripts\build-android.ps1 `
  -JdkPath 'C:\tools\jdk-21' `
  -AndroidSdk 'C:\tools\android-sdk' `
  -Keystore 'C:\private\journal-release.jks' `
  -PasswordFile 'C:\private\password.txt' `
  -OutputApk 'C:\delivery\liusheng-android-v1.1.0.apk' `
  -BuildCache 'C:\tools\journal-build-cache'
```

脚本执行离线构建、Capacitor 同步、Android Release 编译和 lint，再进行 zipalign、APK 签名和签名验证。应用 ID 为 `com.privatejournal.app`，1.1.0 的 versionCode 为 2。未来更新需递增 versionCode，并使用相同的签名密钥。

此次交付的签名密钥和密码单独保存在交付目录旁的 `liusheng-android-signing-private` 文件夹，未放进源码 ZIP、APK 或 Git。请备份整个文件夹，仅供自己维护和升级；丢失密钥就无法生成可覆盖升级的同签名版本。安装手机只需要 APK，不需要传入这个文件夹。

## 测试

```powershell
npm exec -- vitest run tests/domain.test.ts tests/offline-api.test.ts tests/offline-backup.test.ts
npm run build:android
npm run test:mobile
```

浏览器测试覆盖本地保存、草稿刷新、模拟麦克风真实编码、暂停继续、后台事件结束、粘贴图片、播放、完整备份跨浏览器恢复、损坏文件拒绝及删除。它不能代替 Android 原生 SQLite、系统文件选择器、实际麦克风和锁屏的真机验收。详细结果见 [TEST_REPORT.md](TEST_REPORT.md)。
