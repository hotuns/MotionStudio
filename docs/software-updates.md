# 软件更新与发布

## 从便携版迁移到安装版

推荐日常使用安装版。便携版继续提供和更新，两个版本使用独立的数据目录，不会自动同步。请先保存草稿，任选一种方式迁移一次。

1. 在新版便携版的「系统设置 → 版本与数据」选择「迁移到安装版」并确认。看到待接收提示后，从托盘退出便携版，再用同一 Windows 账户启动支持迁移的安装版。如果尚未安装，可点「下载安装版」获取安装程序。
2. 旧便携版用户可以直接从托盘退出，在新版安装版的「系统设置 → 版本与数据」选择「从便携版迁移」，选中含 `portable.flag` 和 `Data` 的原文件夹。安装版会重启接收数据。

迁移复制已保存的游戏配置、历史版本、设置、训练记录和滤波器库。安装版会先备份已有数据，再用便携版数据替换，不会合并。需要撤回时，在安装版「版本与数据」选择迁移前的备份，点击「恢复备份并重启」。备份位于安装版配置目录的 `Migration/Backups`。

原便携版目录保留。插件程序、快捷方式、开机启动项、驱动和浏览器缓存不会随配置迁移。若开机仍启动便携版，请先在便携版关闭开机启动，再到安装版开启。开发版和自定义数据目录不提供此迁移入口。

## 卸载安装版

从托盘退出所有版本的 Motion Studio，再从 Windows「已安装的应用」卸载。可清理的驱动会在确认卸载前列出。只有确认卸载后才会请求管理员授权。未勾选的组件会保留，删除个人数据仍需另行勾选。

- 默认勾选由 MS 管理的 usbip-win2 虚拟 USB 主控制器及音频驱动，以及有匹配安装记录的 HIDMaestro。之前安装且没有归属记录的 HIDMaestro 会保留。如需移除，请在卸载 MS 前进入「系统设置 → 组件管理 → 虚拟输出驱动 → 驱动详情」单独处理。
- HidHide 默认保留。只有 Windows 能识别唯一的卸载包且安装版没有待恢复的隐藏会话时才提供选项。
- 驱动由 Windows 共享。若还在使用便携版或其他依赖这些驱动的程序，请取消勾选相应驱动。若驱动被占用，可关闭相关程序后重试或跳过该项。出现重启提示时请在卸载结束后重启 Windows。
- 在线更新、安装器调用旧版卸载程序、静默或被动卸载均跳过驱动清理。旧版卸载程序不会自动获得新页面，需先安装包含此变更的版本。

## 版本更新

在文件搜索工具里查找 `Motion Studio.exe`，或将便携版根目录下的这个启动器固定到开始菜单。新版程序主体叫 `StudioRuntime.exe`。首次从旧版在线更新时，启动器自动迁移原来的版本记录和启动入口，原有快捷方式仍可使用。

便携版启动并成功连接引擎后，会将上一版程序保存为 `StudioRuntime.bak`，在后台清理更早的版本。回滚时会先校验备份再恢复可执行文件。回滚到采用旧目录结构的版本时，该版本可能需要恢复原来的文件名。清理保留根目录启动器、配置、插件数据和用户备份。若文件被占用，下一次启动时会重试，无需手动删除 `Versions`。

「系统设置 → 软件更新」显示当前版本、版本说明与下载进度。桌面版启动时检查一次，也可手动检查。检测到新版本后，主窗口顶部常驻显示版本号和「查看更新」按钮，滚动或切换页面时仍然可见；点击直接进入软件更新。只有点确认才会退出并切换版本。安装前会要求保存或撤销草稿、结束录入和校准，并停止映射。配置和本机设置仍使用原来的应用数据目录。

推荐安装版，便携版继续提供。使用便携版时，将 ZIP 解压到可写目录后，始终运行根目录的 `Motion Studio.exe`。保留 `portable.flag`、`Versions` 和 `portable-versions.json`。更新器先校验签名和版本，再将全新程序解压到 Versions，切换启动目标，重启时继续使用原来的 Data。通过「系统设置」可切回上一个程序版本。请勿直接覆盖旧目录或单独运行 Versions 中的程序。

便携版配置在 `Data/Studio`，浏览器数据在 `Data/WebView2`。保存的配置、历史、手感和设置可以备份至 `Data/Backups`。更新前自动备份，回退程序不会自动恢复数据。安装版沿用原数据目录和 NSIS 更新流程。可在便携版内主动导入安装版配置，恢复与导入会在重启时替换已保存的配置，保留原配置备份。移动便携目录前应退出程序，移动后在「系统设置」修复快捷方式。删除目录前先移除快捷方式并关闭登录启动。驱动在系统范围内共享。

「系统设置 → 插件」提供安装、停用、固定、卸载和独立更新。正式插件使用签名清单和独立版本号，既可随主程序发布，也可以单独发布兼容更新。详见[插件管理与发布](plugins.md)。开发版默认使用 `target/studio-dev-data/Studio`，显式指定的 `MOTION_STUDIO_DATA_DIR` 优先。

