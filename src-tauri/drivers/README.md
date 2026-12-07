# Bundled drivers

The Components page checks the current profile and offers installation only after a user action. A batch shares one administrator prompt. The elevated engine accepts fixed operations over an authenticated pipe, verifies each resource against its compiled manifest, and stages trusted bytes in a directory restricted to administrators and SYSTEM. Setup stops on failure or cancellation. Restart requests are reported to the user.

| Component | Release | Distribution |
| --- | --- | --- |
| HIDMaestro | [2.0.1](https://github.com/hifihedgehog/HIDMaestro/releases/tag/v2.0.1) | Original DLL and INF pairs embedded by the pinned FlexInput client. Driver version 2.0.0.2201. See licenses/HIDMaestro-MIT.txt. |
| HidHide | [1.5.230.0 x64](https://github.com/nefarius/HidHide/releases/tag/v1.5.230.0) | Original Advanced Installer executable with MIT notice in HidHide-LICENSE.txt. |
| usbip-win2 | [0.9.8.1 x64](https://github.com/vadimgrn/usbip-win2/releases/tag/v.0.9.8.1) | Four unmodified signed-package files with BSD-2-Clause notice in USBip-LICENSE.txt. |

HIDMaestro creates a non-exportable local signing key and a Motion Studio certificate during explicit installation. The output session never installs drivers. Repair checks for live users and removes the old package before redeployment.

HidHide uses `/exenoui /qn /norestart`. Its optional tools are unnecessary for automatic hiding. Setup reads the installer log in the private staging folder on failure. Exact registered Windows MSI product identities are used for repair and removal.

The usbip-win2 files come from the original Inno package recorded in manifest.json. The extraction method and file hashes follow [prepare_usbip.ps1](https://github.com/hifihedgehog/HIDMaestro/blob/9866baf60312fcf847ab01d528b09e11ff652281/scripts/prepare_usbip.ps1) and [UsbipPackage.json](https://github.com/hifihedgehog/HIDMaestro/blob/9866baf60312fcf847ab01d528b09e11ff652281/sdk/HIDMaestro.Core/UsbipPackage.json). Use the hash-pinned unpacker to extract the four named files from the archive's `{tmp}` directory. Check both SYS signatures, the CAT signature, and all four SHA-256 hashes. Keep the original INF bytes and line endings.

Studio reuses existing USB/IP controllers. For new installations it stages the signed UDE package, creates a uniquely marked root host and registers the filter only on that controller's virtual hub. It never runs the full USB/IP client installer or installs the global root-hub extension. Direct removal requires the local ownership record, checks for other controllers and imports, and never forces removal of a shared package. External installations remain under their original manager.

ViGEmBus is no longer distributed. The old BSD notice remains for attribution. Detected legacy installations can be removed explicitly from Components.

Run `npm run verify:resources` when changing packages. Record source, license, size, hashes and the reason for each change.
