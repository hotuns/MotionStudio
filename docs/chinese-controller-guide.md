# Motion Studio 国产手柄模式与切换方法速查

Windows · [MS v0.26.0][runtime] · 10 个品牌

**想同时用独立扩展键和体感，先看第一张表。** 背键只复制 A 键、体感只带动右摇杆，都不算独立输入。

表中组合键要同时按住。蓝牙首次连接时，先按表中操作让手柄进入配对状态，再到 Windows 的「添加设备 → 蓝牙」选择手柄。切换模式后，在 MS 左上角手柄卡片里重新检测。

## 同一模式下，独立扩展键和体感都有驱动支持

| 品牌与型号 | 输入模式 | 怎么切换 | 独立扩展键 | 原始体感 |
| --- | --- | --- | --- | --- |
| 飞智 [黑武士 3 Pro][v3] | PC DInput | 拨到接收器档，接 USB 数据线或原装接收器。将手柄切到 DInput，回到 MS 重新检测。 | M1～M4、C/Z | 支持 |
| 飞智 [黑武士 4 Pro][v4] | PC DInput | 拨到接收器档，接 USB 数据线或原装接收器。开机后长按 **FN + A** 至蓝灯亮，回到 MS 重新检测。 | M1～M4、C/Z | 支持 |
| 飞智 [黑武士 5 Pro][v5] | PC XInput + 第三方接管 | **有线和无线都拨到接收器档**，接数据线或原装接收器，按 Home 开机，再开启下方的第三方接管 | M1～M4、C/Z、双附加肩键、圆形键 | 支持 |
| 飞智 [八爪鱼 5][fly] | PC XInput + 第三方接管 | 长按 **Home**，屏幕选「模式切换 → PC → 有线」或「接收器」，连接后开启第三方接管 | M1～M4、双附加肩键 | 支持 |
| 飞智 [八爪鱼 6][a6]、6 Pro | PC XInput + 第三方接管 | 长按 **LOGO**，选「模式切换 → XInput 接收器」，接 USB 线或原装接收器，再开启第三方接管。6 Pro 请核对屏幕菜单 | M1～M4、双附加肩键 | 支持 |
| 盖世小鸡 [天王星 8K（G7 Pro 8K PC）][g8] | 2.4G 黄灯 HID（DInput，已实测） | 插入接收器，手柄保持接收器档，长按 **Home + A** 至黄灯亮。回到 MS 重新检测，在「输入诊断」核对 **3537:10B8**。 | L4/R4、L5/R5 | 支持 |
| 盖世小鸡 [九尾狐 Tarantula Pro 8K PC][t8] | USB 有线 · DInput（已实测） | 用 USB 数据线直连电脑后，需将手柄切换到 **DInput 模式**，再点击 Motion Studio 左上角的手柄卡片，选择「重新检测」。旧固件需[先升级][firm]。 | 2 背键、2 附加肩键、5 个正面扩展键 | 支持 |
| 八位堂 [Pro 2 蓝牙版][p2]、[Pro 3 蓝牙版][p3] | D 档，USB 或蓝牙 | 模式开关拨到 **D**。有线直接接 USB，蓝牙按 **START** 开机，再长按 **Pair 3 秒**至指示灯来回闪动 | Pro 2 有 2 个背键，Pro 3 另有 2 个附加肩键 | 支持 |
| 八位堂 [Ultimate 2 Wireless 无线版][u2] | BT 档，蓝牙 | 拨到 **蓝牙图标**，按 Home 开机，长按 **Pair 3 秒**至快闪，选「8BitDo Ultimate 2 Wireless」 | 2 个背键、2 个附加肩键 | 支持 |

**天王星 8K**　[接收器实测记录][g8hid]中，绿灯 XInput 和黄灯 HID 对应不同设备编号，黄灯的 `3537:10B8` 匹配 [SDL 专用驱动][g8match]。MS 已实测黄灯模式下的四个扩展键和体感。若[切换黄灯][g8steam]失败，请核对手柄和接收器固件，无需重置板载配置。

