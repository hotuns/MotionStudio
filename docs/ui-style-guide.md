# Motion Studio UI 样式与交互规范（Agent / 开发者指南）

> 本文档定义 Motion Studio 的视觉语言、空间架构、Design Tokens、3D 手柄交互规范与工程红线。任何新增页面、对话框、官方/用户插件或样式改造都应严格遵循本规范，确保全站视觉统一且不破坏自动化测试与手柄导航。

---

## 1. 设计理念：空间透镜工作台（Spatial Lens Canvas）

Motion Studio 的三大产品核心是 **体感（Motion / Gyro）**、**动作（Actions）** 与 **插件（Plugins）**。界面设计明确拒绝“后台管理系统 / 传统外设驱动表单”的套娃布局，遵循四项原则：

1. **默认明亮通透，深色完整兼容**：默认主题为 **Pearl-Mist Spatial（珍珠雾白浅色空间画布）**，同步维护 **Obsidian Spatial（深邃石墨暗色）**，禁止在组件 CSS 中硬编码仅适配单一主题的颜色。
2. **去传统顶栏 / 去厚重侧栏 / 去冗余白条**：采用无边框融合窗口，顶部仅悬浮一颗**全域中枢胶囊（Omni-Pill）**，底部悬浮一条**模块化控制舱（Studio Dock）**，最大化释放中心创作与 3D 展示空间。
3. **语义色一眼辨功能**：用克制的三种主语义色区分映射类型，让用户无需逐行读文字即可理解整套配置；未改动的直通按键保持低视觉权重。
4. **新手 3 秒上手，高玩不设上限**：高频核心参数（体感灵敏度/平滑、快捷改键、背键/扩展键）在主舞台一触即达，深度参数（滤波脚本、线性补偿、内外圈、组合键与多层触发）通过渐进展开承接。

---

## 2. 色彩与材质 Token 规范

所有颜色、圆角、阴影与材质均定义在 `src/styles/studio.css`（基础点阵在 `src/styles/base.css`）。**新组件必须优先使用以下 CSS 变量，不得擅自发明新色值。**

### 2.1 画布与磨砂玻璃层级

| Token | 浅色默认（Light） | 深色主题（Dark） | 用途 |
| :--- | :--- | :--- | :--- |
| `--canvas-gradient` | `#ffffff` → `#f2f5fa` → `#e7edf5` 径向渐变 | 蓝灰微光 + `#0d1015` | 应用主画布背景 |
| `--canvas-dot` | `rgba(17, 24, 39, 0.085)` | `rgba(255, 255, 255, 0.045)` | 24px 间距微点阵背景 |
| `--glass-bg` | `rgba(255, 255, 255, 0.86)` | `rgba(22, 27, 35, 0.84)` | 次级悬浮条、窗口按钮舱、子导航胶囊 |
| `--glass-bg-strong` | `rgba(255, 255, 255, 0.95)` | `rgba(25, 31, 40, 0.94)` | 顶部 Omni-Pill、底部 Studio Dock、三翼主卡片、3D 标注胶囊 |
| `--glass-border` | `rgba(15, 27, 46, 0.085)` | `rgba(255, 255, 255, 0.11)` | 所有浮层与卡片的 1px 细边框 |
| `--glass-shadow` | 柔和多层漫射阴影 + 顶部 1px 内高光 | 深色多层阴影 + 微弱内高光 | 主浮层投影 |
| `--lens-shadow` | 更深悬浮投影 | 更深悬浮投影 | 弹出抽屉、悬浮气泡、对话框 |
| `--bg-1` / `--bg-2` | `#f5f7fb` / `#ffffff` | `#141921` / `#181e27` | 嵌套内凹区块（曲线框、输入槽、键帽底色） |

> 浮层玻璃组件标准写法：`background: var(--glass-bg-strong); backdrop-filter: blur(20px) saturate(150%); border: 1px solid var(--glass-border); box-shadow: var(--glass-shadow);`

### 2.2 功能与映射语义色（全站统一）

| 语义 | Token / 色值 | 适用场景 |
| :--- | :--- | :--- |
| **体感 / 焦点激活（珊瑚橙）** | `--motion-coral` (`#f2542d` / 暗 `#ff6647`)<br>`--motion-coral-soft` / `--motion-coral-border` | 陀螺仪激活键、体感联动映射、3D 当前选中按键、实时按压反馈、曲线实时输入光点 |
| **动作 / 键鼠 / 主交互（科技蓝）** | `--accent` / `--accent-primary` (`#2563eb` / 暗 `#60a5fa`) | 键鼠自定义映射、主操作按钮、激活标签页、实时滤波平滑曲线、焦点描边 |
| **配置层 / 组合键 / 特殊触发（紫罗兰）** | `#7c3aed`（软底 `rgba(124, 58, 237, 0.08)`，边框 `0.42`） | 切层命令（`layer:*`）、组合键、长按/双击/短按/连发/输出保持 |
| **运行中 / 设备已连接（翡翠绿）** | `--emerald-live` (`#10b981`)<br>`--emerald-pill-bg` / `--emerald-pill-border` / `--emerald-pill-text` | 顶部“映射运行中”胶囊、设备已连接状态灯、开启体感状态胶囊 |
| **警告 / 危险** | `--warn-accent` / `--danger-accent` | 异常状态、删除操作、窗口关闭按钮悬停（`#e5484d`） |