0.15.2 及更早的包没有更新器，需先从 [GitHub Releases](https://github.com/hotuns/MotionStudio/releases) 手动换到支持在线更新的版本。JSM Studio 使用自己的更新通道。

## 发布新版本

从 0.19.3 起，「更新来源」默认跟随界面语言，中文选 Sealos，英文选 GitHub。手动选择的来源保存在本机，切换语言后仍然生效。更换来源会重新检查更新，下载和安装均使用所选来源的签名包。旧安装版可以先从原来的 GitHub 通道升级。

两份 `latest.json` 分别为各自的下载源提供 `windows-x86_64-portable` 和 `windows-x86_64-nsis`。同一文件在两个来源的内容一致。签名使用 Motion Studio 原有的密钥并包含版本号。

如需先在本机编译并验签，在干净的本地提交上运行 `npm run release:local -- --build-only`。确认产物后将同一提交推送到 origin/main，再运行 `npm run release:both -- --publish-only`。上传阶段会再次校验提交和产物摘要。

本机双源发布使用 `npm run release:both`。它编译、签名一次，复用本地 Cargo 构建缓存。`npm run release:local` 保留单独发布到 GitHub 的入口。

本机发布脚本为桌面程序依赖的 `motion-core` 使用单个代码生成单元，保留 Release 优化级别，避开本机 Windows Rust 编译器在并行代码生成时出现的访问异常。该覆盖只传给桌面构建，独立输入引擎仍使用原来的编译设置。

1. 本机需有 Windows、Rust/MSVC 和 Node/npm；正式构建时脚本会执行 `npm ci`，按锁文件准备前端依赖，保留 Cargo 编译缓存。默认使用 `~/.tauri/motion-studio-release/updater.key`，并核对旁边 `.pub` 与应用公钥一致。也可以在当前终端设置 `TAURI_SIGNING_PRIVATE_KEY`（私钥路径或内容）及需要的 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`。后续版本沿用现有密钥，私钥保存在仓库之外。
2. 同步 `package.json`、`package-lock.json`、`src-tauri/tauri.conf.json` 和 `src-tauri`、`crates/engine`、`crates/host` 的 Cargo 版本及 `Cargo.lock`，写好 `docs/releases/vX.Y.Z.md`。
3. 完成本次改动必要的检查，提交并推送到 `origin/main`，保持工作区干净。已通过且未受修改影响的检查不再重复。
4. 通过终端环境或凭据管理器注入 `SEALOS_ACCESS_KEY_ID` 和 `SEALOS_SECRET_ACCESS_KEY`，运行 `npm run release:both`。Sealos 的公开发布目录由 `src-tauri/sealos-release-url.txt` 指定。脚本通过 S3 写入 `releases/vX.Y.Z/` 下的便携包、安装包、四个可选官方插件、签名、校验文件和该来源的清单，匿名下载并逐个核对 SHA-256。GitHub 发布为 Latest 后才更新 Sealos 的 `releases/latest.json`。

GitHub 身份优先使用 `GH_TOKEN` / `GITHUB_TOKEN`，否则读取已有 Git 凭据；需要仓库 Contents 写权限，不需要安装 `gh`。签名密钥和凭据不会写入发布文件。

```powershell
npm run release:both -- --check
npm run release:both
```

`--check` 只检查版本、工具、签名配置和 GitHub 权限，不编译、不创建标签、不上传。正式发布会阻止脏工作区、未推送源码、版本冲突和不匹配的资产；构建前后也会确认源码没有变化。

维护者明确要求不运行测试时，可使用 `npm run release:local -- --skip-tests`。它只跳过映射回归测试，仍执行锁定依赖安装、正式构建、资源校验、更新签名校验与发布文件哈希核对。默认发布命令仍运行回归测试；跳过测试的版本应在版本说明中记录验证范围。

若双源发布途中断网，在同一干净提交上运行 `npm run release:both -- --publish-only`。它重新验证签名及源码记录，复用已上传并通过哈希核对的文件。Sealos 的版本目录只写入缺少的对象，稳定清单使用 ETag 条件更新，并校验版本顺序。源码记录存于 `artifacts/release-vX.Y.Z.source.json`。

完整发布资产在 `artifacts/release-vX.Y.Z/`：便携 ZIP、安装包、插件及各自的 `.sig`、`latest.json`、`SHA256SUMS.txt`。`package:update` 使用正式公钥验证以上三个包的 BLAKE2b-512 / Ed25519 签名、可信注释签名和其中的版本号；任何一项不匹配都会中止打包。发布流程不安装软件，不运行游戏或物理手柄测试。

## 云端备用构建

本机不可用时，先推送准备好的 `vX.Y.Z` 标签，在 Actions 中手动运行 **Build Windows release (manual fallback)**，填写该标签。云端使用仓库 Secrets 中现有的 `TAURI_SIGNING_PRIVATE_KEY` / `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`，构建并验签后创建 Release 草稿；核对后再发布为正式版。不要为同一版本同时执行本机发布和云端备用构建。

本地开发不需要私钥，常规 `npm run build` 可照常使用。只准备签名产物、不上传时，设置上述签名环境变量后也可继续分别执行：

```powershell
npm run build:installer -- --ci --bundles nsis --config src-tauri/tauri.release.conf.json -- --locked
npm run package:update
```

发布脚本的模拟验证使用 `npm run test:release`，不连接物理后端、不创建真实 GitHub Release。
