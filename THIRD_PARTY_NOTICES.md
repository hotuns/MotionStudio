# Third-party notices

Motion Studio is an independent application. The project contains adapted open-source components and unmodified optional driver installers. See the included license texts before redistribution.

| Component | Source / version | Use and license |
| --- | --- | --- |
| FlexInput | https://github.com/x-iso/FlexInput/tree/c69f53ad3bca4ed34ef5f2d63509addaa7c767be | Core, evaluation, JSM Config, SDL input and supporting parsers, selected node descriptors and native output devices. MIT, licenses/FlexInput-MIT.txt |
| FlexInput Steam Controller | https://github.com/x-iso/FlexInput/tree/c44a509694f5adf7471744f5c63107453d1b3200 | Steam Controller modules, front-view paths from app/assets/SC/sc2.svg and model color palette. © 2026 x.iso. MIT, licenses/FlexInput-MIT.txt |
| Steam Controller 3D model | [Valve](https://gitlab.steamos.cloud/SteamHardware/SteamController), FlickStick Videos and [ceski](https://github.com/ceski-1/3d-controller-overlay) via FlexInput c44a5096 | © 2026 Valve Corporation, FlickStick Videos and ceski. Motion Studio converted the OBJ files to GLB, named the parts, added touch transforms, finishes and button markings. This model and its adaptations are licensed separately under [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) for non-commercial use only. See [credits and changes](licenses/Steam-Controller/CHANGES.md). No affiliation with or endorsement by Valve is implied. |
| GamepadMotionHelpers | https://github.com/JibbSmart/GamepadMotionHelpers/tree/39b578aacf34c3a1c584d8f7f194adc776f88055 | Standalone JoyShockMapper sensor fusion and gyro bias calibration. MIT, licenses/GamepadMotionHelpers-MIT.txt |
| 3D Controller Overlay | https://github.com/larfingshnew/3d-controller-overlay via FlexInput c69f53ad | Xbox One, Xbox 360, DualSense, DualShock 4 and Switch Pro model parts packed as GLB. MIT, licenses/3D-Controller-Overlay-MIT.txt |
| three.js | https://github.com/mrdoob/three.js/tree/r187 | WebView controller rendering and model import. MIT, licenses/Three-MIT.txt |
| HIDMaestro | https://github.com/hifihedgehog/HIDMaestro/releases/tag/v2.0.1 | Embedded unmodified x64 DLLs/INFs and model data via pinned FlexInput; driver 2.0.0.2201; MIT, licenses/HIDMaestro-MIT.txt. Machine-local signing occurs only on explicit installation. |
| SDL | https://github.com/libsdl-org/SDL/tree/e21b424c76b3c27cf07b420cfd565292c876d554 | Official SDL 3.5.0 development build for Windows x64, shared DLL and MSVC import library. Zlib license in licenses/SDL.txt. Build provenance and retired Apex 6 Pro workaround in vendor/sdl3. |
| sdl3-rs / sdl3-sys | 0.20.0 / 0.7.1+SDL-3.4.16, pinned in Cargo.lock | Rust bindings to the single shared SDL 3.5.0 development runtime. MIT / zlib licenses in licenses/sdl3-rs-MIT.txt and licenses/sdl3-sys-zlib.txt. |
| hidapi | 2.6.7, pinned in Cargo.lock | Dependency of the vendored input providers; MIT, licenses/hidapi-MIT.txt |
| OpenFlydigi | https://github.com/mkaliaha/openflydigi/tree/9ab15b4b8a75e1d43904909525da8729e9a9b53e | MIT protocol and waveform references ported to the APEX haptic adapter, licenses/openflydigi-MIT.txt. No GPL GUI or APEXtoDS binary is included. |
| QuickJS and quickjs-emscripten | quickjs-emscripten-core and @jitl/quickjs-singlefile-cjs-release-sync 0.32.0, https://github.com/justjake/quickjs-emscripten | Isolated JavaScript runtime for user plugins. MIT notices in licenses/QuickJS-emscripten-MIT.txt. |
| Rhai | https://github.com/rhaiscript/rhai, 1.27.0 pinned in Cargo.lock | Optional numeric motion-script runtime; MIT OR Apache-2.0, licenses/Rhai-MIT.txt and licenses/Rhai-Apache-2.0.txt. No file/module or input/output-device API is exposed to scripts. |
| JSM Studio codebase | https://github.com/hotuns/JSM_Studio | Adapted React workspace, visual styles and controller artwork, Windows driver inventory, HidHide management and installer handling. Original notice retained in licenses/Studio-origin.txt |
| HidHide | 1.5.230.0, https://github.com/nefarius/HidHide | Optional original driver installer; MIT notice in src-tauri/drivers |
| usbip-win2 | [0.9.8.1](https://github.com/vadimgrn/usbip-win2/releases/tag/v.0.9.8.1) | Four unmodified x64 host controller and audio filter files. BSD-2-Clause notice in src-tauri/drivers/USBip-LICENSE.txt |
| HIDMaestro USB/IP installer | [9866baf6](https://github.com/hifihedgehog/HIDMaestro/tree/9866baf60312fcf847ab01d528b09e11ff652281/sdk/HIDMaestro.Core/Internal/Usbip) | Adapted scoped host and root-hub setup. MIT notice in licenses/HIDMaestro-MIT.txt |

Cargo.lock and package-lock.json pin application dependencies including Tauri, React, Vite, serde, glam and Windows bindings. Those dependencies retain their respective upstream licenses. Motion Studio does not ship the FlexInput graphical editor or adopt its profile file format.

The software updater uses tauri-plugin-updater 2.14.1, rustls 0.23.46, ring 0.17.14, minisign-verify 0.3.0 and zip 4.6.1. Their original license files are retained under licenses/software-updater, including ring's BoringSSL and other third-party notices.

From 0.6.1, the pure curve, One Euro, decay and brake algorithms are compiled directly from the pinned FlexInput crates/engine/src/eval/modules/jsm/cc.rs (original SHA-256 77a0e23fe3be21d06b1a74880fbb409ecc9160fc32c1e0407137c8f5a0981a08), under the same MIT license. crates/engine/src/motion_curves.rs is a compatibility re-export. Motion Studio uses the pinned FlexInput JSM Config parser for import and the JSM analog state machine for two-stage triggers at runtime. FlexInput credits JoyShockMapper by Julian “Jibb” Smart and Nicolas Lessard for the configuration language and rules, and the JSM Custom Curve fork by evan1mclean for its gyro additions. Motion Studio's time-weighted trackball and bounded turn scheduling adapt the pinned aim.rs and rws.rs algorithms. HID mouse streaming and pacing follow keymouse_hm.rs and the upstream I/O loop and reuse the original HrWaiter. The vendor manifest records the two original reference files. Studio adds timestamped-sample, ordered transition and cancellation adapters. The local aim.rs adaptation also reports the actual x acceleration multiplier to the post-sensitivity transform so an active counter-steer boosted half-axis can exclude acceleration while pitch keeps it; the original MIT license text at licenses/FlexInput-MIT.txt is retained and the vendored hash is recorded in the vendor manifest.

## DualSense speaker audio codec

The Windows engine links libopus via opus 0.4.0 and opusic-sys 0.7.9. See licenses/libopus-BSD.txt and licenses/opus-rs-MIT.txt.

## DS5Dongle

Bluetooth grip report layout from [DS5Dongle](https://github.com/awalol/DS5Dongle/tree/37fe79b66acab55327a773b5bc751170ad218830).

MIT License

Copyright (c) 2026 awalol

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