---

## 3. 字体、排版与圆角层级

- **字体族**：沿用 `src/styles/base.css` 系统无衬线字体栈（`'Segoe UI Variable', 'Segoe UI', system-ui, -apple-system, sans-serif`）。
- **数值排版**：所有灵敏度（`3.2x`）、频率（`1000Hz`）、平滑毫秒（`18ms`）、电量（`85%`）、坐标与角度读数**必须**设置 `font-variant-numeric: tabular-nums;`，避免实时跳动导致布局抖动。
- **字号层级**：
  - 浮层卡片标题：`14px–15px`，`font-weight: 650–700`
  - 正文与按钮：`12px–13px`，`font-weight: 550–600`
  - 键帽徽标、辅助说明、实时微标：`10.5px–11.5px`
- **圆角语法（克制且一致）**：
  - 悬浮中枢条、按钮、状态标签、3D 引线胶囊、子导航条：**全胶囊 `999px`**
  - 悬浮主卡片与微镜面板：`18px–22px`（`--panel-radius` / `--dialog-radius`）
  - 卡片内部子块、输入槽、自定义映射行：`11px–14px`（`--section-radius` / `--control-radius`）
  - 紧凑键帽徽章：`7px–9px`

---

## 4. 全局外壳与无边框窗口规范

相关文件：`src/studio/StudioShell.tsx`、`StudioShell.module.css`、`src-tauri/tauri.conf.json`、`src-tauri/capabilities/default.json`。

1. **无边框融合标题区**：
   - `tauri.conf.json` 主窗口固定 `"decorations": false`、`"shadow": true`、`"theme": "Light"`。
   - 顶部保留 `58px` 透明拖拽带（`data-tauri-drag-region`），覆盖 Omni-Pill 两侧空白区域，支持拖拽窗口与双击最大化/还原。
   - 右上角仅在 `isTauri()` 为真时渲染悬浮胶囊窗口按钮（`最小化`、`最大化/还原`、`关闭`），浏览器 `dev:web` 预览与 SSR 测试中不渲染。关闭按钮必须调用 `getCurrentWindow().close()` 以保留后端托盘拦截。
2. **顶部悬浮全域中枢胶囊（Omni-Pill）**：
   - 居中悬浮，整合：原生三竖条 Brand Mark（无多余大字 Logo）| 当前游戏与配置选择器 | 配置层切换槽（`LayerSlot`）| 精简/专业切换 | 静止校准 | 一体化运行状态胶囊（运行中切换为翡翠绿胶囊）| 全局搜索快捷键按钮。
   - **禁止**在顶部新增第二条通栏工具条，或把外部金属/拟物贴纸式大开关塞进角落。
3. **底部悬浮模块化控制舱（Studio Dock）**：
   - 居中悬浮在底部（`bottom: 26px`），左侧为当前设备胶囊（`CurrentController`，悬停向上弹出详情浮卡），中间为工作区入口 + 竖线分隔 + 已固定插件卡槽（`+ 插件` 视觉置右），右侧为紧凑图标工具组（支持开发、搜索、设置、更多、紧凑切换 `Ctrl+B`）。
   - 未保存修改的 `PendingBar` 以悬浮胶囊形式浮在控制舱正上方；最底缘保留 `22px` 极细状态微条（运行状态、运行中配置路径、实时生效层、设备数与 `F12` 停止提示）。
4. **主内容区留白**：
   - `.main` 底部保留 `96px` 内边距，防止页面滚动到底部时内容被底部 Studio Dock 遮挡。

---

## 5. 主映射舞台与 3D 手柄规范

相关文件：`src/studio/SimpleMappingView.tsx`、`SimpleMappingView.module.css`、`src/studio/Controller3D.tsx`、`Controller3D.module.css`、`src/studio/controller-model-animation.ts`、`src/studio/ControllerLayoutPicker.tsx`。

1. **三翼均衡空间布局（宽屏 `> 1180px`）**：
   - **左翼（`264px–316px`）**：常驻「体感微镜」（实时贝塞尔曲线 + 动态输入光点 + 灵敏度/平滑滑块 + 开启体感开关 + `展开高级 ↗`）与「滤波 · 实时降噪」双轨波形微件（可折叠）。
   - **中舞台（`minmax(440px, 1fr)`）**：顶部紧凑控制胶囊（`手柄模型` / `2D 平面图` / `键位标注` / `视角归零`）+ 柔和聚光同心圆背板与浅色型号水印 + **可交互 3D 手柄模型** + 柔和椭圆形投影底座 + **默认全展开的背键与扩展键可视化胶囊栏**。
   - **右翼（`292px–356px`）**：默认展示语义色图例 + **自定义映射优先卡片列表** + 4 列紧凑全按键键帽 + 2 列背键与扩展键映射卡片；点选任意 3D 按键或键帽后就地切换为单键编辑面板，按 `Esc` 或点 `×` 返回总览。
   - **窄屏响应（`≤ 1180px`）**：自动折为单列，中舞台 3D 手柄置顶，左右翼依次下排。
