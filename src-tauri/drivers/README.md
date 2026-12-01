# Bundled driver installers

These unmodified official installers are redistributed for optional installation from Motion Studio's Settings & components page. They are included as Tauri resources; the frontend does not download them at runtime.

Motion Studio 0.6.0 also embeds HIDMaestro v2.0.1's driver package (INF DriverVer 2.0.0.2201) through the pinned FlexInput native client, inside motion-engine.exe. Its four original DLL/INF files and MIT license live in vendor/flexinput/crates/hidmaestro/driver and are covered by the vendor SHA-256 manifest. Explicit in-app installation signs the package on the user's machine with a non-exportable local key and a Motion Studio certificate. Device creation never installs/replaces drivers. See docs/hidmaestro-output.md and licenses/HIDMaestro-MIT.txt.

| Component | Bundled release | Upstream |
| --- | --- | --- |
| HidHide | 1.5.230.0, Windows x64 | https://github.com/nefarius/HidHide/releases/tag/v1.5.230.0 |
| ViGEmBus | 1.22.0 | https://github.com/nefarius/ViGEmBus/releases/tag/v1.22.0 |
| usbip-win2 | 0.9.8.1, Windows x64 | https://github.com/vadimgrn/usbip-win2/releases/tag/v.0.9.8.1 |

The USBip package includes its original installer; see `USBip-LICENSE.txt` (BSD-2-Clause). Component setup invokes Inno Setup with restart suppressed, a separate restart-required exit code and a log in the Studio data directory.

License notices are included in `HidHide-LICENSE.txt` (MIT) and `ViGEmBus-LICENSE.txt` (BSD-3-Clause). `manifest.json` records original asset URLs, source release links, exact sizes and SHA-256 checksums. The HidHide and ViGEmBus executable signatures were verified as valid, signed by Nefarius Software Solutions e.U., when the assets were added.

Run `npm run verify:resources` before building. Tauri build/dev hooks verify the resources. The backend verifies file size and SHA-256 again before launching an installer, accepts only known component IDs, and refuses to reinstall an existing driver through the quick-install button.

HidHide and ViGEmBus use the original Advanced Installer EXEs with `/exenoui /qn /norestart`, after the user explicitly selects installation and approves Windows elevation. The wizard is suppressed; Motion Studio itself continues running without elevation and never automatically reboots. `/L*V` writes `driver-install-hidhide.log` or `driver-install-vigem.log` in Studio's data directory. Cancelled authorization, failure and restart-required exit codes remain distinct. The setup guide installs only missing required components sequentially, rechecks each item, and stops on cancellation/failure. Installer launch is never part of startup or automated tests. The parameters are documented in [Advanced Installer's bootstrapper reference](https://docs.advancedinstaller.com/exe-setup-file.html); both pinned releases' `.aip` projects confirm this installer format.

HidHide CLI/configuration tools are optional for automatic hiding. Driver readiness uses the existing FlexInput native control API and the active session's status; it does not launch the CLI. The original official installer is kept intact, including its optional management tools.

To update a bundled release, replace its installer from the original upstream, verify its signature, update its entry and license notice, and run the verification/tests. Never change checksums merely to accept an unexplained modified file.