**黑武士 3 Pro / 4 Pro**　若只显示普通 Xbox 手柄，请核对手柄模式。MS 的飞智驱动通过专用 HID 接口读取体感和独立扩展键，可在输入诊断中核对设备编号 `04B4:2412`。参考 [3 Pro 的 SDL 使用记录][v3sdl] 和 [4 Pro 的设备编号对照][v4ids]。

**飞智第三方接管**　打开飞智空间站，在「高级设置」中开启「允许第三方应用接管映射」。回到 MS 选择飞智专用接口。只识别到普通 Xbox 接口时，不一定能读到表中功能。

**八位堂固件**　D / BT 档需要固件提供增强数据。可参考[八位堂兼容性说明][bit]核对型号和固件，该页面列出的是 Steam 兼容要求。

## 动感指尖 LeadJoy 的触摸板手势映射

光剑 Plus 已通过 2.4G 接收器实测 **PS 协议（DS4）** 下的体感和四向滑动。其余型号仅列出[官方说明书][lead]中的切换方法，体感和手势映射仍待验证。

| 品牌与型号 | 输入模式 | 怎么切换 | 扩展键用法 | 原始体感 |
| --- | --- | --- | --- | --- |
| 动感指尖 [天剑 Pro][lj0] | PS 协议（DS4） | 开机后按住 **Home + Y（上方面键）2 秒**至蓝灯亮。蓝牙首次配对再按住背部配对键 2 秒 | 4 背键，可试手势映射 | 未确认 |
| 动感指尖 [天剑 Plus][lj1] | PS 协议（DS4） | 开机后按住 **Home + Y（上方面键）2 秒**至蓝灯亮。蓝牙首次配对再按住背部配对键 2 秒 | 4 背键，可试手势映射 | 未确认 |
| 动感指尖 [光剑 Plus][lj2] | 2.4G 接收器 · DS4（已实测） | 插入接收器并开机，按住 **Home + Y（上方面键）2 秒**至蓝灯亮。回到 MS 重新检测，选择 DS4 接口。 | L4/R4、L5/R5（触摸板滑动手势） | 支持 |
| 动感指尖 [风刃 Plus][lj3] | PS 协议（DS4） | 开机后按 **Home + X（上方面键）**切到 DS4，蓝牙首次配对再按住右侧底部配对键 2 秒 | 2 背键，可试手势映射 | 未确认 |

1. 在动感指尖 App 中检查扩展键能否设为触摸板滑动。若有此选项，给每个键分配不同方向，例如 L4 上滑、R4 下滑、L5 左滑、R5 右滑。两键型号只需选两个方向。
2. 在 MS「配置编辑 → 按键映射 → 触摸板」中[手动选择滑动方向][swipepick]，分别绑定动作并保存。监听录入暂时抓不到滑动。无需开启触摸板鼠标，若已开启[触摸板透传][swipepass]，请先关闭。
3. 逐个按扩展键验证对应动作，不必在「扩展按键」里找 L4 等名称。MS 收到的是[四种滑动信号][swipeengine]，两个键如果发同一方向就无法区分。长按能否保持、松手能否及时释放需另测。

## 只确认部分功能的型号

