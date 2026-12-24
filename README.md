# Motion Studio

Motion Studio is a **controller mapper and gyro aiming tool for Windows x64**. Use a stick for broad turns and tilt your controller for fine adjustments, map buttons to keyboard shortcuts, or play through a virtual Xbox 360, DualShock 4, or DualSense controller.

[Download the latest release](https://github.com/hotuns/MotionStudio/releases/latest) · [Quick start in English](https://ms.hotuns.me/docs/english/) · [中文官网与教程](https://ms.hotuns.me/)

Motion Studio succeeds [JSM Studio](https://github.com/hotuns/JSM_Studio). It runs locally without an account and supports English and Simplified Chinese.

## Get started

1. **Install Motion Studio.** Download the file ending in `-x64-setup.exe` from [GitHub Releases](https://github.com/hotuns/MotionStudio/releases/latest). The installer is recommended for everyday use. Each release also includes a portable ZIP and SHA-256 checksums.
2. **Connect your controller** over USB, a wireless receiver, or Bluetooth. Choose English on first launch. Check the buttons, sticks, and motion sensors in **Devices and input**. You can observe input without installing output drivers.
3. **Choose a profile.** For a first try, select **Controller and gyro**. Hold the left trigger to aim with the gyro through the virtual right stick.
4. **Select Start mapping before launching the game.** If a component is missing, follow the installation prompt and start mapping again. Use **Pause mapping** to keep the virtual controller connected during a break. **Stop mapping** releases the device. Shortcuts are off by default. To use **F12**, enable shortcuts and assign it to Stop mapping in **System settings**.

If the game responds twice to each button press, it may be reading both the physical and virtual controllers. Check **System settings → Component management** for HidHide, then restart the game with mapping already active. Minimizing Motion Studio to the tray keeps mapping running.

## What you can do

| Feature | How it works |
| --- | --- |
| Game profiles and layers | Give a game separate infantry and vehicle profiles. Add a layer that lowers gyro sensitivity while you hold the aim button. Switch profiles by game, shortcut, or system cursor visibility. |
| Button mapping | Bind taps, holds, double taps, presses, and releases. Combine up to four controller inputs and assign keyboard shortcuts, mouse actions, or virtual gamepad controls. |
| Gyro and Flick Stick | Aim through the mouse or virtual right stick. Tune sensitivity, smoothing, acceleration, and coordinate space. Use Flick Stick for quick turns or pass sensor data through to supported games. |
| Game Stick Scan | Measure horizontal right-stick response from game-window motion. Inspect the dead zone and relative turn speed, preview a compensation curve, and repeat the scan to check the result. |
| Controller Lab | Inspect stick precision, gyro samples, and accelerometer readings. Compare actual input, processing, and output rates and the variation in their timing. |
| Overlay & OBS | Display controller input and mapped output on the desktop, in an OBS browser source, or both. |
| Gyro practice | Compare saved and draft settings using the same recorded movement. Practice in a WebGL 2 range without sending input to the desktop or a game. |

Use Game Stick Scan only in a practice area where screen capture and automated input are allowed. Frames are analyzed locally in memory. Review the measured curve before writing it to your **Linearization** draft.

Official plugins ship with the app except **Gyro practice**, which you can install under **System settings → Plugins**. You can also import user plugins and write custom gyro filters in Rhai.

## Profiles and sharing

Organize settings by **game → profile → layer**. A profile contains actions, sticks, triggers, touch controls, and gyro settings. Use **Ctrl+Z** to undo and **Ctrl+Y** or **Ctrl+Shift+Z** to redo. Profile history keeps up to 20 archived versions that you can preview and restore to a draft.

- **Share a file.** Export one profile or a whole game as an `.msconfig` file. A game export includes its profiles, layers, default profile, and game-specific switching rules. Exports include unsaved edits without applying them. Drag a file into the main window to preview it before importing. Legacy `.toml` profiles are also supported.
- **Share a code.** Creating a share code uploads the selected content, including drafts and scripts. Anyone with the code can download it until it expires or you revoke it. The default lifetime is 30 days. Revoking a code leaves previously imported copies intact. Keep `shares-v1.json` private because it contains revocation credentials.
- **Keep local settings separate.** Profile exports exclude device paths, HidHide rules, sensor offsets, global switching rules, and interface preferences. Imported custom filter scripts start disabled.

## Portable edition and migration

Extract the entire ZIP into a writable folder and run `Motion Studio.exe` from its root. Keep `portable.flag` in place. To move the portable edition, quit from the system tray and copy the entire folder.

| Edition | Default data folder |
| --- | --- |
| Installed | `%APPDATA%\io.hotuns.motionstudio` |
| Portable | `Data\Studio` inside the portable folder |

Both editions support in-app updates. They share Windows drivers, keep separate data folders, and cannot run at the same time.

### Move to the installed edition

Save any drafts, then choose **one** of these paths.

- **From portable v0.36.0 or later**, open **System settings → Version and data → Move to installed edition**. Confirm the transfer, wait for the data to be ready, then quit from the system tray. Launch the installed edition v0.36.0 or later to finish.
- **From an older portable version**, quit the portable app. In the installed edition v0.36.0 or later, open **System settings → Version and data → Import from portable edition**. Select the folder containing `portable.flag` and `Data`. The app restarts to complete the import.

**Your portable files stay intact.** The installed edition backs up its existing data before replacing it. Migration copies profiles, history, settings, training records, and the filter library. It does not merge changes or keep the two editions in sync. You can restore the previous backup under **Version and data**.

Check your profiles and shortcuts before removing the portable folder. Plugin binaries, Windows shortcuts, and startup entries stay with their original installation.

### Import from JSM Studio

Open **Games & profiles → More actions → Import text profile** and select the TXT file exported from JSM Studio. Review the conversion report before creating the profile. Complex tap and hold bindings and dynamic file loading may need manual adjustments. Run only one mapper at a time.

## Drivers and compatibility

| Output or feature | Component |
| --- | --- |
| Keyboard, mouse, virtual Xbox 360 and DualShock 4 | HIDMaestro |
| Virtual DualSense | Bundled usbip-win2 virtual USB host driver |
| Hide the physical controller from games during mapping | HidHide |

Motion Studio includes the driver components required for virtual DualSense output. You can install them from **System settings → Component management**. You do not need to install a separate USB/IP client.

The app and input engine run with standard user privileges. Windows may request administrator approval for driver maintenance or first-time virtual device creation. When automatic hiding is enabled, Motion Studio removes the rules it added when mapping stops or the app exits.

Automatic reconnection uses the original device path. After changing USB ports, receivers, or controller modes, you may need to select the device again. Cursor-based switching detects the Windows cursor only. Compatibility varies by game, anti-cheat system, and privilege level. Motion Studio does not modify game processes.

## Build from source

Use Windows x64 with the Rust MSVC toolchain, Microsoft C++ Build Tools, Node.js 22.12 or later, and the WebView2 Runtime.

```powershell
npm ci
npm run dev
```

The frontend dev server listens on port 1435. Use the Tauri desktop window for controller input and mapping. Set `MOTION_STUDIO_DATA_DIR` to use an isolated data folder.

| Command | Output |
| --- | --- |
| `npm run build` | Portable folder, ZIP, and standalone practice plugin under `artifacts/` |
| `npm run build:installer` | NSIS installer under `target/release/bundle/nsis/` |

<details>
<summary>Development checks</summary>

```powershell
npm test
npm run test:ipc
npm run verify:resources
npm run verify:i18n
npm run test:plugins
cargo clippy -p motion-core -p motion-engine -p motion-studio --no-deps -- -D warnings
```

</details>

## Architecture and credits

The Tauri 2 and React interface manages profiles and device sessions. A separate Rust process handles input, motion processing, and output. Motion Studio uses [FlexInput](vendor/flexinput/) pinned to `c69f53ad3bca4ed34ef5f2d63509addaa7c767be` under the MIT license, a shared [SDL3 runtime](vendor/sdl3/README.md), and GamepadMotionHelpers for gravity estimation.

See the [project license](LICENSE), [third-party notices](THIRD_PARTY_NOTICES.md), and [vendored source manifest](vendor/flexinput/manifest.json).

### Further reading

Most detailed guides are in Simplified Chinese.

- [Interactive tutorials](https://ms.hotuns.me/docs/) · [Controller connection guide](https://ms.hotuns.me/controllers/) · [PDF manual](https://ms.hotuns.me/manual.pdf)
- [Bindings](docs/bindings.md) · [Layers and triggers](docs/action-layers-and-triggers.md) · [Gyro controls](docs/motion.md) · [Game calibration](docs/game-angle-calibration.md)
- [JSM import](docs/jsm-import.md) · [HidHide behavior](docs/hidhide-lifecycle.md) · [Output compatibility](docs/output-compatibility.md)
- [Plugin development](docs/plugins.md) · [Custom motion filters](docs/custom-motion-filters.md) · [Architecture](docs/architecture.md) · [FlexInput integration](docs/flexinput-reuse.md)