2. **御三家 + Steam Controller 2 全三维模型支持**：
   - 统一通过 `useControllerModel(device)` 解析型号：`dualSense`、`dualShock4`、`xboxOne`、`xbox360`、`switchPro`、`steamController`。
   - 键位命名通过 `modelControlLabel(input, model, split, device)` 自动适配 PS（`L2/×○□△`）、Xbox（`LT/ABXY`）、Switch Pro（`ZL/BAYX/截图`）与 SC2（`左板/右板/L4–R5/握把`）。
   - 3D 模型必须支持：前后壳遮挡射线拾取、拖拽环视背键、语义色发光与悬停微压反馈、投影防重叠引线标注（仅标非直通自定义键，翻转自动切换正反面可见性）、按键悬停即时气泡；WebGL 不可用时自动无缝回退到 2D `<Controller />`。
   - **禁止**在 3D 手柄下方堆砌无说明文字的抽象刻度环或静态装饰元素。
3. **背键与扩展键可视化**：
   - 必须默认全部展开，禁止藏在折叠按钮后；已绑定时直接展开为语义色映射胶囊（显示键名 + 动作/输出），并与右翼卡片及 SC2 3D 背键保持双向悬停联动。

---

## 6. 插件页、二级页与对话框样式约定

任何新功能页或通过 `plugin-sdk` 开发的扩展页：
- 直接复用 `.app-card`、`.primary-btn`、`.secondary-btn`、`.ghost-btn`、`.danger-btn` 与 `studio.css` 的全部 Token。
- 配置分类子导航（如 `GameProfilesPage.module.css` 中的 `.profileNavigation`）采用居中磨砂胶囊条，不拉满全宽。
- 弹窗统一使用 `<Dialog />` 组件与 `--dialog-radius`、`--dialog-shadow`、`--dialog-backdrop`。
- 动效保持克制轻快（`120ms–180ms ease`），并尊重 `@media (prefers-reduced-motion: reduce)`。

---

## 7. 不可破坏的工程与自动化契约（Agent 必读）

修改任何 UI 文件前，必须确认遵守以下规则：

1. **DOM 顺序与测试契约（`tests/system-tabs.test.mjs`）**：
   - `StudioShell` 中 `<aside><nav>...</nav></aside>` 必须是组件树中**第一个 `<nav>`**，且内部路由按钮保持原 DOM 顺序（用 CSS `order` 调整视觉顺序，如 `.pluginLink { order: 99 }`）。
   - `<header>` 必须包含 `[data-profile-picker]`（`<CurrentProfilePicker />`）且内部不得包含 `<dialog>`。
   - `<footer>` 必须保留 `runningPath` 与运行时的 `当前生效：...` 图层链展示。
2. **手柄界面导航契约（`GamepadNavigation.tsx`）**：
   - 保留所有 `data-pad-zone`（`sidebar`、`toolbar`、`content`、`footer`、`game-tabs`、`game-panel`、`mapping-simple`、`dialog-body`）、`data-destination`、`data-workbench-home` 与 `data-pad-scroll` 属性。
3. **3D 模型动画兼容契约（`tests/controller-preview.test.mjs`）**：
   - `updateParts(parts, accent, status, highlights?)` 的第四参数 `highlights` 必须保持可选；省略时行为必须完全重置材质与姿态，且不得修改 `src/studio/controller-models/*.glb` 二进制文件与 manifest 哈希。
4. **多语言目录强校验（`scripts/verify-i18n.mjs`）**：
   - 前端 `src/**/*.ts(x)` 中**每一条新增中文字符串**都必须在 `src/locales/en-*.json`（空间界面相关统一放 `src/locales/en-spatial.json`）与汇总文件 `src/locales/en.json` 中具备一一对应的英文翻译（含 `{0}` 占位符匹配）。
5. **每次改完 UI 必跑的验证命令**：
   ```powershell
   node scripts/verify-i18n.mjs
   npx tsc --noEmit
   node --test tests/controller-preview.test.mjs tests/system-tabs.test.mjs tests/ui-mode.test.mjs tests/mapping-ui.test.mjs tests/mapping-overview.test.mjs tests/mapping-commands.test.mjs
   npx vite build
   ```
   若修改了 `src-tauri/` 配置或权限，额外执行：
   ```powershell
   cargo check --locked -p motion-studio
   ```