| 品牌与型号 | 输入模式 | 怎么切换 | 独立扩展键 | 原始体感 |
| --- | --- | --- | --- | --- |
| 飞智 [八爪鱼 4][a4] | PC XInput | 在手柄屏幕的模式菜单选 **XInput**，用 USB 线或原装接收器连接 | M1～M4 | 该接口未启用 |
| 飞智 [黑武士 2][v2] | PC 360 模式 | 有线版接 USB。多模版用原装接收器时，长按 **「+」键和 A 约 3 秒**切到 2.4G，确认处于 360 模式 | M1～M4、C/Z | 该接口未启用 |
| 飞智 [黑武士 2 Pro][v2p] | PC 360 模式 | 接 USB，或按住 **「+」键和 A 3 秒**切至 2.4G 白灯。如处于安卓模式，按住 **「+」键和 SELECT 3 秒**切回 360 模式 | M1～M4、C/Z | 该接口未启用 |
| 飞智 [黑武士 3 普通版][v3] | PC XInput | 拨到接收器图标，接 USB 线或原装接收器，长按 **O + X** 至白灯亮 | M1～M4、C/Z | 该接口未启用 |
| 八位堂 [Ultimate 2C Wireless][u2c] | BT 档，蓝牙 | 拨到蓝牙图标，按 Home 开机，长按 **Pair 3 秒**至快闪 | L4/R4 | 该接口不支持 |
| 八位堂 [SN30 Pro 蓝牙版][sn] | DInput | 关机后按住 **B** 再按 **START** 开机。蓝牙首次配对长按 **Pair 3 秒** | 无独立背键 | 支持 |
| 盖世小鸡 [风行者 2][cym] | 蓝牙 DS4 | 按住 **LOGO + B 2 秒**至蓝灯闪烁，选「Wireless Controller」 | 未确认 | 可试 |
| 盖世小鸡 [九尾狐 Pro 非 8K 版][tarm] | 蓝牙 DS4 | 按住 **LOGO + B 2 秒**至第 2、3、4 灯闪烁，选「Wireless Controller」 | 未确认 | 可试 |
| 盖世小鸡 [超新星][novam] | 蓝牙 DS4 | 先拨到蓝牙档，再按住 **Home + 右侧面键 2 秒**，选「Wireless Controller」 | 未确认 | 可试 |
| 盖世小鸡 [G7 Pro 普通版][g7c] | PC 有线或 2.4G | USB 直连，或拨到接收器档，按 Home 开机后连接原装接收器。与 8K 版分开判断 | 未确认 | 未确认 |
| 墨将 [彩虹 2 Pro][mo2] | Switch 蓝牙 | 按住 **A + Home 3 秒**至红灯亮，再按住顶部配对键 **3 秒**至快闪 | 未确认 | 可试 |
| 墨将 [迅龙 2][blitz]、[彩虹 3][r3] | Switch 蓝牙 | 按住 **A + Home 2 秒**至红灯亮，再按住顶部配对键 **2 秒**至快闪 | 未确认 | 可试 |
| 北通 [宙斯 2][zeus] | Switch 蓝牙 | 关机后按住 **FN + LB**，同时将电源拨到 **ON** | 未确认 | 可试 |
| 北通 [阿修罗 2 Pro 多模版][ashura] | Switch 蓝牙 | 关机后按住 **LB + LOGO** 开机 | 未确认 | 可试 |
| 谷粒 [KK3 Max][kk]、[KK3 Pro][kkp] | Switch 蓝牙 | **双击模式键**切换，直到 Switch 图标亮起。长按配对键 **2 秒**至快闪 | 未确认 | 可试 |
| 谷粒 [Elves 2 Pro][elves] | Switch 蓝牙 | 用模式键选 **Switch**，长按配对键 **2 秒**至快闪 | 未确认 | 可试 |
| 魔派 [赤兔 2][chitu] | NS 档蓝牙 | 拨到 **NS**，按 Home 开机，再按住 **Home 3 秒**，选「Pro Controller」 | 未确认 | 可试 |
| 机械师 [G5 Pro 三模][mach] | NS 档蓝牙 | 关机后拨到 **Switch**，长按 **Home 3 秒**至 3 号灯快闪，选「Pro Controller」 | 未确认 | 可试 |
| 机械师 [G5 Pro V2 三模][mach2] | NS 档蓝牙 | 切到 **Switch**，长按**配对键**至 LOGO 快闪 | 未确认 | 可试 |
| 曼巴 [MANBA One 初代][mb] | Switch 蓝牙 | 按住 **Home 3 秒**进入屏幕菜单，选「Mode → Switch」。连接新设备时选「Pairing」 | 未确认 | 可试 |

**「支持」** 表示 MS 随附的 SDL 有对应读取与映射逻辑，未逐台实测。**「可试」** 表示有这种连接模式，MS 能否收到原始体感还需验证。**「未确认」** 表示缺少独立上报的依据。

