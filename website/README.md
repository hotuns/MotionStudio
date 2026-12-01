# Motion Studio 官网

[Motion Studio 官网](https://objectstorageapi.bja.sealos.run/xxnaqnbp-motionstudio/index.html) 是托管在 Sealos 北京区对象存储的静态单页。旧 GitHub Pages 地址会跳转到新站，并保留原链接的页面锚点。

- `style.css`：黑绿主题与移动端布局。
- `site.js` 从 Sealos 更新清单读取最新 Windows x64 安装包，并驱动 Flick 方向示意。清单暂不可用时，下载按钮仍可打开 GitHub Releases。

## 发布官网

在仓库根目录运行 `npm ci`，设置环境变量 `SEALOS_ACCESS_KEY_ID` 和 `SEALOS_SECRET_ACCESS_KEY` 后运行 `npm run website:publish`。脚本将图标、样式、脚本和首页依次上传到桶根目录，并通过公开地址核对响应类型与文件内容。`npm run website:publish -- --check` 可免凭据核对线上版本。

GitHub Actions 在官网变更时校验 Sealos，再部署旧址跳转页。如需由 Actions 自动上传，使用仅可写上述四个对象的凭据，分别配置 `SEALOS_WEBSITE_ACCESS_KEY_ID` 和 `SEALOS_WEBSITE_SECRET_ACCESS_KEY`。未配置时，先从本机发布，再推送官网修改。

Flick 图形是操作说明，不代表真实设备输入或游戏测量结果。页面不收集个人信息。