**切换后怎么确认**　点左上角手柄卡片，在「实时输入」中转动手柄，看体感读数是否变化。再到「[输入诊断 → 扩展按键][diag]」逐个按背键和附加键，确认它们能分别亮起。两项在同一模式下都通过，就能一起用。

驱动依据　[飞智][flydrv] · [盖世小鸡][gdrv] · [八位堂][bdrv] · [输入模式与设备编号][ids] · [扩展键映射][map] · [Pro 2 / Pro 3 映射][bmap]

[lead]: https://www.leadjoy.top/tutorial/
[lj0]: https://www.leadjoy.top/wp-content/uploads/2026/12/LJ_Xeno-Pro%E5%A4%A9%E5%89%91Pro_%E4%B8%AD%E6%96%87_%E8%AF%B4%E6%98%8E%E4%B9%A6_20260525.pdf
[lj1]: https://www.leadjoy.top/wp-content/uploads/2026/12/LJ_Xeno-Plus%E5%A4%A9%E5%89%91Plus_%E4%B8%AD%E6%96%87_%E8%AF%B4%E6%98%8E%E4%B9%A6_20260423.pdf
[lj2]: https://www.leadjoy.top/wp-content/uploads/2026/12/LJ_Saber-Plus%E5%85%89%E5%89%91Plus_%E4%B8%AD%E6%96%87_%E8%AF%B4%E6%98%8E%E4%B9%A6_20260423.pdf
[lj3]: https://www.leadjoy.top/wp-content/uploads/2026/12/LJ_Blade-Plus%E9%A3%8E%E5%88%83Plus_%E4%B8%AD%E6%96%87_%E8%AF%B4%E6%98%8E%E4%B9%A6_20260525.pdf
[swipepick]: https://github.com/hotuns/MotionStudio/blob/v0.26.0/src/studio/BindingFields.tsx#L78
[swipepass]: https://github.com/hotuns/MotionStudio/blob/v0.26.0/src/studio/PeripheralSettings.tsx#L97-L110
[swipeengine]: https://github.com/hotuns/MotionStudio/blob/v0.26.0/crates/engine/src/engine.rs#L1367-L1381
[runtime]: https://github.com/hotuns/MotionStudio/blob/v0.26.0/vendor/sdl3/README.md
[v3]: https://tencent-bbs.cdn.flydigi.com/flydigi/pdf/Vader3_usermanual.pdf
[v4]: https://help.flydigi.com/docs/fk6fgtexhroeq72d
[v3sdl]: https://github.com/libsdl-org/SDL/issues/14938
[v4ids]: https://github.com/df1157938/BattWatch/pull/2
[v5]: https://help.flydigi.com/docs/ldzvqvqk6cv3adez
[fly]: https://help.flydigi.com/docs/tggqkqa75afq8qfo
[a6]: https://help.flydigi.com/docs/er-lian-jie-zhi-nan-CICi
[g8]: https://gamesir.com/support/manuals/gamesir-g7-pro-aimlabs-edition
[g8steam]: https://www.reddit.com/r/Gamesir/comments/1vamgfz/current_state_of_steam_input_on_g7_pro_8k/
[g8hid]: https://github.com/RamazanKara/nightjar/issues/321
[g8match]: https://github.com/libsdl-org/SDL/blob/e21b424c76b3c27cf07b420cfd565292c876d554/src/joystick/SDL_joystick.c#L4438-L4446
[t8]: https://gamesir.com/pages/faq-tarantula-pro-8k-pc
[firm]: https://github.com/libsdl-org/SDL/blob/e21b424c76b3c27cf07b420cfd565292c876d554/src/joystick/hidapi/SDL_hidapi_gamesir.c#L137-L146
[p2]: https://manual.8bitdo.com/pro2/pro2_bluetooth_android.html
[p3]: https://download.8bitdo.com/Manual/Controller/Pro3/8BItDo-Pro-3-Bluetooth-Gamepad-for-EN.pdf
[u2]: https://manual.8bitdo.com/Manuals/ultimate-2-wireless-controller/file/Ultimate-2-Wireless-Controller-EN.pdf
[bit]: https://www.8bitdo.com/steam/
[a4]: https://help.flydigi.com/docs/JEMLPKh8
[v2]: https://www.pcgamingwiki.com/wiki/Controller%3AFlydigi_Vader_2
[v2p]: https://tencent-bbs.cdn.flydigi.com/flydigi/pdf/230109-F1P.pdf
[u2c]: https://download.8bitdo.com/Manual/Controller/Ultimate/Ultimate-2C-Wireless-Controller.pdf
[sn]: https://manual.8bitdo.com/sn30pro/sn30pro_bluetooth_android.html
[cym]: https://help.gamesir.sa/en/articles/1789637571-game_sir-cyclone-2-user-manual
[tarm]: https://help.gamesir.sa/en/articles/1789637855-game_sir-tarantula-pro-user-manual
[novam]: https://help.gamesir.sa/en/articles/1789637691-game_sir-super-nova-user-manual
[g7c]: https://gamesir.com/pages/tutorials-how-to-connect-g7-pro
[mo2]: https://bigwon-us.oss-us-west-1.aliyuncs.com/Support/Instructions/rainbow-2-pro/02_C1%20Pro_%E4%B8%AD%E8%AF%AD.pdf
[blitz]: https://www.manualslib.com/manual/3591107/Bigbig-Won-Blitz-2.html
[r3]: https://manuals.plus/mojhon/rainbow-3-wireless-game-controller-manual.pdf
[zeus]: https://manuals.plus/beitong/zeus-2-analog-optical-elite-game-pad-manual.pdf
[ashura]: https://finance.sina.cn/tech/2022-07-25/detail-imizmscv3435574.d.html
[kk]: https://www.gulikit.es/wp-content/uploads/2024/02/NS39-GuliKit-KK3-MAX-User-Manual-ENG.pdf
[kkp]: https://manuals.plus/m/9e9401b9a94159b6b36974119e9a63716617556722d19bce346f5f333a276dca_optim.pdf
[elves]: https://manuals.plus/m/d886b577b5042079d5937ce022ac756b1fcc3b0ac44cbdceddc3225cbe0f3874
[chitu]: https://www.mobapad.com/products/mobapad-chitu2-switch-2-controller
[mach]: https://device.report/m/b316e41c6a3c09a5d38519f2cf1153cbcbf4f9fc8220cba3b9369d2558942cae.pdf
[mach2]: https://m.media-amazon.com/images/I/C1NmwMq3rXL.pdf
[mb]: https://www.manba.cc/pages/manba-one-compatible-platforms
[diag]: https://github.com/hotuns/MotionStudio/blob/v0.26.0/src/studio/DevicePage.tsx#L139-L150
[flydrv]: https://github.com/libsdl-org/SDL/blob/e21b424c76b3c27cf07b420cfd565292c876d554/src/joystick/hidapi/SDL_hidapi_flydigi.c#L237-L307
[gdrv]: https://github.com/libsdl-org/SDL/blob/e21b424c76b3c27cf07b420cfd565292c876d554/src/joystick/hidapi/SDL_hidapi_gamesir.c#L365-L396
[bdrv]: https://github.com/libsdl-org/SDL/blob/e21b424c76b3c27cf07b420cfd565292c876d554/src/joystick/hidapi/SDL_hidapi_8bitdo.c#L182-L253
[ids]: https://github.com/libsdl-org/SDL/blob/e21b424c76b3c27cf07b420cfd565292c876d554/src/joystick/usb_ids.h
[map]: https://github.com/libsdl-org/SDL/blob/e21b424c76b3c27cf07b420cfd565292c876d554/src/joystick/SDL_gamepad.c#L1291-L1315
[bmap]: https://github.com/libsdl-org/SDL/blob/e21b424c76b3c27cf07b420cfd565292c876d554/src/joystick/SDL_gamepad.c#L1219-L1233
