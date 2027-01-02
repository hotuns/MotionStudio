# Studio interaction over FlexInput

## Controller mode guidance

FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be` exposes controller buttons,
paddles, miscellaneous controls and motion through
`crates/devices/src/sdl_backend.rs`. Studio displays the selected device's
existing capabilities and recent motion counters from
`crates/host/src/runtime/signals.rs` alongside model-specific advice. The
connection check excludes Switch Capture from independent rear-button results.
The in-app catalog limits enhanced mode instructions to reviewed models and
transports. Driver support refers to SDL `e21b424c76b3c27cf07b420cfd565292c876d554`,
`src/joystick/hidapi/SDL_hidapi_{flydigi,gamesir,8bitdo}.c` and
`src/joystick/SDL_gamepad.c`. MS hardware tests are labeled separately.
No changes to vendor code, device modes, event timing or mappings.

## DualSense feedback channels and audio recovery

At FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, Studio uses
`crates/virtual/src/composite_device.rs` for the ordered grip commands,
trigger updates, speaker test and lightbar state, and the existing
`flexinput_usbip::PcmSink` callback for game audio. The upstream virtual
device does not manage selected physical audio endpoints or user preferences.
Studio selects a single physical writer in `crates/engine/src/feedback.rs`,
filters game channels before local overrides in `crates/host/src/runtime.rs`,
and contains optional USB or Bluetooth audio failures in
`crates/engine/src/dualsense_relay.rs`. Audio warnings last for the current
session. The virtual device and existing SDL control writer keep running.
No vendor source, sample timing, transport format or SDL runtime changed.

## Curve inspection and local zoom

FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be` exposes biased point sampling in
`crates/engine/src/eval/curves.rs::sample_curve`. It has no editor viewport or
screen-space hit testing. Studio projects the existing plot into a local view
in `src/studio/curve-viewport.ts` and uses the existing `src/response-curve.ts`
samplers or native preview samples for hover values. Cubic edits still use
`crates/engine/src/bezier.rs::split` and runtime sampling stays in `bezier::sample`.
View state is transient. There are no changes to profiles, input or output processing.

## Controller setup and input verification

FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be` exposes device capabilities in
`crates/devices/src/sdl_raw.rs::SdlBackend::event_devices` and timestamped input in
`crates/devices/src/raw.rs::{RawDevice,RawEvent}`. The host already exposes these
through discovery and the observation status in `crates/host/src/runtime.rs`.
Studio reads that status and its input serial to mark optional checks for the
current session. A rear-button check reports the input Windows exposed during
the requested press. Hardware identity, mode and onboard mapping cannot be
inferred from a compatibility name or a repeated face button. The local model
guide is a manual lookup only. No changes to device providers or sample clocks.

## Turbo timing preview

FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, `crates/engine/src/eval/activation.rs`,
owns runtime timing in `PressGate::sample_at` and `apply_turbo`. These consume live
clock ticks and expose no future edge list to the WebView. Studio's
`src/studio/command-timing.ts` projects the nominal 50% duty cycle after the existing
output delay, clipping it at release or the preview horizon. The chart and player
share these intervals. Layer-only commands follow `engine/layer_actions.rs`, which
observes the unmodulated gate. No vendor or output path changes.

## Switch Pro batched sensor timing

Pinned FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be` uses
`crates/devices/src/raw.rs::capture` to enqueue SDL gyro and accel events with
both timestamps. The separate HID path in `crates/devices/src/gyro.rs::parse_switch_pro`
documents three IMU readings in report `0x30`. The SDL seam preserves their order
and leaves the integration clock to the consumer. Studio's `SampleClock` in
`crates/engine/src/timing.rs` detects shared arrivals with advancing sensor time
on `057e:2009`. It uses the sensor clock within and across reports for integration
and virtual IMU timestamps. Host time continues to govern button edges, sample
freshness and stalls. No vendor changes, new HID reader or fixed sample rate.

## Foreground game associations

Pinned FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, unchanged.
`crates/virtual/src/display_clock.rs::foreground_monitor` uses the foreground
window to choose a display clock. It does not expose an executable matcher,
process lifetime or game profile policy. Studio tracks these in
`src-tauri/src/game_windows.rs` and `game_policy.rs` and keeps associations
in local Settings. The policy reuses the existing Start, Apply and Stop
commands and the host's output release, calibration and reconnect paths.
The profile picker reads the same verified game identity and foreground state
from the client snapshot. Browsing a game or a rule scope is local UI state
and sends no mapping command.
There are no changes to FlexInput, SDL, input processing or output algorithms.

## Per-stick deadzone shape and virtual stick boundary

Pinned FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, unchanged.
Both contours use `crates/core/src/area.rs` (`AreaLayout::circle_rings`,
`border_coord_of`, `edge_radius_at`, and the edge's `square` and `corners` fields).
`crates/engine/src/eval.rs::preprocess_device_sources` and
`crates/engine/src/eval/device_cal.rs::{preview_stick, apply_deadzone}`
provide calibration and a scalar radial deadzone. They have no directional
cutoff. Studio removes the remaining travel up to the selected contour,
rescaling to keep the unit edge fixed and reserving at least 1% travel.
This feeds the vector and scalar pins before region and direction detection.

`crates/engine/src/eval/compute.rs::VectorResponseCurve` shapes response
but has no destination contour. Studio scales the tuned virtual stick by the
directional edge radius before compensation and gyro mixing. This follows
the physical source even with swapped bindings. An omitted boundary bypasses
the adjustment. Mouse motion and region detection ignore the output shape.
The editor reuses the native calculations on draft inputs and requests
angular contour samples for drawing. Simulated pushes never enter the live bus.

## Device health and DualSense Control Center

Pinned FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be` remains unchanged.

- `crates/devices/src/sdl_raw.rs::select_events` owns the selected gamepad. Studio reads SDL_GetGamepadPowerInfo and SDL_GetGamepadConnectionState on that same capture worker every five seconds via the existing delayed SDL imports. `crates/devices/src/gyro.rs::decode_battery` belongs to the raw HID backend. No second HID reader is started. Bluetooth identification uses the existing devnode interface ancestry. Unidentified wireless links are not assigned a radio protocol.
- The existing per-event path feeds runtime/signals.rs. Online variance uses advancing sensor timestamps only. One-second counter differences measure polls, input changes and output reports separately. The graph does not change event timing or integration.
- `crates/devices/src/sdl_raw.rs::event_feedback` handles game lighting and motors. The SDL adapter lacks ownership controls for player and microphone indicators. Studio uses the existing 47-byte effect writer on the selected SDL worker, following `crates/devices/src/gyro.rs::player_led_mask` and the DualSense valid flags. Only changed LED fields are enabled. The existing relay remains responsible for adaptive triggers and haptics.
- `crates/devices/src/sdl_raw.rs::event_devices` may enumerate HIDMaestro companions without the SDL virtual flag. Studio excludes names containing HIDMaestro case-insensitively before selection, retaining the existing origin checks and `crates/core/src/own_virtual.rs::is_own_usb_serial` guard.
- Trigger input testing uses the existing status axes 4 and 5 from `crates/devices/src/sdl_raw.rs::event_snapshot` and `take_raw_event` at the commit above. SDL exposes values without a reliable analog capability flag. Studio reports observed travel per side in the editor only, without a second reader, profile changes or changes to input processing.
- Studio computes rainbow, trigger depth and battery indicator values from the existing runtime clock, selected pad axes and power sample. It reuses the same feedback path and player LED masks above without extra polling. The bundled, removable editor uses existing profile effects and trigger preview commands.
- FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be` has no independent physical speaker/headset level API in `crates/devices/src/gyro.rs`. The controls in `crates/usbip/src/audio.rs` address the virtual device. Studio sends only the selected volume and routing fields through the same SDL worker as the indicators. The [DualSense Tester output controls](https://github.com/daidr/dualsense-tester/blob/main/src/router/DualSense/views/OutputPanel.vue) and [volume ranges](https://github.com/daidr/dualsense-tester/blob/main/src/utils/dualsense/audioVolume.ts) provided protocol references. No audio stream or additional device handle is opened.
- The plugin reuses the physical container matching in dualsense_relay.rs and FlexInput `crates/devices/src/devnode.rs` for Windows endpoint volume and mute. No default audio device fallback or global mixer control.

- Studio persists the last applied speaker percentage in local settings. The USB and Bluetooth game relay in dualsense_relay.rs restores the speaker routing and level through the selected SDL worker on activation and resume. FlexInput at c69f53ad3bca4ed34ef5f2d63509addaa7c767be supplies the virtual PCM stream in crates/usbip/src/audio.rs and documents the output flags in crates/devices/src/gyro.rs. Physical volume policy remains in Studio, independent of grip gain and temporary sound tests.

## Controller mapping shortcuts

At FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, `crates/engine/src/eval/modules/remapper.rs::chord_raw_held` evaluates card pins inside an active graph. Starting from idle has no graph. Studio checks the completing button edge on its existing ordered SDL input stream, then routes start and stop through the same Studio lifecycle as tray commands. Snapshots only seed held state. No vendor changes.

## Independent trigger settings

FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be` uses one digital enable in `crates/engine/src/eval/device_cal.rs` and a shared settings argument in the headless `crates/engine/src/eval/modules/jsm/analog.rs::TriggerStages::tick`. Let the native calibration loop skip individual sides, falling back to the upstream enable when overrides are absent. Add a two-settings entry point around the same analog state machine, retaining the original tick entry point. Studio supplies optional per-side thresholds and composes the presets from existing range, stage, digital and feedback parameters. The draft meter estimates calibrated travel and the digital press point without temporal debounce. Live output reads the existing virtual pad preview. No changes to original hashes, algorithms or licenses.

## DualSense trigger controls

At FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, `crates/engine/src/eval/device_cal.rs::apply_trigger_range` and `crates/engine/src/eval/modules/jsm/analog.rs` determine calibrated soft and full pulls before digital snap. Studio inverts that calibration for hardware zones, leaving the action state machine untouched. Progressive resistance composes suffix masks from the existing Feedback encoder because its public effect uses a single force. Preview uses the same resolver and selected SDL writer as normal mapping. Studio renews the preview while the editor is active. The engine restores output on explicit release or a missed 1.5-second heartbeat, without a fixed session limit.

At FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, `crates/devices/src/gyro.rs::encode_trigger_effect` already implements the DualSense effects but is private to the device backend. Expose its parameter struct, fields and encoder without changing the encoding. Studio selects modes from `crates/core/src/automap.rs::TriggerMode`, maps user levels 1–8 to 0–7, and arbitrates per-side game and profile effects through the selected SDL capture worker. No extra device handle, polling loop or SDL library. Original hashes and license notices are retained.

## Virtual trigger outputs from actions

FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be` supplies the trigger calibration in `crates/engine/src/eval/device_cal.rs`, activation timing in `crates/engine/src/eval/activation.rs` and the virtual encoding in `crates/hidmaestro/src/encode.rs`. Its AutoMap digital trigger bridge in `crates/engine/src/eval.rs` only fills missing analog values. Studio needs an active button to contribute even when physical travel exists. Studio keeps one continuous binding per axis, parses optional integer percentages on action outputs such as `pad:right_trigger:30` once during action compilation and takes the maximum of live travel and active fixed depths in `ActionPins::hold_pad`. The existing analog-first output and digital button flags remain in use. No vendor changes.

## Personal presets and gyro practice

FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be` provides raw SDL events in `crates/devices/src/sdl_backend.rs`, coordinate conversion in `crates/engine/src/eval/modules/jsm/motion.rs`, and sampled aiming and smoothing in `crates/engine/src/eval/modules/jsm/aim.rs`. The existing Studio `motion_core::engine::Engine` and its `engine/jsm.rs` adapter run these same paths for practice. No vendor files, hashes, licenses or SDL imports change.

At the same commit, `crates/engine/src/eval/modules/jsm/analog.rs` and `crates/engine/src/eval/modules/jsm/pad.rs::virtual_stick` provide stick processing and virtual output. Studio's `crates/engine/src/engine/jsm.rs::JsmAim::camera_rate` evaluates the existing forward response (`StickCarrier::native` or the configured right-stick curve) on the resulting stick, converting the Y direction for the camera. FlexInput cannot know a game's actual camera. Studio projects the configured speed over output ticks and mouse counts over counts per degree. This is an estimate. Sensor passthrough requires a game and is rejected here.

IPC v49 in `crates/host/src/runtime/training.rs` prepares an independent Engine without an output sink, only for a matching observation revision. For the 3D range, `src-tauri/src/practice.rs` builds a neutral preview profile from the selected gyro settings, physical calibration, right-thumb tuning and response. Mouse output uses Studio's existing `Engine::advance_stick_mouse`, backed by FlexInput `crates/engine/src/eval/compute.rs::VectorResponseCurve` and `crates/engine/src/eval.rs::rws_rotation_mouse` at `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`. Virtual stick output uses the same `jsm/pad.rs::Pad::tick_with_response` mixer as gameplay. The adapter explicitly limits passthrough to the physical right stick, or clears it for gyro-only input. Right-stick-only previews disable gyro and work without motion sensors. No desktop mouse or virtual device is opened by a preview. Full preview uses the requested profile and existing LayerActivation. All three receive FIFO timestamped sensor samples, controls, paired stick staging, input watermarks and output ticks. The preview inherits calibration, source identity and bias. It retains the view angles at up to 32 RT edges. Input resync, disconnect, teardown or a matching close discards the session. Optional four-second pointer comparison replays identical sensor events through two fresh Engines in memory. Only rendered points are decimated after processing. Incomplete or oversized recordings are rejected.

Studio owns the preset group allowlist, override baselines, local game cards, versions, reports, scoring and 3D viewport. The upstream library has no equivalent Studio document or training UI. Quick windows reuse policy keyboard edge polling, existing layer resolution, action-map rendering and the guarded profile save path. Device checks and the status timeline summarize existing UI snapshots and signal previews. They cannot reconstruct sub-frame edges. No separate device reader, SDL runtime, mapping output or vendor edits are required.

The product is a Studio-style configuration and interaction layer over FlexInput. Users work with games, actions, gyro settings and profiles; internal processing graphs remain an implementation detail. Reuse existing FlexInput behavior before writing an alternative. The source stays pinned to `c69f53ad3bca4ed34ef5f2d63509addaa7c767be` (0.16.9) so upgrades are reviewable.

For the complete upstream crate inventory, the current 0.8.0 integration and remaining optional scope, see [FlexInput 模块与接入范围](flexinput-module-plan.md).

## Continuous low-speed virtual right-stick output and DS4 neutral center

At FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, `crates/engine/src/eval/modules/jsm/pad.rs::virtual_stick` falls back to a built-in deadzone/power formula whenever `response` is `None`. That fallback zeroes any output whose post-unpower normalized strength is at most `0.01` (1% of full scale) and parks zero-rate input at `(undeadzone_inner, 0)`. During slow gyro-to-right-stick aiming, crossing that 1% boundary alternates between centered and moving (or snaps across `undeadzone_inner`), causing visible low-speed camera stutter.

Studio keeps the pinned upstream `Pad::tick_with_response` mixer unchanged and supplies a `StickCarrier::Native` `StickResponse` adapter in `crates/engine/src/engine/jsm.rs` whenever no custom `RightStickCurve` is active and `1 - right_undeadzone_outer - right_undeadzone_inner > 0`. This preserves the exact same `undeadzone_inner`, `undeadzone_outer`, and `unpower` inverse continuously down to `0`, centers cleanly at `0` speed, and keeps both live output and `probe_right_travel` consistent with `RightStickCurve` with no vendor edits.

At the same commit, `crates/hidmaestro/src/descriptor.rs::write_field` truncated `(normalized * span + logical_min) as i32`, encoding normalized `0.5` on 8-bit unsigned DS4/DualSense sticks (`0..=255`) as `127` (`0x7F`) instead of Sony's standard `128` (`0x80`) center (already used by `crates/devices/src/gyro.rs` and matched by `.round()` in `gip_from_state`). During pure horizontal Flick sweeps on a virtual DS4, breaking the game's radial deadzone with `right_x` exposed the constant `-1` upward `right_y` bias (`127 < 128`), causing gradual upward camera drift. `descriptor.rs::write_field` now rounds half-up (`(normalized * span + logical_min + 0.5).floor() as i32`), placing unsigned 8-bit neutral at `128` (`0x80`) and keeping signed neutral at `0` while preserving every `0..=255` trigger step. Original SHA-256: `a883f4a116a19f9e85ac016d160104991bb82cfde16aba8449da1a618f966c85`; vendored SHA-256: `56bde9cee6599e08ba9aba5b8b17659c0c1e10affa6cad1c2557670718204ae9`. Studio's `Suppress::Deadzone` source block in `crates/engine/src/engine.rs` also now mirrors upstream `jsm/aim.rs`'s `0.9` tracking hysteresis while a flick is engaged.

## Stick input selection

FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be` exposes stick vectors separately from `btn_ls` and `btn_rs` in `crates/devices/src/sdl_backend.rs`. The mapping inspector groups existing direction, click and ring bindings by physical stick for display, then edits the exact input selected. The engine still evaluates direction thresholds and the whole-stick output independently. This UI change requires no new sampling, processing or profile fields.

## Flick settings and live preview

At FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, `crates/engine/src/eval/modules/jsm/aim.rs` snaps the initial flick to the nearest four/eight-way direction at any angle. It has no capture-width setting or headless initial-angle query. The vendored adapter shares the original snap, forward dead angle and stick duration between the live path and preview. It optionally limits snapping to a half-width in degrees. The default covers the full sector and rotation after the initial flick stays unchanged. The preview also calls `eval/curves.rs::flick_time_scale` and a read-only wrapper around the existing radial correction and deadzone in `eval/device_cal.rs`. Studio supplies the selected thumb, draft calibration and screen coordinates. Pointer trials never enter the input or output queue. The displayed time describes the configured turn before game response or output saturation.

## HIDMaestro startup and failure reporting

FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be` provides `crates/hidmaestro/src/claims.rs` (index claims), `shm.rs` (`InputSection`, `DeliveryAck`, `OutputSection`, `driver_half` and release capabilities), and `orchestrator.rs` (`node_diag` and `remove_device_node`). The SDK opens and zeroes existing named sections on creation. Index ownership alone cannot show whether a previous driver still has those objects open. Studio probes the three transports under the claim and rotates the starting index on pad replacement. The helper reports the specific endpoint and handshake stage. It may recreate a silent, started ROOT pad once after confirmed removal, before exposing the output to the engine. Protocol checks, release protection, neutral reports and XInput interface verification remain mandatory. These are Studio lifecycle changes with no vendor edits.

## Protocol 42 and independent game-response routing

FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, `crates/engine/src/eval/modules/jsm/pad.rs::Pad::tick_with_response`, owns the stick mixer, full-scale conversion and saturation. Its response hook covers one virtual stick, with no separate gyro and thumb switches. Studio adapts `StickResponse` for the two inputs. With gyro compensation enabled, the native mixer adds gyro and Flick rates to the thumb rate and applies the inverse once. With only thumb compensation enabled, the adapter inverts the scaled thumb travel before the sum and leaves the final conversion linear. Disabling both bypasses the game curve and native deadzone/exponent correction. The calibration probe retains the saved response in all four combinations. No vendor files changed.

The optional `gyro.right_stick_curve.linearize_gyro` defaults to true for existing profiles. `linearize_stick` retains its previous default of false. The existing `enabled` field still selects the custom model instead of the exponent. Both switches work independently of that choice.

## Protocol 41 and in-game curve calibration

FlexInput commit `c69f53ad3bca4ed34ef5f2d63509addaa7c767be` provides `crates/engine/src/eval/modules/jsm/pad.rs::Pad::tick_with_response`. Studio asks the running profile's mixer for initial right-stick positions at 10%, 25%, 50%, 75% and 90% of full-stick speed. A fresh analog state isolates this query from physical stick input. The existing mixer applies the game's deadzones and exponent or its configured segmented or Bézier response. The 100% check uses full travel. Studio uses `crates/devices/src/identification.rs::ControllerKind::detect` on the physical device to label the native overlay buttons.

Linearity verification reuses FlexInput commit `c69f53ad3bca4ed34ef5f2d63509addaa7c767be` and `crates/engine/src/eval/modules/jsm/pad.rs::Pad::tick_with_response` through `Engine::compensated_right_travel` for each leg. Raw comparison sends the requested fractions directly. The mixer has no paired trial controller. Studio schedules equal speed-time products, neutral gaps, reverse starts and bounded repeats with the existing output deadline and left-stick passthrough. Players judge displacement. No game camera data, profile writes or vendor changes are involved.

The pinned `crates/engine/src/eval/modules/jsm/cal.rs::drive` supports angle calibration. These modules have no game camera telemetry or workflow for refining individual response points from a player's visual feedback. Studio uses horizontal push and release edges from `crates/devices/src/sdl_raw.rs` to start and cancel fixed trials. The host validates the edge token, holds a signed horizontal axis through the selected output dispatcher and bounds the existing `crates/virtual/src/io_schedule.rs` wait by a monotonic stop deadline. One turn lasts 360 divided by the requested angular speed. Closing while tilted waits for neutral before resynchronizing mapping.

Studio uses the player's short / on-target / overshoot feedback to narrow one travel interval at a time. The draft enforces increasing travel, preserves accepted neighbors and saves a piecewise response through the existing profile writer only after explicit review. The full-stick calibration, original physical-stick correction switch and upstream sources and hashes are unchanged.

At FlexInput revision `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, the probe uses `crates/devices/src/sdl_raw.rs` physical left axes and Studio's existing pad quantization, reversing SDL Y for the virtual pad. The normal profile can remap either stick, so Studio forwards the left axes directly in the isolated calibration frame to let games switch to controller input. Only a trial or alignment drives right X. Closing or resynchronizing sends a neutral pad. The existing `crates/engine/src/headless_schedule.rs::EngineWait` handoff and `crates/virtual/src/io_schedule.rs` cadence keep the 100 ms publication watchdog active between trials.

## Protocol 39 and driver management

This section supersedes older backend selection notes in this history. The pinned FlexInput revision remains `c69f53ad3bca4ed34ef5f2d63509addaa7c767be` (0.16.9).

Studio groups HIDMaestro and usbip-win2 under Virtual output driver in onboarding and Components. At this revision it reuses `crates/hidmaestro/src/deploy.rs::ensure_driver_installed`, `crates/usbip/src/vhci.rs::is_available` and `crates/hidmaestro/src/install.rs::inf_driver_version` for installation, reuse of active controllers and both bundled INF version labels. Studio batches missing packages in one elevated request. Repair and removal address each driver separately. Only DualSense requires the USB/IP host at mapping startup.

* `crates/virtual/Cargo.toml` and `src/headless.rs` drop the ViGEm client and the derived native gamepad export. The original upstream `windows.rs` stays unmodified for provenance. The retired Studio-only extraction `native_gamepads.rs` had no upstream file hash. Its last derived SHA-256 was `a772341d1393c2e58f6d141486313a15d9d1379d8f4b44968b7abc7c9711d0e3`. Studio removed its SendInput sink and associated release process. The HID helper owns the output mutex, heartbeat and neutral reports. Foreign virtual-device IDs remain excluded from physical input and automatic hiding.
* `crates/virtual/src/hidmaestro_device.rs` retains the original shared-memory write path. `pins.rs` factors out Sony staging from `composite_device.rs`. Both use the existing `crates/hidmaestro/src/encode.rs` PinState and extended report encoder. The DS4 profile's feature 0x02 and DualSense feature 0x05 both advertise 16 counts per degree per second and 8192 per g. DS4 needs an additional wrapping 16-bit stamp at bytes 10–11 before the report ID is stripped. The DS4 clock advances by 3 ticks per 16 µs and the DualSense clock by 3 ticks per µs. Normal pad writes retain the last stamp. A neutral report stops rotation and retains normalized gravity. Raw SDL events and FIFO processing remain unchanged. The HID transport is a latest-state slot, so publishing a report does not guarantee a game read every sample.
* `crates/hidmaestro/src/deploy.rs` exposes the existing protected StagingDir and system32 path resolver. The engine reuses the pinned deployment, ownership checks and pipe transport for explicit maintenance. Only separate, confirmed operations may repair or remove a driver. Shared Windows MSI products are resolved by upgrade family and product identity.
* At the same FlexInput revision, `crates/hidmaestro/src/install.rs` identifies HIDMaestro packages only. Studio's `maintenance/vigem.rs` handles legacy ViGEmBus installations without an MSI. It verifies the original INF, SetupAPI publication and hardware ID before removing an idle bus and its packages. Both driver paths use `maintenance/pnp.rs` and FlexInput's `crates/hidmaestro/src/deploy.rs::system32` to resolve validated OEM names under the Windows INF directory. SetupAPI can return a bare filename. For a full usbip-win2 install Studio checks active imports with `crates/usbip/src/vhci.rs` and opens the interactive uninstaller registered by [usbip-win2 0.9.8.1](https://github.com/vadimgrn/usbip-win2/blob/v.0.9.8.1/userspace/innosetup/setup.iss).
* `crates/usbip/src/vhci.rs` handles controller discovery and active imports. It has no installer. The Windows adapter in `crates/engine/src/hidmaestro/maintenance/` follows [HIDMaestro's installer](https://github.com/hifihedgehog/HIDMaestro/tree/9866baf60312fcf847ab01d528b09e11ff652281/sdk/HIDMaestro.Core/Internal/Usbip) at `9866baf60312fcf847ab01d528b09e11ff652281`, especially UsbipDriverInstaller.HostController.cs and UsbipDriverInstaller.HubFilter.cs. The signed 0.9.8.1 files match its UsbipPackage.json. Studio pairs an HKLM receipt with a unique secondary hardware ID on its own root controller. It reuses externally owned hosts, confines the audio filter to its virtual root hub, and refuses to force removal of shared packages. This adaptation does not replace the pinned HID or USB/IP data paths. The MIT notice is in licenses/HIDMaestro-MIT.txt.

## Multi-button gyro activation

At FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, `crates/engine/src/eval/modules/jsm/aim.rs::GyroButton` accepts a single condition. The internal `crates/engine/src/eval/modules/remapper.rs::chord_raw_held` evaluates simultaneous remapper inputs with card-specific thresholds. Studio combines up to four inputs at the existing gyro threshold. In `gyro.activation` and `gyro.pause_input`, `+` requires all inputs and `|` accepts any. The activation group shares one toggle edge. Always-on and toggle modes evaluate pause, while hold mode follows only the activation group.

During DualSense touch passthrough, Studio reads the physical `touch1_active`, `touch2_active` and `btn_touchpad` signals for both gyro conditions before the action mapping mask. The virtual device still receives both contacts and clicks. The ordinary action and swipe paths stay masked. This uses the existing FlexInput touch fields from `crates/engine/src/eval/device_cal.rs` and preserves the SDL event order.

## Game, profile and layer selection

The game library groups Studio profile IDs in local settings. On manual activation or a game-specific shortcut, the host loads the chosen profile through its existing apply path. Its layers keep using the current Studio layer adapter and the press processing in FlexInput `engine/src/eval/activation.rs` at `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`. Game membership, shortcuts and cursor target selection are Studio workspace preferences. Selecting a game in the library only changes which profiles appear.

An offline game share code (`MSG1.`) groups the same Studio profile TOMLs as individual `MS1.` codes. Studio encodes the default and game-specific switching targets by member position and assigns new local profile IDs on import. Mapping and motion continue through the adapters described above.

## Virtual DualSense sensor passthrough

Studio uses FlexInput commit `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`. The virtual/USB-IP `CompositeDevice`, bundled `dualsense-composite.json`, HIDMaestro `PinState` and `encode_report_into`, and USB/IP feature report 0x05 provide the device, six-axis layout, Sony axis conversion and calibration response. The virtual device exposes a wired DualSense through the existing usbip-win2 connection.

The profile parser in `crates/hidmaestro/src/profile.rs` exposes the declared rolling sequence byte and 32-bit sample-clock offset. The local adapter in `crates/virtual/src/composite_device.rs` translates calibrated physical units to the encoder's normalized pins using the calibration advertised by this persona (16 counts per degree/second, 8192 counts per g). It writes the USB sensor clock in 1/3 µs ticks to the standard 64-byte input report. Button changes retain the last sensor timestamp. Pausing, stale samples and handoff clear angular velocity and retain a unit gravity direction. The desktop output tick can flush controls independently of incoming samples. [SDL DualSense input reader](https://github.com/libsdl-org/SDL/blob/e21b424c76b3c27cf07b420cfd565292c876d554/src/joystick/hidapi/SDL_hidapi_ps5.c)

`crates/usbip/src/lib.rs` exposes the ordered path in `crates/usbip/src/device.rs`. Motion samples and intervening control edges use the existing 16-report physical passthrough capacity until the USB host reads them. If the host falls behind, the oldest pending reports are displaced and counted in `output_gamepad.sensor_queue_drops`. A clearing report discards pending motion immediately. Ordinary virtual pad traffic uses the original latest-state queue.

Studio shares the physical SDL FIFO, calibration, activation and optional three-axis filter with DS4. The existing `gyro.ds4_imu_filter` key stores the common settings for compatibility with shared profiles. `gyro.output = "dualsense_imu"` selects the DualSense target and `"ds4_imu"` selects DS4 with ViGEm. IPC protocol 26 carries the new output choice.

## JoyShockMapper angular aiming and Flick

All Studio profiles and layers use JSM for angular aiming and Flick. The legacy `gyro.aim_engine` field accepts both `studio` and `jsm` on input and is omitted from saved profiles. Obsolete layer overrides are discarded when read. Both mouse and virtual right-stick output use the same selected destination. Studio owns button activators, layers, physical input calibration, device lifetime and report delivery. Pose steering, stick-direction rotation, game-angle measurement and DS4 sensor forwarding keep their dedicated paths. The output monitor shows whether the signal is live, simulated or paused. IPC version 25 covers the new profile fields.

The standalone SDL reference is `hotuns/JoyShockMapper` commit `50cd0827d382bbdb6c0051576ee321ff0c0faa6d`, particularly `SDLWrapper.cpp::GetIMUState`, `main.cpp::joyShockPollCallback`, and `JoyShock.cpp::handleFlickStick`. Its CMake pins JibbSmart/GamepadMotionHelpers at `39b578aacf34c3a1c584d8f7f194adc776f88055`. Studio compiles that unchanged MIT header through a small, device-independent C++ interface. Each controller session owns one estimator. The adapter converts the calibrated FlexInput gyro and acceleration buses back to SDL X/Y/Z in degrees per second and g, including SDL Z's sign. It passes each valid sensor interval to `ProcessMotion`, then supplies `GetCalibratedGyro` and normalized `GetGravity` to the aiming evaluator. Automatic bias calibration follows standalone JSM's default of off and its stillness/fusion settings when enabled. The header and license hashes are in `vendor/gamepadmotionhelpers/manifest.json`. This dependency has no SDL or device backend.

At FlexInput commit `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, `crates/engine/src/eval/modules/jsm/motion.rs::gravity_space` implements the standalone player turn, player lean, world turn and world lean projections, including the side-on attenuation. All four use the original GamepadMotion gravity in Studio. Local axis masks and the fork's YAW_PLUS_ROLL use the native aiming evaluator. The per-device telemetry view and tilt actions continue to use the existing device orientation estimator. Local grip-offset compensation is an optional Studio/FlexInput extension.

The typed adapter in `crates/engine/src/engine/jsm.rs` uses the pinned `jsm/aim.rs`, `analog.rs`, `cc.rs` and `pad.rs`. It feeds each timestamped gyro sample once and advances the thumb from complete vectors at report deadlines. A completed outward push observed between reports is retained for the next deadline. The calibrated physical source already applies the inner deadzone, so the native outer boundary is expressed in the remaining travel. Mouse Flick uses native quadratic payout. A virtual right-stick Flick uses the calibrated full-stick speed, then the native mixer combines gyro, Flick and the mapped physical stick before game deadzone/curve compensation. FLICK_ONLY and ROTATE_ONLY override the appropriate half of the gesture.

The local changes in `jsm/aim.rs` expose the existing unfiltered axis projection for RWS game-angle measurement, sample path, button gate, Flick engagement and reset operations to the adapter. The outer-ring smoother now selects its sample count from a 64 ms window at the turn cadence, as in standalone JSM. Gyro pause mutes the retained rate immediately while sensor fusion and rolling history continue. Gaps and reconnects reset the session. Studio keeps its timestamped SDL FIFO and configured report clock. Standalone JSM polls on TICK_TIME, so the two processes can see different physical samples and report deadlines.

New aiming profiles inherit JSM's 125 ms smoothing window and zero activation threshold. Existing explicit response controls and game calibration remain authoritative. The UI also supports decay smoothing and an independent One Euro stage, cutoff recovery, snap, brake and six acceleration curves from the pinned evaluator. The legacy custom point curve uses linear gain in angular aiming. Legacy edge-turn values are retained in profiles for compatibility. DS4 sensor forwarding can apply its configured raw-stage scripts. RWS remains in use for game-angle calibration and the ordinary stick mouse.

FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, `crates/engine/src/eval/modules/jsm/aim.rs`, owns the projection, built-in filtering, sensitivity ramp and retained camera rate. Its headless adapter exposes the existing projected-rate input and a transform on the resulting gyro velocity before mouse integration or virtual-stick mixing. This lets Studio run the existing Rhai chain on calibrated three-axis rates, on projected screen rates and after the built-in response. For the last stage the native ramp runs at unit base sensitivity and Studio restores the two base sensitivities after the script, preserving the script API's degrees per second. Each active chain shares one budget per timed gyro sample. Physical gravity estimation and RWS measurements use the sensor data, and Flick runs on its own clock.

### Compatibility with Studio 0.18.10

The comparison uses the old Studio runtime at `1451980`, the released 0.19.0 adapter at `2f214ec` and the local script integration described above. The table refers to angular aiming and the companion stick. Pose steering, stick-direction rotation and DS4 sensor forwarding have separate processing paths.

| Setting or gesture | Effect after migration |
|---|---|
| Custom Rhai filters | The 0.19.0 release bypasses all three stages in angular aiming. The local integration restores all three on mouse and virtual right stick, including the accelerometer requirement of enabled scripts. |
| Edge turning and custom acceleration points | Ramp and momentum from the old 3DOF edge-turn output are absent from angular aiming. A saved point curve uses the linear sensitivity ramp. The profile retains the parameters for both features. |
| Idle suppression and smoothing | Legacy subtraction of a static threshold, suppression based on the measured gyro noise floor, and millisecond cutoff recovery have no angular-aim equivalent. Native cutoff and recovery are expressed in degrees per second. A legacy EMA window selects native threshold smoothing. Decay and One Euro are available. |
| Grip and reference direction | The local projection accepts pitch grip offset. Legacy yaw and roll grip offsets do not affect the new aiming projection. The horizontal roll percentage applies in the explicit yaw-plus-roll space. Player/world aiming uses GamepadMotion gravity. Legacy neutral-forward, posture reset and drift controls belong to the separate orientation path. |
| Flick and continuous stick aim | The thumb uses one mode at a time. An old profile enabling both selects Flick. Slow-push locking and the gesture decision timer belonged to the combined mode. Continuous virtual-stick aim uses one scale for both axes. The separate vertical stick-aim ratio applies to mouse output. |
| Flick tracking and payout | Native Flick uses its 0.9 tracking threshold in processed-stick coordinates and releases below it. Legacy tracking-ratio and disengage-delay settings no longer drive it. Outer-ring rotation uses a 64 ms smoothing window and an adjustable smoothing threshold. The old stabilization duration and adjustable payout easing are inactive. Mouse Flick uses quadratic easing with the configured time and exponent. |
| Virtual right-stick limits | Standalone `JoyShock.cpp::handleFlickStick` schedules the initial turn for the angle divided by the calibrated full-stick speed. `processGyroStick` sums the rates and clamps their combined magnitude each report. Native `jsm/aim.rs::flick` and `jsm/pad.rs::virtual_stick` follow those rules. Excess rate expires with its report. Studio 0.18.10 carried the unserved Flick angle into later reports. Upstream `virtual_stick` also centered fallback output at or below 1% normalized strength; Studio's `StickCarrier::Native` adapter now keeps low-speed output continuous down to zero. |

The 0.19.0 release observed only the final thumb vector of each drained batch. The local adapter now reads calibrated vectors in FIFO order from FlexInput's timestamped `crates/devices/src/raw.rs::RawEvent::Axis`. It groups the selected stick's X and Y updates by SDL timestamp, also closing the vector when the same axis updates twice or the FIFO drains. This preserves a trip to the outer ring and back within one poll, including diagonal pushes. The captured gesture enters the native Flick evaluator on the output clock. Snapshot, pause and profile-change guards still apply.

The first active mouse sample uses only the elapsed portion after the activation button's host timestamp. The native fusion and filters receive the full sensor interval. For right-stick output, the adapter continues feeding the mapped physical stick into native `jsm/analog.rs` while gyro output is idle. This gives `jsm/pad.rs::virtual_stick` its expected previous direction when the player starts aiming with an already-held stick.

| Responsibility | Implementation | Necessary Studio adaptation |
|---|---|---|
| Mapping evaluation, standard gamepad mapping, RWS | FlexInput core and engine graph/evaluator modules | Translate game/action settings into the graph; feed timestamped samples and expose telemetry |
| In-game angle calibration | `processing.rws` measurement mode and upstream `CalFlick` | Feed the selected processed stick from the input bus, isolate its regular mappings, and save the measured scale through a game overlay |
| Node definitions | Selected original `flexinput-modules` descriptors for processing, logic, math and generators | Build Studio graphs using upstream output metadata; preserve additional dynamic outlets and Studio source/sink nodes |
| Coordinate spaces, orientation, IMU estimation | FlexInput 3DOF/IMU implementations | Activation, device calibration, profile lifecycle and Studio settings |
| Curves, One Euro, decay, brake, angle snapping | Original `eval/modules/jsm/cc.rs` through the headless API | `motion_curves.rs` is a compatibility re-export for Studio profiles |
| Input and output timing | FlexInput `start_io_thread` deadline rules, `HrWaiter` and Windows `display_clock.rs` | Headless I/O loop supplies SDL FIFO work and scheduled device submission |
| Continuous HID mouse | FlexInput `keymouse_hm.rs::flush` behavior: accumulated displacement, default 500 Hz cadence, raw publication, signed count carry and one neutral transition | Consume Studio's already integrated displacement exactly once; preserve discrete chord/scroll ordering; cancel queued output on stop/switch |
| HID transport, keyboard/mouse descriptors, gamepad encoding, GIP, feature answers, driver deployment | Pinned FlexInput HIDMaestro client and payloads | Studio-owned fixed-profile helper, device ownership, consent entry, error reporting and crash protection |
| SendInput / ViGEm compatibility mode | Existing Studio Windows adapter remains during migration | This is a retained compatibility implementation, not claimed as fully migrated to FlexInput's enigo wrapper; its guardian and bindings must remain compatible before replacement |
| Device input | From 0.7.0, the original FlexInput `SdlBackend`, with an event-oriented headless seam before poll aggregation | Preserve original event host/sensor timestamps and FIFO edges; select the exact device; expose existing Studio DTOs and physical/virtual classification. Native HID parsers are compiled but their providers are not the live input path |
| Output device contract | Original FlexInput `VirtualDevice`, `SinkPin` and pin layouts | Fallible Studio bridge preserves chord/scroll ordering, asynchronous failures, displacement units and cancellation; transport remains the existing native HIDMaestro subset / explicit legacy adapter |
| UI, configuration, profile switching, JSM conversion, process supervision | Studio | These translate the Studio product model and are not a competing mapping/gyro engine |

## Desktop keyboard and mouse output overlay

At FlexInput commit `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, `crates/virtual/src/keymouse_hm.rs::VirtualKeyMouseHm::flush` and `crates/hidmaestro/src/profile.rs::presets` provide the HID output and report definitions. Studio's existing HID writer observes each successful report. It reads the transmitted keyboard slots and modifier byte, five mouse buttons and signed wheel deltas. Rollover keys appear only when they occupy a report slot. The SendInput adapter records button and wheel changes after successful submission. Both paths use the existing writer-side relative mouse trace.

The Studio status snapshot carries held controls and a bounded history of discrete edges, so taps between UI updates remain visible. The click-through desktop window can show the controller, the delivered keyboard/mouse output, or both. The keyboard/mouse view consumes only live mapping output. Its readout expires on pause, capture or disconnect and its 300 ms trail uses the same projection as the in-app output monitor. The display shares the existing status cadence and opens no input or output device.

## 0.6.1 mouse correction

0.6.0 reused the native driver/client but added an inline ACK wait to every mouse report in the SDL processing thread. A slow confirmation could block sample processing, create a backlog, and trigger the existing 50 ms stale-input reset. This was a Studio adaptation error, not evidence that FlexInput itself had the same problem.

The 0.6.1 correction separated synchronous HID confirmation from input processing. It accumulated mouse displacement between 500 Hz output ticks and carried fractional counts forward. Like upstream, the mouse emitted one zero-motion transition and stayed idle afterward.

Studio kept confirmation on a worker for discrete key, button, scroll and release boundaries. A bounded ordered queue, generation cancellation and a release/join boundary prevent a stopped profile from replaying old movement into the next one. The main runtime owns the safety lease.

`vendor/flexinput/crates/virtual/src/keymouse_hm.rs` and `crates/ui/src/app/threads.rs` retain the original reference source and hashes for comparing the adapted scheduling code; these references do not pull the FlexInput UI into the application. The original `hr_timer.rs` and pure curve file are compiled directly. 0.6.1 checked 111 vendor files; 0.7.0 checks 141.

## Input and output schedule

`crates/virtual/src/io_schedule.rs` extracts the timing portion of `crates/ui/src/app/threads.rs::start_io_thread` at `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`. Separate absolute deadlines drive input polling and output. The rules carry over the quarter-period slack, stall recovery, measured preparation lead, high-resolution waits and Windows I/O priority. The original `crates/virtual/src/display_clock.rs` supplies vblank tracking, VRR and `PreciseWait`. Studio converts the persisted polling and output rates to periods for the headless `IoSchedule::begin`, and `crates/host/src/runtime.rs::output_pass` submits the output when due. Both rates default to 500 Hz and accept 60–8000 Hz, with the upstream setting of zero selecting the polling rate for fixed output. Display sync schedules four slots per frame and falls back to four times the nominal refresh rate, with 60 Hz as the nominal rate until a display is known.

At the same pin, Studio uses `crates/virtual/src/io_schedule.rs::IoSchedule::{begin,finish}` for 125 µs slots at 8000 Hz. `crates/host/src/io_clock.rs` and the independent observation path in `crates/host/src/runtime/capture.rs` reuse `crates/virtual/src/display_clock.rs::PreciseWait` on Windows at this rate. The host bounds the poll queue at 1024 to cover 800 polls in the 100 ms stale-input window. `crates/engine/src/headless_schedule.rs::SampleRateMode::effective` still caps mapping at 8000 Hz even in twice-output mode. These are scheduling targets. The USB device, OS, virtual backend and game determine actual delivery. No vendor changes.

The Studio adapter polls SDL once per input deadline and evaluates each event from the timestamped FIFO on the I/O thread. This retains gyro sample clocks and button edges. At output deadlines it advances held-stick aim, Flick Stick and timed turns, then submits accumulated mouse displacement and the latest virtual gamepad axes. Digital gamepad edges still submit immediately. The HID keyboard and mouse adapter uses the raw mouse write and single neutral transition from `keymouse_hm.rs::flush`. The worker still confirms discrete edges and releases. If an edge is pending, movement joins the ordered queue behind it. That queue also handles descriptor-sized overflow and generation cancellation. The pinned manifest covers 152 files.

## In-game angle calibration

The overlay also offers a default **trial 360° turn** with an editable, unsaved scale. The pinned FlexInput commit `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, `crates/engine/src/eval/modules/rws.rs::{compute_rws,tick_bound_turns,stick_turn_fit}` and `eval/modules/jsm/cal.rs`, supplies the reference angle/count and stick-capacity semantics but has no headless command for an isolated overlay trial with a temporary scale. Studio adapts its existing `Engine::advance_turns`/`PendingTurn` path (also used by timed turns and the Flick stick angle budget), rather than introducing another Flick recognizer. A mouse trial spreads 360 degrees of counts over one second; a right-stick trial releases 360 degrees through the normal full-stick capacity budget, including the fractional last interval. These are scale checks, not a reproduction of every Flick easing/duration setting and not automatic observation of the game camera.

The trial is revision-bound and participates in the existing measurement lifecycle, output dispatcher, F12/fault release and input-backlog interruption handling. Physical mappings, gyro and touch output are isolated during the trial; a timing interruption retains isolation until cancellation. Completion releases on the following output tick, after the final axis interval. The native overlay allows editing its scale without writing the profile, restores the previous game focus before emitting when editing activated the window, and saves through the existing profile path. The original manual yaw/pitch measurement remains under more calibration methods, uses the same temporary scale and fills the draft on completion. Temporary RWS scale overrides are restored on measurement end/reset. Protocol 13 adds the trial command and the optional manual measurement scale. No vendor source or hashes change.

For virtual-stick calibration the UI asks users to select a linear in-game stick response and disable edge/turn acceleration. A scalar still cannot compensate for startup acceleration, different vertical limits or nonlinear partial-stick response. Automatic trials use the configured output mode; they do not require a gyro sensor, while manual measurement retains its gyro/pointer-mode requirements.

The Studio gyro graph uses `cal_measure` and `cal_output` in the original `crates/engine/src/eval/modules/rws.rs::compute_rws` at `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`. Its second input receives the configured Flick stick's processed vector on each timed gyro sample during yaw measurement. The existing `rws_calibration.rs` headless extraction of `Flick` from upstream `eval/modules/jsm/cal.rs` supplies the rim tracking, smoothing and angle accumulation. The same evaluator combines the stick and gyro, drives the selected output, and reports signed degrees and peak stick deflection.

Studio's controls use a separate graph. The adapter neutralizes the selected stick on that graph's input bus during calibration and continues feeding its original processed value to RWS. The desktop overlay keeps game focus, pins the measurement to the running base profile and revision, and uses the engine's final result to update only the calibrated output scale through the existing profile save path.

The calibration overlay consumes the selected controller's button edges from FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, via the existing `crates/devices/src/sdl_raw.rs` event and snapshot interfaces. The Studio host reserves the four face buttons and D-pad left/right for the open calibration session. IPC 31 carries the session ID with each press to the native window. The overlay resolves the button according to the current trial or manual measurement. Gyro sampling and RWS continue on their original input clocks.

Studio preserves the RWS measurement accumulator on invalid accelerometer samples in modes that do not require acceleration. A mode that does require acceleration marks the measurement as interrupted. The host's calibration and pose reset transitions use the existing dispatcher release path before changing the engine. If release fails, the host enters its fault state instead of continuing to emit with the old output.

## 0.7.0 provider and contract integration

`flexinput-devices` compiles the original SDL provider, identification, layouts, native parser and supporting pure modules through a headless entry. Audio, MIDI, networking, dedicated-radio and USB/IP startup dependencies are excluded. The runtime uses the upstream all-SDL option, not the native HID polling providers. Their timestamped interfaces remain future work; merely compiling a parser does not claim that its reader is active.

The event seam captures SDL gamepad events before the upstream sensor pairing/filtering/average. It keeps identical samples, sensor and host clocks, button down/up and axis order. Its bounded queue faults on overflow. It lets SDL's internal watcher translate joystick events, then flushes the unused joystick queue without pumping window messages. Selection/switch resets the capture queue; enumeration only probes capabilities and releases unselected pads. Sensor enablement and the upstream frozen-stream watchdog belong to the selected provider; UI navigation disables sensors.

`crates/engine/src/sdl.rs` bridges device metadata, discovery settling and lifecycle to FlexInput's SDL provider at `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`. Coordinate permutations call the original upstream functions. The sole SDL runtime is the Windows x64 SDL 3.5.0 development build at `libsdl-org/SDL` commit `e21b424c76b3c27cf07b420cfd565292c876d554`. `vendor/sdl3/manifest.json` pins the official CI artifact and the DLL and MSVC import library extracted from it. sdl3-rs 0.20.0 and sdl3-sys 0.7.1 supply the bindings. MSVC delayed imports let the engine preload the DLL by its absolute path. The module stays pinned across stop and reconnect so cached import addresses remain valid. Builds inspect the PE imports and reject static or source SDL features.

This snapshot includes `src/joystick/hidapi/SDL_hidapi_gamesir.c` for Tarantula 8K (`3537:103C`). SDL's firmware guard skips versions that report the old protocol, and its non-Bluetooth path supplies the motion sensors. Studio consumes the standard SDL gamepad and per-sample sensor events through the existing FlexInput provider. [Pinned driver](https://github.com/libsdl-org/SDL/blob/e21b424c76b3c27cf07b420cfd565292c876d554/src/joystick/hidapi/SDL_hidapi_gamesir.c) · [Official Windows build](https://github.com/libsdl-org/SDL/actions/runs/44651637592).

`crates/engine/src/sdl.rs::load_dll` accepts a user-supplied ABI-compatible SDL3 DLL in the app's resource directory. The DLL is selected at engine startup and stays loaded for the process lifetime. `scripts/verify-resources.mjs` verifies the bundled SDL files during official builds.

On 2026-11-11 the maintainer reported that Apex 6 Pro firmware fixed the gyro-axis issue and requested removal of the custom `SDL_hidapi_flydigi.c::HIDAPI_DriverFlydigi_HandleStatePacketV2` device-150 transform. The official DLL replaces that build without another vendor-specific correction in the adapter; standard upstream coordinate conversions and timestamped FIFO processing stay unchanged. `crates/devices/build.rs`, a Studio-added build entry over FlexInput commit `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, now selects the official import library in `vendor/sdl3` and tracks it for relinking. The retired artifact hashes and original measurement limits remain in `vendor/sdl3/README.md` and Git history. Firmware versions were not supplied, and no hardware validation is claimed for this retirement.

The release engine is built in a separate explicit x64 target directory with `crt-static` applied to every target dependency, including hidapi's C build. Applying it only to the final executable mixes C runtimes and fails to link. The desktop build retains its own cache/CRT choice; only the verified resulting engine is copied into resources and the conventional release location.

`flexinput-modules` supplies the original selected node descriptors. `flexinput-virtual` supplies the original output-device contract and layouts through a headless entry. `FlexVirtualSink` translates existing Studio atomic outputs into those pins and reports failures back to the dispatcher. Studio uses the HIDMaestro transport and retains the SendInput/ViGEm compatibility path. The headless entry keeps ownership of devices and outputs in the Studio worker.

The new source set verifies 24 original files against the pinned Git tree blob IDs, preserves their original SHA-256 values, and records 6 added headless/build/event API files separately. Original root `lib.rs` entries retained for reference are not the build entry. Modifications to the SDL provider expose raw events and lifecycle options; other source changes isolate dependencies and disable upstream tests that enumerate physical devices. Automated tests never enable those hardware paths.

## 0.8.0 mapping visibility lifecycle

The native control surface is the original `crates/hidmaestro/src/hidhide.rs` at the same pinned commit. Its original Git blob and SHA-256 are retained; the port adds checked opening, checked list/flag reads and inverse-mode inspection. Failed reads never become empty policy. The headless HIDMaestro entry exports it. The devices headless entry exposes the existing `devnode` helpers and includes the XInput instance ID, enabling topology selection without another enumeration implementation. Current integrity coverage is 142 vendor files.

Studio owns a write-ahead session journal, physical target selection and an ordinary-user recovery companion. The pinned upstream helper has broader responsibilities and is not imported wholesale. Official HidHide documentation permits ordinary-user control and describes physical XInput/USB masking; historical upstream elevation/HID-only comments are explicitly annotated. Automatic hiding is separate from persisted manual rules and never targets virtual output roots. HIDMaestro's existing device creation returns exact roots to verify output visibility before dispatch. See [HidHide lifecycle](hidhide-lifecycle.md) for ownership, recovery and compatibility limits.

SDL commit `e21b424c76b3c27cf07b420cfd565292c876d554` exposes a GameInput application-local device ID through the joystick path and the Windows container through `SDL_PROP_JOYSTICK_CONTAINER_ID_STRING`. The event-device probe over FlexInput commit `c69f53ad3bca4ed34ef5f2d63509addaa7c767be` reads that optional property from the open gamepad using the shared SDL DLL. The local headless files `crates/devices/src/sdl_raw.rs` and `crates/devices/src/raw.rs` carry the discovery metadata. The change to `crates/devices/src/devnode.rs` exposes the existing `container_of_instance` lookup. Studio retains the SDL ID for selection and reconnects. The engine and the recovery helper use the container and device ancestry to identify the physical USB receiver. [Pinned SDL GameInput provider](https://github.com/libsdl-org/SDL/blob/e21b424c76b3c27cf07b420cfd565292c876d554/src/joystick/gdk/SDL_gameinputjoystick.cpp)

For XInput USB input, Studio applies the existing HidHide session to the USB receiver and its HID/XUSB instances. This covers composite receivers whose game, keyboard, mouse and vendor functions have separate device nodes. HidHide 1.5.230 compares exact instance IDs. The session verifies that the full set fits the private pipe's status message before applying the rules. [HidHide instance matching](https://github.com/nefarius/HidHide/blob/v1.5.230.0/HidHide/src/Logic.c#L618-L640)

## 0.8.0 practical feature review

The 0.8.2 visibility correction remains in Studio's topology adapter. A complete physical USB ancestry reaches `ROOT\ACPI_HAL\...`, so that computer node is neutral ancestry while still forbidden as a hide target. HID roles combine hardware IDs and compatible IDs through the existing `devnode::strings_property`; ordinary HID collections can have an empty compatible-ID list. The original `xinput_devnodes` reports the actual XUSB interface instance. On composite controllers the adapter masks that independent USB function and its gaming HID children, keeping keyboard/mouse/unknown sibling functions outside the affected branch. If XUSB is the common USB parent, the original shared-function rejection remains. No vendor algorithms or driver payloads change. Regression fixtures reproduce the APEX 6 layout without a device-model whitelist or live driver writes.

After the input/output integration, the pinned implementation was reviewed for practical functions that fit Studio's action-based UI. The following additions now execute the original implementation, rather than an independent timing or geometry algorithm:

| Feature | Pinned implementation | Headless adaptation and Studio ownership |
|---|---|---|
| Hold, short, long, double, press-edge, release-edge | `engine/src/eval/activation.rs::apply_press_mode` | The opaque `PressGate` accepts timestamped input; Studio supplies action configuration, same-chord hold-back, chord priority, snapshot suppression and lifecycle resets |
| Turbo | `activation.rs::apply_turbo` | The gate runs first, then turbo with a separate action period; existing wheel repeat remains a separate Studio option |
| Independent inner and outer rings, four directions each | FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, `crates/core/src/area.rs` (`AreaLayout::circle_ways(4)`, `locate`), `crates/engine/src/eval/device_cal.rs` (`preview_stick`) | Studio duplicates the native directional band around a blank middle band. Native cells 1, 3, 5, 7 select up, right, down, left. Each side stores optional inner and existing outer radii after source calibration/deadzone, before output tuning. Missing or coincident inner limits preserve the old shared edge and release buffer. The UI converts to calibrated full travel and calls the same native layout for draft previews, independently of the mapping thread. IPC 50 adds the normal region and a separate inner-sector capture without changing outer-only recording. No vendor edits. |
| Stick rebound suppression | `engine/src/eval/device_cal.rs::StickRebound::step` | Only type and method visibility changes; Studio exposes a bounded optional duration and advances expiry when no further axis event arrives |
| Physical controller hiding | `hidmaestro/src/hidhide.rs`; `devices/src/devnode.rs` | Original native control and topology queries; Studio owns checked policy, exact output-node protection, write-ahead journal and recovery lease |

The activator port includes one behavior correction: once the second double press has been recognized, its held state is no longer cancelled by the recognition window expiring. Recognition still expires before the second press. The original SHA-256 for `activation.rs` is `df3820738330d9e85339b0e5e4a032dd9b296fa5b73102dd6263df0e4118aa85`; for `device_cal.rs` it is `0a7f3810f3150c47012dc0ddaed26324b83af28015baf46272022727973e53fe`. The vendor manifest retains the original hashes and Git blobs, current hashes and patch notes.

Command timing uses FlexInput commit `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, `crates/engine/src/eval/activation.rs::PressGate::sample_at`, `OutputHoldBack` and `SwitchLatch`. The upstream `crates/engine/src/eval/compute.rs::compute_delay` buffers floating-point samples using wall time and one common delay. It cannot schedule separate digital down and up edges on the controller input clock. Studio's `crates/engine/src/engine/output_delay.rs` schedules only those recognized edges after chord arbitration and latching, before upstream turbo. The same path serves layer actions and digital gamepad bindings. Continuous axes bypass this adapter. The editor projects individual intervals without running input recognition or sending output. No vendor files or hashes changed.

Mixed game actions use one FlexInput `engine/src/eval/activation.rs::PressGate` (commit `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`) for the entire output chord. Studio routes the resulting activation to the existing keyboard, mouse, wheel and virtual gamepad sinks and retains held outputs across profile handoff. Continuous stick and trigger travel still use the analog graph.

The headless `PressGate::sample_at` in `crates/engine/src/eval/activation.rs` adapts the press modes from FlexInput commit `c69f53ad3bca4ed34ef5f2d63509addaa7c767be` to SDL event timestamps. It shares the upstream long output, pulse and turbo logic. As in `eval/modules/remapper_hold_back.rs::hold_back_tick`, a withheld tap replays on release and a new press ends a replay. The Remapper's per-pin bus masking does not match Studio's action-level chord ownership. Studio supplies the first long threshold for each equivalent input condition so that the ordinary action can only replay before that deadline. The native sampled Remapper still uses its original clock. The Studio host advances the event clock after draining the SDL FIFO, independently of the continuous-output schedule.

Digital gamepad mappings use the same action compilation and activation path as keyboard/mouse mappings. The saved gamepad entries gain optional activation fields with legacy defaults. Whole-stick and trigger-travel wires continue to use the native sink graph. Same-condition competition uses the latest short cutoff, earliest long threshold and latest double window across both output families. The native Remapper permits multiple timed cards over the same input to fire, so the timestamped adapter adds a shared decision rule for long versus double and delays ordinary/short/release commands until that decision finishes. Double recognition, output pulses, long output and turbo reuse the native activation functions. An explicit simultaneous-output option bypasses this competition for an individual binding.

Eight-way stick overlap exposes the existing `StickMode::NoMouse` direction predicate in `eval/modules/jsm/analog.rs`, from the same pinned commit, through `jsm/mod.rs` and `modules/mod.rs`. The native JSM caller and Studio call the shared predicate. Studio selects the layout per stick after physical calibration and deadzone processing, and applies each action's threshold to radial magnitude in this layout. Existing configurations default to component thresholds. JSM directional imports select overlap and a zero action threshold (the source deadzone remains active); the import report still calls out deadzone and other stick-mode differences.

Configurable overlap continues to use `crates/engine/src/eval/modules/jsm/analog.rs` at FlexInput commit `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`. The pinned predicate has a fixed component ratio of 0.5 and no configurable width. The vendor adaptation adds `digital_stick_directions_with_ratio` around that same comparison and keeps the original JSM entry at exactly 0.5. The zero-overlap endpoint assigns an exact diagonal tie to the horizontal direction so there is no empty directional boundary. Studio exposes an optional 0–90 degree width per stick, converts it to the existing component ratio, and leaves omitted/null values on the unchanged native entry (about 36.8699 degrees). The original upstream SHA-256 for `analog.rs` remains `5507641cfc818588a30cced635ce178ab98581bfaaaa59b33f4646f6c9ab4895`; only this helper and its two existing export seams change. Studio owns validation, save/layer inheritance, previews and cancellation of pending directional gestures when the width changes; layer activation still uses base-profile geometry. The UI default is derived from the native ratio metadata rather than a separately chosen default angle. IPC protocol 19 prevents an older strict profile parser from receiving the new overlap fields.

General hold layers are a Studio configuration adapter over the existing engine. Their sparse patches inherit unmodified fields, replace actions by canonical input and stack in explicit order. All nonempty combinations of the bounded eight layers are validated before accepting a configuration. Runtime reconfiguration preserves the sample clock, input bus, unchanged activator state, shared held outputs and current virtual device. Changing a timed competitor or direction layout cancels affected pending gestures; reordering identical rows preserves progress. No dedicated ADS branch was added. Hold modifiers use physical inputs and base geometry so a layer cannot invalidate its own trigger by changing a ring or filter. This follows the user-facing inheritance principle in [Steam Input action set layers](https://partner.steamgames.com/doc/features/steam_controller/action_set_layers?l=english), not its API or a claim of complete Steam Input behavior parity.

The base-profile signal path also supplies scalar stick axes for hold modifiers. After applying a layer, Studio samples the resolved controls before evaluating gyro toggle and fixed-angle turn edges. Mode changes clear the previous mode's virtual-stick contribution. The adapter keeps the `processing.gyro_3dof` graph from `eval/modules/gyro3dof.rs` at `c69f53ad3bca4ed34ef5f2d63509addaa7c767be` intact when the layer only changes Flick, motion bindings, fixed turns or the separately reconfigured custom filters.

Recording now uses an output-only pause lease. It retains the input, output device and visibility session, suppresses all automatic profile switching, and resumes only after neutral physical controls. The Windows profile-switch overlay and UI localization belong to the Studio shell; neither is a competing input or motion implementation.

Controller-button setting pickers reuse that same Studio capture lease and `App::beginCapture`/`finishCapture` lifecycle, fed by `crates/host/src/runtime.rs` input edges from the pinned `flexinput-devices` `crates/devices/src/sdl_raw.rs` seam at `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`. The shared picker only adapts the selected input to an existing configuration field and validates its allowed choices. Neutral gating, device/restart checks, cancellation, automatic-switch suppression and output release remain shared with the existing virtual-gamepad recorder; no additional device reader, SDL runtime or mapping algorithm is introduced.

If the host discards a stale input batch, it releases output and rebuilds the physical baseline only after draining the FIFO. It uses the pinned `crates/devices/src/sdl_raw.rs::event_snapshot` seam over FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`. Recording sees the restored neutral-control state without capturing synthetic edges. An interrupted angle measurement stays isolated until the user finishes or cancels it.

Guided binding setup extends that same lease across the whole queue. The main view and the always-on-top recording window share the Studio action list and focused WebView keyboard and mouse capture. The existing engine lease keeps the FlexInput SDL provider (`flexinput-devices`, pinned `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`) and virtual device attached while output is paused. Both entry points produce existing Studio `Action` output strings and retain the same validated profile format.

Reviewed further candidates remain explicit:

- **Basic rumble return:** useful next integration. It spans `VirtualDevice::poll_outputs`, feedback routing and `DeviceBackend::send`. The current sink handles inputs but does not route game feedback to the physical device; preserving selected-device identity, output ownership and disconnect release requires a separate bounded integration and real-device acceptance.
- **Additional touch zones / gestures:** upstream area and touch helpers are relevant, but touch coordinates and contacts must first be exposed by the live timestamped input path. Current SDL event seam carries gamepad buttons, axes and sensors; compiled parsing code is not equivalent to live contact support.
- **Native HID providers:** potentially useful for device-specific reports; still deferred until they expose the same raw clocks, FIFO transitions and overflow contract as the active SDL provider. Replacing a working event path with a sampled poll would violate the existing contract.
- **DualSense adaptive triggers, audio/haptics, dedicated radio, Joy-Con 2, USB/IP and networking:** retain as optional device/product scopes. They need additional device, feedback or transport contracts and are not prerequisites for the current mapping features.
- **Multiple-device motion fusion:** excluded as requested. Single-device gyro, accelerometer, orientation and gravity-relative processing remain enabled.

These candidates were inspected, not silently enabled. The user guide explains the shipped features and their limits in [action-layers-and-triggers.md](action-layers-and-triggers.md).

## 0.9.1 keyboard output coverage

Keyboard coverage is now driven by a shared Studio key catalogue used for the picker, physical-key recording, profile validation, modifier ordering and Windows virtual-key conversion. The headless `flexinput-virtual` entry exposes the original pure `key_name_to_hid_usage` lookup extracted verbatim from `crates/virtual/src/keymouse_hm.rs` at c69f53ad3bca4ed34ef5f2d63509addaa7c767be. Only the lookup's visibility changes; it does not compile the upstream GUI/device owner or alter transport. The source file and derived API retain their hashes and provenance in the vendor manifest.

Studio adapts its existing key identifiers (ESC, UP, etc.) to the original lookup. Standard number-pad keys, Num Lock, Scroll Lock, the application key and F21–F24 are absent from that upstream lookup; their catalogue entries explicitly use the USB keyboard-page usages verified against the already pinned SDL scancode definitions. Left/right modifier bits follow the original HIDMaestro modifier byte. F12 remains excluded because the input engine owns emergency stop. Media/consumer-page keys are not offered by the boot-keyboard sink. No driver or descriptor change is required.

The existing Caps Lock gap was in Studio's selected subset, rather than upstream support: the original lookup already maps it to usage 0x39. Esc was already supported by the sinks but was intercepted by recording cancellation. The editor exposes an explicit assignment while preserving Escape-to-cancel.

## 0.10.0 custom processing seam

The pinned `crates/engine/src/eval/registry.rs` has internal, static module hooks; it does not expose a user-script runtime or external registration interface. Studio therefore adds the optional `motion-filters` crate and three per-sample processing seams around the existing motion adapter. The original FlexInput coordinate projection, built-in filtering, curves, input provider and output transports remain the execution path around those seams. No second built-in filter implementation replaces them.

Rhai 1.27.0 implements the first `SampleProcessor` backend. It compiles source off the sample path, binds private state through the documented `this` contract, and accepts timed numeric values only. Ordered instances share a sample operation budget and report faults as sticky bypasses. The profile and UI adapt configuration, parameters, layers, diagnostics and synthetic preview. These are missing application contracts rather than a rewrite of an upstream algorithm. Timestamp FIFO, measurement bypass and session ownership stay in the existing engine. The headless preview CLI links only the pure filter crate.

The time-based EMA and median scripts are authoring examples of the extension interface, selected explicitly by users; existing default algorithms continue to use FlexInput. Rhai license texts are retained under `licenses/`, with its exact version in Cargo.lock.

## 0.10.0 complete physical-source integration

Studio publishes real left_stick/right_stick pins into the original eval_graph_tick physical-source pipeline. device_cal.rs performs center/radial/trigger calibration, per-side deadzones, rebound filtering and digital trigger hysteresis/debounce before controls, rings, Flick, ordinary mouse and virtual gamepads consume the shared result. Scalar stick axes are expanded from the original calibrated Vec2 so every reader sees the same radial correction. Base-profile input remains separate for stable hold-layer activation. Raw recording, navigation and the timestamped sensor FIFO retain their existing contracts.

The original RWS file is restored byte-for-byte: SHA-256 fd7e3f0d1a07eaff77c40e24bdde560fc7a43b69e6ccfb549a467e2ccf393c96. There is no stick_aim_deadzone algorithm patch. Flick thresholds use processed travel, as on an original physical-source graph. Legacy mouse exponents are converted once to 129-point native vec_response_curve configuration; original RWS integrates the result. The headless input entry contains no second calibration/deadzone implementation. Web builds check default metadata against pinned public constants.

See [native-input-output.md](native-input-output.md) for the current audit and remaining contracts, and [stick-aim-deadzones.md](stick-aim-deadzones.md) for settings and legacy-file behavior.

## 0.10.0 native output integration

The original `virtual/src/hidmaestro_device.rs` is compiled directly through the headless entry, with `sony_feedback.rs` and the original HIDMaestro helper client modules. The helper client is linked for the original type's API; Studio opens sections created by its existing constrained lifecycle owner and does not call the original global helper creation entry. The original `apply_pin` function is exposed from a derived source file with only its visibility changed. Native HID/GIP encoding and device flush/reset remain original code. Native device tests that open shared sections are opt-in, so automatic checks cannot attach to another application's output section.

The ViGEm Xbox/DS4 classes are derived from the gamepad section of `virtual/src/windows.rs`; keyboard/Enigo and optional composite USB startup stay outside this entry. The headless derivation adds fallible `flush_checked` methods and an Xbox player-index accessor: the original report construction, target creation, feedback and reset bodies are retained, while errors previously discarded by `flush` are returned to Studio's release-on-fault lifecycle. Original `flush` delegates to the checked method. Source files, derived ranges, original hashes and current hashes are recorded before vendor checks are updated. This exposes existing implementations rather than adding new report algorithms.

Studio selects keyboard/mouse and gamepad backends independently. Standard Xbox/DS4 output defaults to native ViGEm, while native HIDMaestro gamepad output remains an explicit choice. HIDMaestro readiness requires the owned companion's original `orchestrator::node_diag` to confirm a started, problem-free XUSB interface; a global interface count or shared-memory handshake alone is insufficient. ViGEm uses its original target readiness and Xbox player index. Studio forwards actual target metadata through all sink wrappers. HidHide protection includes the virtual nodes enumerated during native ViGEm creation, using the existing read-only topology inventory; no devices are disabled or reordered.

For each capability, identify the upstream module, the callable interface and the missing Studio contract. Expose a small headless API when the implementation exists but is coupled to the upstream app. Keep configuration conversion and runtime ownership in Studio; move reusable processing and transport behavior into the pinned FlexInput layer. Preserve behavior with contract tests before removing an adapter. A module is not considered migrated merely because it uses the same driver or imitates its name.

## 0.11.0 feedback and touch integration

This integration exposes the existing `DeviceBackend::send` path on the same selected SDL `OpenPad`, and the existing `LedOut::due` flush for event-mode sessions. It does not open another controller, run sampled `poll()`, change the native rumble encoder or replace native LED coalescing. Native virtual devices expose a monotonic feedback-command sequence so capture, configuration switches and reconnect can suppress old latched feedback until a fresh game command arrives; their report decoding and notification contents remain original.

The timestamped SDL seam also retains touch down/motion/up events, using the original provider's single-pad/two-finger and split-pad coordinate convention. Native `eval_graph_tick` with `route_touchpad` runs the original `eval/trackpad.rs` state machine for pointer, two-finger scroll, tap and physical-click gestures. Studio supplies profile controls, contact previews and lifecycle baselines only. Recording and observing keep physical output disabled; entering mapping with fingers already held waits for a neutral baseline. Vendor API additions and event DTO changes are documented before their manifest hashes are updated.

Studio advances the `eval/trackpad.rs` state machine from FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be` on control events and drained input timestamps. Output deadlines may run ahead of queued contacts, so they only submit the resulting mouse and button reports.

The real-DLL synthetic check caught the upstream initializer disabling all gamepad events before the event seam re-enables its chosen types. `devices/src/sdl_backend.rs` therefore also re-enables the three native touch event types in raw mode, alongside its existing axis/button/disconnect set. The sampled provider remains unchanged. This is event subscription wiring, not replacement touch processing; the integration check requires all three injected transitions, their timestamps and coordinates before evaluating native pointer output.

## 0.12.0 shortcut inputs

The shortcut path reads the base-profile physical source from FlexInput commit `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`. Stick calibration and deadzones come from `crates/engine/src/eval/device_cal.rs`. Actions use the effective layer's calibrated vector and ring settings. Layer triggers, shortcut rules and capture read a shared base-profile position from the same native four-way layout. Studio maps a sector transition to ordinary input edges and keeps separate whole-ring and directional recording events so a quick release between UI polls can still be recorded. IPC protocol 27 carries directional recording and recognizes the new profile inputs. Touch contacts use the existing SDL event and field mapping.

Studio runs the same shortcut edge evaluator once per configured controller rule against that base-profile input. The host publishes the ordered rule indices with a serial and baseline so desktop policy can apply the final target across multiple presses. Each rule has its own profile destination in local settings. The input source, calibrations and ring classification remain on the pinned FlexInput paths above.

## 0.13.1 JSM conversion and two-stage triggers

FlexInput commit `c69f53ad3bca4ed34ef5f2d63509addaa7c767be` supplies the JSM parser in `eval/modules/jsm/parse.rs` and the trigger state machine in `eval/modules/jsm/analog.rs`. Studio asks the parser for supported trigger parameters during offline conversion. The converter translates actions and settings to Studio fields, resolves one level of explicitly selected static includes, and reports approximations with their source file and line.

The Studio importer resolves `GYRO_ON` and `GYRO_OFF` bindings before converting AIM or Flick to its motion profile. It applies `STICK_SENS` to AIM only, matching the use of that setting in `eval/modules/jsm/aim.rs` at the same commit. Pure Flick uses the original Flick-specific angle and timing settings. `aim.rs::tick` evaluates sticks independently of the gyro gate. For valid source configurations that disable gyro, the importer sets `gyro.motion.flick.standalone` to retain AIM or Flick without requiring a gyro sensor. Existing Studio configurations default to the original shared master switch.

JSM can specify separate `GYRO_OUTPUT` and `FLICK_STICK_OUTPUT` destinations through `eval/modules/jsm/parse.rs`. Studio imports matching destinations and standalone Flick targets. Conflicting destinations appear in the import report for manual review.

The headless port adds a trigger-only entry point that calls the same `Analog::trigger` implementation as JSM Config. `eval/modules/jsm/mod.rs` and `eval/modules/mod.rs` expose the entry point. `eval/device_cal.rs` exposes its existing range function so Studio can feed calibrated analog travel even when digital snap is enabled for the virtual pad. Studio supplies sample time, gates triggers held across reconnect or reload, and publishes the resulting stages as normal binding inputs. The state machine and calibration formulas are unchanged.

The host runs Studio profiles. Legacy TOML files with embedded JSM source can be opened by the importer and converted to a new profile. Vendor provenance retains the upstream hashes and records the added entry points.

## 0.14.0 device monitor

The five bundled 3D models come from `app/assets/models` at FlexInput commit `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, with the original 3D Controller Overlay MIT notice. `node scripts/import-controller-models.mjs <extracted-upstream-root>` packs the original OBJ parts, `info.txt` transforms and color palettes into local GLB files. The asset manifest records the source and output hashes.

The WebView follows the transforms in `crates/ui/src/model/obj.rs`, the input part mapping in `crates/ui/src/canvas/viewer/controller3d.rs` and the hinge and button travel in `crates/ui/src/model/callback.rs`. Studio publishes the canonical XYZW quaternion from the same `processing.gyro_3dof` orientation output and adapts its basis according to `crates/core/src/frames.rs`. The device page reads existing engine status events and animates the model locally. Preview recentering sets a page-local orientation reference.

The stick display adapter explicitly converts the raw SDL axes in Studio `Status.axes` (positive Y points down) to the upward-positive stick vector expected by `ControllerLive::part_xform` in `crates/ui/src/model/callback.rs` at commit `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`. Previously the WebView applied the upstream rotation sign directly to raw SDL Y, reversing front/back movement. The shared `controller-model-animation.ts` keeps the upstream hinge amount, mesh names and button travel and corrects only this coordinate seam. Model files, upstream source and hashes are unchanged. Projection regressions exercise both sticks on all five actual bundled GLBs; the planar SVG's existing SDL conversion remains unchanged.

The optional `overlay` plugin owns the settings, desktop, OBS and quick-panel views. The host retains window and loopback lifetimes, and lends the plugin the existing model renderer. At FlexInput revision `c69f53ad3bca4ed34ef5f2d63509addaa7c767be` the model transform remains `crates/ui/src/model/callback.rs::ControllerLive::part_xform`. Enabling, updating or disabling the plugin changes which displays consume Studio status. It adds no new input source, mapping, output path or vendor changes.

The recording overlay reuses that same `Controller3D`, model assets, pose basis and engine-status channel. A separate transparent, non-focusing, click-through Tauri window remains visible when the main UI is minimized. Studio owns persisted display/corner/size/opacity settings, a local pose reference, a planar fallback and window cleanup on application exit. It never opens another controller, creates output, changes HidHide or starts mapping/observation. The desktop client records status freshness; inactive, disconnected, faulted or stale status clears the displayed controls rather than holding the last pose. This display adapter does not change the timestamped input FIFO, processing or output cadence.

Studio's OBS browser source reuses the same controller renderer, FlexInput model assets at `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, and the existing keyboard/mouse output preview. A read-only loopback HTTP endpoint in the desktop process serves the transparent viewer and the selected controls from the latest engine status. Opening the OBS source and showing the desktop window are independent settings. The recording view reads successful mapped writes, including the short-lived edge history and relative mouse trail, directly from the same snapshot as the desktop display.

## 0.15.0 output preview

Studio's HIDMaestro adapter records relative counts after the report writer succeeds, using the report layout and stream path from `crates/virtual/src/keymouse_hm.rs::flush` at FlexInput commit `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`. The synchronous SendInput path records quantized deltas after dispatch succeeds, and ObserveSink applies the same quantization for the simulated preview. Virtual sticks and triggers use the last successfully submitted pad state at the Studio adapter boundary, before transport-specific packing by the native virtual-device modules.

Studio samples a bounded trajectory and reuses the engine status channel. The preview leaves the mapping and report delivery cadence unchanged.

## 0.15.1 stabilization curves

The draft previews in `crates/engine/src/motion/stability_preview.rs` call the same Studio stabilization stages as `MotionRuntime`. These stages use `crates/engine/src/eval/modules/jsm/cc.rs` for Decay, One Euro, angle snapping and braking and `crates/engine/src/eval/device_cal.rs::gyro_dz_ease` for the measured noise gate. The tilt example samples the existing `processing.gyro_3dof` graph node from `crates/engine/src/eval/modules/gyro3dof.rs`. All three upstream sources come from FlexInput commit `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`.

Studio supplies fixed synthetic inputs and isolates the response of each stage. The steady speed sweep uses the selected device's measured gyro noise floor when available and marks the example floor otherwise. The desktop preview command runs independently of the active engine and sends the curves to the editor.

The gyro acceleration preview samples the same gain helper as live motion processing. It calls FlexInput commit `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`'s `crates/engine/src/eval/modules/jsm/cc.rs::sensitivity` for built-in curves and `crates/engine/src/eval/curves.rs::sample_curve` for custom points. Studio supplies the profile parameters, input speed sweep and 1× reference line. Vendor source and hashes are unchanged.

## 0.15.2 input continuity across mapping sessions

Studio keeps the selected FlexInput SDL `OpenPad` across ordinary stops and starts on the same connected interface. The pinned implementation is `crates/devices/src/sdl_backend.rs` at `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`. The existing event seam in `sdl_raw.rs` supplies the connection check, sensor enablement and input snapshots. An idle session tracks raw buttons and axes as baseline data. Starting a new session resets the mapping state and reads a fresh snapshot from the retained handle.

Studio owns the output and HidHide lifecycles. It releases output before restoring its hiding rules, and verifies visibility before sending new output. A real disconnect, a change of interface or an explicit rescan still takes the full discovery path.

For virtual gamepads, `crates/ui/src/app/threads.rs` at FlexInput commit `c69f53ad3bca4ed34ef5f2d63509addaa7c767be` keeps inactive targets in its `SharedDevicePool` and calls `reset_outputs()` to leave them neutral. Studio adapts that behavior in `crates/host/src/runtime.rs::apply` by retaining its existing connected output sink when switching to a keyboard/mouse profile within the same mapping session. The dispatcher releases the old outputs first. The keyboard/mouse profile provides no gamepad mapping and Studio suspends gamepad feedback until a compatible profile resumes it. A different gamepad type or a new output session uses the existing device creation path. The HIDMaestro backend may still refresh the neutral report while idle.

## Adjustable Flick release

The initial mouse Flick in `crates/engine/src/eval/modules/jsm/aim.rs` at FlexInput commit `c69f53ad3bca4ed34ef5f2d63509addaa7c767be` uses `1 - (1 - progress)^2` and pays out the difference between successive cumulative angles. The generic `eval/modules/rws.rs::compute_flick` instead divides its remaining angle linearly over its remaining time. Studio uses that RWS entry and needs a configurable transition between those two release shapes while retaining its companion stick aim.

The vendor adaptation extracts the existing JSM expression into `eval/curves.rs::ease_out_quad`, which both existing JSM Flick call sites reuse. `flick_release_progress` accepts normalized strengths 0–1. Strengths 0–0.5 blend linear progress with that original easing using a blend weight of `2 * strength`. Above strength 0.5, cumulative progress follows `1 - (1 - progress)^(1 + 2 * strength)`. Strength 0.5 therefore reproduces JSM's quadratic easing, while strength 1 selects cubic ease-out for faster initial release with monotonic progress and bounded total angle. This stronger release is a Studio configuration extension to the upstream's fixed quadratic easing. `MAX_FLICK_RELEASE_EASE` supplies the shared runtime and validation limit. RWS accepts the optional `flick_release_ease` parameter, defaulting to zero for upstream callers. Two additional state slots retain the initial angle and duration so shaped releases follow cumulative time progress and finish by paying the exact remaining angle. Tracking, gesture classification, companion stick aim and sensor processing keep their existing entry points. The original upstream hashes and notices are retained, and the manifest records only these scoped changes to `curves.rs`, `jsm/aim.rs` and `rws.rs`.

Studio stores `gyro.motion.flick.release_ease` in profiles and layer overrides, with the 0–1 value displayed as 0–100%. New Studio configurations and missing fields default to 0.5 (50%). New JSM Flick imports also select strength 0.5 to reproduce the source configuration's release curve. Explicitly stored strengths use this revised scale. The slider and its progress preview call the same headless curve API. Studio continues to own validation, configuration lifecycle and output-capacity handling.

The original `crates/engine/src/eval/modules/rws.rs::compute_flick` at FlexInput commit `c69f53ad3bca4ed34ef5f2d63509addaa7c767be` uses a fixed ratio for the direction tracking threshold. The vendor adaptation accepts optional `flick_release_ratio` in the existing RWS node. Studio saves and validates `gyro.motion.flick.release_ratio` (0–1, default 0.5) and displays it as a percentage. With the parameter set, the tracking threshold is the engage threshold multiplied by the ratio, bounded by the 0.15 safety floor and the engage threshold. If the engage threshold is below 0.15, tracking uses that threshold as the floor. Upstream callers without the parameter retain the original formula.

The same node accepts optional `flick_disengage_ms` for the existing sustained release check. Studio saves it as `gyro.motion.flick.disengage_ms` (0–60 ms, default 10 ms, including profiles that omit it). Zero disengages on the first sample below the tracking threshold. Upstream callers without the parameter keep the original 60 ms hold. The heading dropout guard and initial-turn payout retain their existing logic. IPC protocol 15 carries both new profile fields.

The grouped settings UI continues to configure these same RWS parameters and the existing JSM `cc` filters at pinned commit `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`. Curve previews still call the headless preview APIs. The UI displays the effective tracking threshold, exposes the same shared output/calibration fields from both motion and stick pages, and deletes existing layer patch keys when restoring inheritance. Section expansion, search/focus and numeric presentation remain frontend concerns; this layout change introduces no processing algorithm or additional vendor adaptation.

Studio routes gyro aim, Flick and companion stick aim through the resolved `gyro.output` after layer selection. `crates/engine/src/engine.rs::advance_flick_input` observes FIFO control events and drained input timestamps. The pinned `crates/engine/src/eval/modules/rws.rs::compute_rws` from FlexInput commit `c69f53ad3bca4ed34ef5f2d63509addaa7c767be` gains an optional `flick_input_dt` for this split-clock caller. Gesture timing and release detection use the input interval, while smoothing and turn payout use the output interval. An input-only call can latch a Flick between output slots without consuming its timed payout. The original caller defaults to one shared interval. Studio banks mouse counts in the scheduled dispatcher and fits pending virtual-stick angles against the same clamped base it uses to submit the axis. A route change clears the pending Flick output. Legacy `gyro.motion.flick.output` fields are accepted when reading profiles and dropped from saved base settings and layer overrides.

Studio's separate control and ordinary stick-mouse graphs apply the vector, axis and direction pin mask from the pinned `eval/modules/rws.rs::eval_rws_node`. Flick, its enable control and the base-layer activators still read the processed physical values. The Studio-only ring pins retain their existing behavior. The outer-zone mask and the outer-stick snapshot guard require actual Flick, so companion aim by itself continues to respond across layer changes.

As in `crates/engine/src/eval/modules/jsm/aim.rs` at the same commit, the gyro pause gate is independent of stick aiming. Studio tracks both current and pending virtual-stick output separately for Flick and fixed-angle actions. Pausing clears the fixed-angle action output and preserves any remaining Flick angle while both sources share the same right-stick capacity. Releasing the Flick enable control cancels its own pending angle, mirroring the `Flick On` reset in `eval/modules/rws.rs::compute_rws`. Unrelated gyro settings preserve an ongoing Flick across layer changes.

## Explicit virtual controller bindings

Studio compiles `gamepad_bindings` to `SinkTarget::multi_sources` in FlexInput commit `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`. The direct-wire pass in `crates/engine/src/eval.rs` and `eval/publish.rs::combine_signals` route analog signals and merge Boolean outputs. The same native `logic.greater_than` and `logic.and` nodes used by Studio's action graph resolve controller chords. Studio builds only the saved wires, materializes the legacy standard layout on read, and uses the same layout catalog for the editor's fill button. Explicit empty layouts survive saves and reloads. The adapter follows the configured physical stick routes when applying Flick suppression or motion stick rotation.

## Unordered chord waiting and single-action hold-back

Pinned upstream: FlexInput commit `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, `crates/engine/src/eval/modules/remapper_hold_back.rs::hold_back_tick` and `crates/engine/src/eval/activation.rs::PressGate`. The native Remapper supports timed/order-aware hold-back, but its ordinary unordered chords do not expose a timestamped assembly deadline with a whole-chord release latch. Studio therefore owns only that policy in `crates/engine/src/chord_wait.rs`: 80 ms by default (including existing profiles), configurable 0–500 ms per combination. Zero disables waiting; nonzero windows expire into single mappings until all members return to rest. Analog travel starts the deadline at movement onset, so trigger passthrough cannot leak before the digital chord threshold.

Vendor adaptation: `activation.rs` adds the small headless `OutputHoldBack` adapter. It calls the original, unmodified `remapper_hold_back.rs::hold_back_tick` with a boolean output pin, advances elapsed time before applying each FIFO edge, and exposes the native withheld/live/replay result. There is no second replay implementation. Existing `PressGate` calls still receive original input timestamps, preserving long/double recognition while their outputs wait. Studio cancels the gates when a larger chord claims them and keeps the claim through the final release edge. The adapter stores analog trigger travel for native replay and gates both travel and the DS4 digital bit before composing explicit digital outputs. Unrelated mappings use a no-wait fast path. Reset discards pending gates; layer changes preserve only unchanged chord policies and existing compatible activators.

Original upstream hashes and license notices are retained. Only `activation.rs` gains the headless adapter; its current manifest hash and patch description are updated. The native Remapper source remains unchanged. IPC protocol 14 prevents an older engine with strict profile deserialization from silently receiving the new `chord_wait_ms` field.

## Touchpad directional swipe inputs

Pinned upstream: FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, `crates/engine/src/eval/modules/touch_zones.rs::eval_touch_zones_map_node`. Studio constructs a headless `module.touch_zones` graph with whole-pad zones and four unthresholded `tz_swipe_*` cards per field. Native detection retains its 0.18 dominant-axis displacement threshold and once-per-contact direction latch. The upstream API only exposes that latch as a 120 ms pulse; Studio needs a direction held until its originating contact lifts. The vendored evaluator adds the opt-in `swipe_hold_until_release` node parameter (default false) to gate the existing per-finger direction by contact activity, with no second gesture detector or state machine. Studio enables it; default upstream pulse behavior and thresholded analog cards remain unchanged. Matching directions are ORed across contacts, and lifting one finger releases only its contribution, immediately even within the original pulse duration. A private sink transports those boolean outputs into Studio action inputs; no desktop output is produced by that graph. Only this evaluator's current vendor hash changes; its original hash and license remain intact.

Studio converts SDL coordinates to the canonical touch bus, merges the two fields into four named inputs, and evaluates on ordered control events and drained input time before action/layer processing. Mouse routing remains independent. Snapshot/reconnect/reset and timing gaps clear native state and require fingers to lift before rearming. Existing action competition, chords, layer handling, calibration isolation and release-on-fault own the final outputs. Input selection is available in the action picker; live capture still records physical contact/click rather than the derived swipe.

## Explicit radial Flick input

Pinned upstream: FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, `crates/engine/src/eval/device_cal.rs::apply_deadzone` and `crates/engine/src/eval/modules/rws.rs`. Studio now supplies RWS Flick and companion aim directly from `NativeInput::stick`, the calibrated vector pin, through `Engine::stick_value_radial`. The same source drives every Flick snapshot/rearm guard and `Suppress::Deadzone`, so trigger and suppression use the same radial magnitude. Existing calibration gating, FIFO processing and the independent gyro/Flick gates remain in place. Other stick consumers retain their existing accessor.

The external change report described independent scalar deadzones. In this checkout, `NativeInput::tick` already derives scalar axes from the calibrated vector (present since 0.17.0), so ordinary operation already shares radial geometry. This adaptation makes that contract explicit at Flick's call sites; it is not a new deadzone algorithm or a claim that a direction-dependent defect was reproduced. Input calibration and asymmetric hardware range can still affect physical travel. No vendor motion changes are required.

## 16-key HIDMaestro keyboard report

Pinned upstream: FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, `crates/hidmaestro/profiles/keyboard.json`, `crates/hidmaestro/src/profile.rs::presets`, and `crates/virtual/src/keymouse_hm.rs`. The bundled keyboard descriptor only exposes six non-modifier slots. Studio extends its existing array report to 16 slots (18 bytes including modifiers/reserved), rather than adding a second virtual keyboard or a separate encoding scheme. The descriptor Report Count changes from 6 to 16, inputReportSize from 8 to 18, and PID from F1E0 to F1E1 to distinguish the new layout from cached old devices. This layout is no longer boot-compatible; the virtual device is created by the running OS.

The preset exports shared `KEYBOARD_KEY_COUNT` / `KEYBOARD_REPORT_SIZE` constants. Both the original virtual keyboard producer and Studio's lifecycle-owned encoding/queued writer use that size, including neutral/release reports. Existing assertions and fixtures are updated to the new layout. Studio adopts upstream's capacity-overflow policy: modifiers retain their separate byte; only the first 16 ordinary keys are reported, and excess keys do not fault the session. Its BTreeSet order makes selection deterministic, but exceeding capacity does not guarantee that previously reported keys keep their slots. Driver failures, unsupported-key errors, FIFO delivery, reset and release-on-fault retain their existing handling. Mapping schemas and per-action combination limits do not change; the 16-key capacity is across all active mappings.

The vendor scope is limited to those three files. Their original upstream hashes and license notices are retained; the manifest records the layout extension and current hashes. No driver payload, SDL binary or physical device configuration is changed. Verification for this change uses compilation and integrity checks only; tests and real-device behavior are left to the user as requested.

## Final output waveform telemetry

The preview continues to observe successful mouse writes at the existing HIDMaestro/SendInput boundary and final submitted pad state at the Studio dispatcher, using the native transport from FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`. No mapping, filtering, device delivery or polling algorithm is added. A bounded pad-axis history retains the latest state in each 8 ms display bucket. Mouse trace snapshots add sample age on the writer's clock, so the display can show quiet intervals without spreading the next mouse report across the idle gap. Pad history resets with output generation, and recording does not emit additional device reports.

The frontend merges overlapping trace tails by sequence, discards history on an unrecoverable sequence gap, and retains at most 385 points per source. It offers 0.5/1/3-second windows, mouse count-rate or relative cumulative displacement, and left/right stick percentages. Mouse rate is the count delta in each completed 8 ms bucket divided by its duration, not a derivative across missing packets. Stick history remains pre-transport packing, so DS4's 8-bit wire quantization is not a game-camera measurement. Display pause freezes the retained chart and readouts while mapping/recording continue; clear is a local history boundary. Additive preview fields default on deserialization and optional frontend fields preserve older snapshots. No protocol-version bump or vendor source change is needed for this telemetry.

## Cursor-switch continuous press handoff

Pinned upstream: FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, `crates/engine/src/eval/activation.rs::PressGate`, the native logic nodes used by Studio's action graph, and `eval/device_cal.rs`. These APIs already recognize presses and calibrate input; they do not own Studio's replacement of an entire game profile when the Windows cursor appears. The adaptation belongs to Studio's lifecycle, with no vendor source or hash changes.

`crates/engine/src/engine/handoff.rs` captures only already-active continuous action outputs (ordinary holds, sustained long presses and the held second press of a double press). It retains the previous headless engine to evaluate the original calibrated conditions on ordered button/axis/touch events. A captured output can only remain active or release; it cannot retrigger. Chord members still held are masked in the new profile until they return to rest. Native trigger recognition, competition and hold-back remain unchanged. Short pulses, turbo, touch swipes, motion output and analog passthrough are not prolonged. Swipe holds remain excluded from profile handoff: switching profiles clears their gesture state and waits for contact release before rearming.

The host reuses the connected output dispatcher and merges retained digital outputs into the new frame, including the guardian's held-key accounting. An old and a new mapping to the same output therefore share one held state. New-profile input is seeded from the last processed state, without draining the SDL FIFO or reading a newer snapshot. Repeated cursor switches retain earlier unfinished presses. Pending mouse displacement is discarded at the profile boundary. Physical release ends the retained output; stop, F12, capture, disconnection, input resynchronization and fault still clear all retained state through the existing release path.

This path is limited to cursor-triggered switches that can reuse the existing virtual device. Manual/shortcut switches and changes requiring a different virtual device retain the full release/reinitialization path. IPC protocol 16 adds `ApplyCursor`, making the switch reason explicit rather than silently changing all profile applications. Validation uses compilation and static checks only; the user performs runtime testing.

## Angle-dependent initial Flick duration

Pinned upstream: FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, `crates/engine/src/eval/modules/jsm/aim.rs::flick` / `tick_bound_flicks` and `jsm/knobs.rs` (`FLICK_TIME_EXPONENT`, range 0–2). Extract the existing `(abs(angle_radians) / PI)^exponent` expression into `eval/curves.rs::flick_time_scale`; both JSM sites reuse it without changing their existing zero-angle handling or output paths. RWS calls the same helper when latching an initial Flick. Its optional `flick_time_exponent` defaults to 0, preserving fixed-duration callers. The configured duration remains the 180° reference. Tracking, gesture catch-up and the easing shape retain their existing timing rules. Zero base duration remains immediate; a newly triggered immediate turn clears any older initial payout instead of leaving stale pending rotation.

Studio stores `gyro.motion.flick.time_exponent` (0–2, default 0), supports generic layer overrides/inheritance, settings search and JSM `FLICK_TIME_EXPONENT` import. The UI shows 45°/90°/180° release-time estimates using the same mathematical expression. This applies to Studio's mouse and virtual-right-stick angle generation; the latter still banks angles against available output capacity, so release duration is not a guarantee of in-game completion time. IPC protocol 17 prevents an older strict profile parser from receiving the new field. No test execution is requested; validation is limited to compilation, frontend build and static resource/catalog checks.

Vendor edits are restricted to `curves.rs`, `modules/jsm/aim.rs` and `modules/rws.rs`; original hashes and licenses are retained. The manifest records the shared JSM duration calculation and updated current hashes.

## ViGEm DS4 temporary receiver backpressure

Pinned upstream: FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, `crates/virtual/src/windows.rs::vigem_ioctl::ioctl` and `VirtualDS4::flush`, exposed through the existing `native_gamepads.rs` headless derivation. Studio's checked-flush adaptation previously promoted every failed DS4 submit to a fatal output fault. ViGEmBus `Ds4Pdo.cpp::SubmitReportImpl` can return `STATUS_NO_MORE_ENTRIES` (Win32 `ERROR_NO_MORE_ITEMS`, 259) when its pending USB IN queue is empty, before caching the submitted report. The official ViGEmClient `vigem_target_ds4_update` does not treat this condition as a disconnected target. References: [driver implementation](https://github.com/nefarius/ViGEmBus/blob/master/sys/Ds4Pdo.cpp), [official client](https://github.com/nefarius/ViGEmClient/blob/master/src/ViGEmClient.cpp).

The headless DS4 checked submit now accepts only this specific transient status in addition to successful submission; other failures retain Studio's release-on-fault behavior. Its shared synchronous IOCTL helper distinguishes immediate success, immediate failure and `ERROR_IO_PENDING`, preserving the original error instead of querying completion for an unqueued request. No report encoding, axes, driver installation or upstream `windows.rs` source is changed.

Studio's `WindowsSink::idle_gamepad` resubmits retained DS4 pins at the configured output cadence, including held axes and neutral releases. This is necessary because a 259 response did not cache the latest state; suppressing the error alone could leave an unchanged state unsent until the one-second health probe. There is no busy retry loop or sleep in sample processing. Xbox and HIDMaestro paths remain unchanged. Original vendor hashes/license notices are retained; only the derived file's current hash is updated. Validation is compilation and static diff review only; real-device comparison is performed by the user, with no automated tests requested.

### Native output interface enumeration

Studio previously captured ViGEm's protected device IDs with a single inventory immediately after target creation. A delayed HID interface could leave that list empty. With HIDMaestro keyboard/mouse plus ViGEm gamepad, `SplitSink` then supplied only the keyboard/mouse IDs; the visibility helper's later retries correctly limited themselves to that explicit list and could never recognize the missing pad. Native output construction now waits up to two seconds for a new virtual gaming HID/XInput interface before publishing its protected IDs. It uses the existing FlexInput `devices/src/devnode.rs` CfgMgr32 inventory and Studio's virtual ancestry/role classification, not a new provider or name/VID-only match. This bounded wait occurs only during output creation, outside sample processing. A timeout still fails initialization and drops the target; the HidHide verification and rules are not bypassed or changed. Both native ViGEm target types use this identification step; HIDMaestro creation is unchanged.

## HIDMaestro gamepad delivery observations

Pinned upstream: FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, `crates/virtual/src/hidmaestro_device.rs::flush` and `crates/hidmaestro/src/shm.rs::{InputSection, DeliveryAck}`. The bundled driver is the unmodified HIDMaestro v2.0.1 package. Its `driver/driver.c::{NoteFrameCompletedLocked, AckInputDeliveredLocked}` updates `DeliveredSeqNo` when HID class requests its next report after a completion. This is an acknowledgement observation, not the game's read/render time. See [pinned driver source](https://github.com/hifihedgehog/HIDMaestro/blob/v2.0.1/driver/driver.c).

The user observed smooth ViGEm DS4 output with the same configuration that stuttered on HIDMaestro in Delta Force, without Steam Input or another converter. This isolated a backend-dependent difference but did not establish a driver defect or rule out different game API paths. At that point the identities also differed: native ViGEm created DS4 v1 (`054C:05C4`), while Studio's HIDMaestro preset was DS4 v2 (`054C:09CC`). To distinguish submit scheduling from downstream delivery, expose read-only getters for the original writer sequence, delivery acknowledgement and already encoded HID report. These diagnostics add no driver/source binary update, report encoding, signal generation, ACK wait, event consumption, output cadence or physical-device access. Existing original hashes and licenses are retained; only these two modified source files' current hashes are updated. The subsequent identity compatibility adapter is documented below.

Studio samples the acknowledgement after existing pad submissions (including unchanged-state refreshes), records submit intervals/call duration, observed ACK progress and modulo sequence backlog, and reads DS4 right-stick bytes 3/4 from the actual encoded report. Startup enumeration time is excluded. `OutputStats.hid_gamepad` adds optional, backward-compatible diagnostics to the existing status/export JSON: session maxima, 128 recent samples spaced by at least 8 ms, and the last 32 observations with a submit/call/ACK-progress interval of at least 8 ms. The 8 ms threshold only retains evidence; it is not a fault threshold or a guarantee of visible stutter. Sampling is nonblocking with preallocated bounded buffers; snapshots allocate only on existing status publication. ACK sequence jumps are not labelled lost reports, because multiple acknowledgements can occur between observations, and ACK observation gaps include host scheduling delay. Export while mapping is still active after reproducing the symptom; these figures can narrow the cause but cannot prove game-side consumption timing. No automated or physical tests were run; validation is compilation and static review.

The first user-provided capture retained only neutral axes in its recent tail after returning to Studio. Diagnostics therefore also retain the last 128 non-neutral DS4 samples at the same sampling cadence in `last_motion`; neutral `[127,127]` reports no longer overwrite that separate evidence buffer. Non-neutral here refers only to the existing encoder's bytes, not the game's deadzone or camera movement. No output behavior changes.

### DS4 product identity compatibility

Pinned implementation: FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, `crates/hidmaestro/profiles/dualshock-4-v2.json`, the original `Profile` parser and report encoder, and `answers.rs`'s existing Sony model supporting both `05C4` and `09CC`. Studio's thin adapter in `hidmaestro/reports.rs::ds4_profile_json` changes only the product ID to `05C4`, matching ViGEm's identity. The upstream JSON and its original/current hashes remain unchanged. VID, descriptor, axes, button mapping, encoding, feature-answer model and output cadence are retained; this is not a full DS4 v1 hardware emulation.

Evidence: the user observed no improvement at 250 Hz versus 1000 Hz with PID `09CC`. Their approximately 47-second capture showed at most three sequence steps outstanding, with long gaps near startup already present in host submission. A development-only PID comparison then eliminated the reported stutter, and the user confirmed it stayed smooth after returning to 1000 Hz. This supports an identity-dependent compatibility issue in this setup, not a proven defect in a specific internal game API or HIDMaestro's transport. The validated PID-only adapter is now shared by development and release builds, helper creation, initial/release reports and the live writer. The temporary `MOTION_STUDIO_HID_DS4_IDENTITY_PROBE` switch has been removed. Exported `hid_identity` records the actual VID/PID. No driver binary/installation change is involved; existing sessions adopt the identity on device recreation. Other games and all controller functions have not been exhaustively validated; the user performed the live movement comparisons, and the agent ran compilation/static checks only.

## Native DualSense haptics: implementation and reference audit

Implementation reuses the pinned USB/IP crate and CompositeDevice, exposing an explicit existing-driver attach API and an original-PCM callback. The headless adapter does not install a driver or sweep other applications' attachments. Studio uses its own loopback port range (18128–18143). USB/IP OUT audio validates and compacts ISO packet ranges before delivery, signals discontinuities and invalidates queued audio across stream resets. The shared Sony feedback decoder respects DualSense motor-update flags, so unrelated LED/trigger reports do not overwrite rumble. Studio owns the bounded audio queue, session gating and APEX output worker. The APEX protocol and FIR conversion are a documented upstream gap, ported from OpenFlydigi's MIT `gpa6.py`, `waveform.py` and `ds5_apex6.py` at `9ab15b4b8a75e1d43904909525da8729e9a9b53e`, with copyright/license retained. Vendor hashes are updated only for these explained adaptations.

Studio now exposes Xbox 360, DualShock 4 and DualSense. DualSense selects USB/IP independently of the keyboard/mouse backend. `FeedbackFrame` carries two motor levels and an optional lightbar color. A game with native DualSense haptics can send 48 kHz, signed 16-bit, four-channel USB audio to a composite DualSense. Channels 3 and 4 carry the independent grip waveforms. The attached APEXtoDS 0.7.4.0 manual identifies USB/IP as its virtual DualSense transport and lists supported APEX6/APEX6P controllers over wired USB and the receiver. Bluetooth is outside that manual's validated scope. The initial Studio adapter accepts Pro SKUs 150 and 152 with the linear-grip capability bit over USB or a receiver; wired and receiver behavior remain physical acceptance items.

FlexInput commit `c69f53ad3bca4ed34ef5f2d63509addaa7c767be` already implements the composite persona in `crates/virtual/src/composite_device.rs` and `crates/usbip/profiles/dualsense-composite.json`, with the Windows attach path in `crates/usbip/src/vhci.rs`. The upstream `CompositeDevice` feeds `core::haptic_pcm::HapticConverter` and publishes amplitude and frequency. A waveform relay needs the PCM before that conversion. `crates/usbip/src/lib.rs::EmulatedDevice::set_pcm_sink` receives the raw OUT transfer payload. The original `audio.rs::complete` passes the full payload and `device.rs::iso_out_feeds_the_sink_and_replies_with_descriptors` demonstrates gaps between packet offsets. The vendored adaptation now compacts valid packet ranges before PCM delivery, rejects overlapping, out-of-range or misaligned frames, and invalidates queued audio on stream reset. Windows requires a working `usbip-win2` host controller for this composite device. [Composite device](https://github.com/x-iso/FlexInput/blob/c69f53ad3bca4ed34ef5f2d63509addaa7c767be/crates/virtual/src/composite_device.rs) · [USB/IP audio path](https://github.com/x-iso/FlexInput/blob/c69f53ad3bca4ed34ef5f2d63509addaa7c767be/crates/usbip/src/audio.rs)

The pinned Flydigi driver exposes standard grip rumble through `HIDAPI_DriverFlydigi_RumbleJoystick`. Studio supplies APEX 6 Pro waveform output through its Windows HID adapter. OpenFlydigi commit `9ab15b4b8a75e1d43904909525da8729e9a9b53e` provides MIT-licensed references in `flydigi/waveform.py::{StereoResampler,GripSession}` and `flydigi/gpa6.py::{Protocol,waveform}`. They resample the two grip channels to 1 kHz and stream blocks of eight samples per side. Its Linux relay uses `flydigi/ds5_apex6.py::Feedback` to bound sample age and coordinate motor setup and cleanup. Its hardware notes report working isolated and stereo grip output, plus firmware rejection of mode-1 restoration on the tested units. Studio implements this Windows adapter with a separate HID handle to the selected path, through the already verified shared SDL DLL. Capability and UID checks guard setup; a single worker owns waveform and ordinary-rumble mixing, with a 40 ms queue, stale-sample rejection, silence on underrun and session gating. Restoring ordinary rumble after each session is part of physical acceptance. [Pinned SDL driver](https://github.com/libsdl-org/SDL/blob/e21b424c76b3c27cf07b420cfd565292c876d554/src/joystick/hidapi/SDL_hidapi_flydigi.c) · [OpenFlydigi hardware findings](https://github.com/mkaliaha/openflydigi/blob/9ab15b4b8a75e1d43904909525da8729e9a9b53e/docs/findings-apex6.md)

### APEXtoDS 0.7.4.0 static audit

Re-examined the supplied portable package at `C:/Users/hotuns/Desktop/便携版工具/APEXtoDS/` on 2026-11-15. Read the user manual, portable README, build metadata, license and installer text; inspected PE imports/exports, embedded diagnostic strings and embedded HTML/JavaScript resources. The executable and DLL were not launched or loaded. The package contains no native application source, runtime session log or advertised `third_party/viiper-patches/` directory. Its README-listed customer-support knowledge base is also absent. Embedded messages establish intended code paths, not successful execution on this machine.

The supplied file hashes match the package manifest:

| File | SHA-256 |
| --- | --- |
| `APEXtoDS.exe` | `dd5d3953d07c8e69c0f5978f44f14294f99fb6854dbda910331add151f81f496` |
| `libVIIPER.dll` | `570029151ef4c451658cff731f3e76cb2fdafcdaff88fcbe56845e654a680144` |

The DLL exports `CreateDualSenseDevice`, `SetDualSenseDeviceState`, `SetDualSenseASBInputState`, `SetDualSenseOutputCallback`, `SetDualSenseASBRawOutputCallback` and `SetDualSenseASBRawAudioCallback`. Go symbols include `enableASBCompositeDescriptor`, `consumeAudioHaptics`, `emitRawAudio` and `SetRawAudioCallback`. The package license identifies a customized VIIPER v0.7.0 library. Do not assume the public baseline or a different ApexSenseBridge checkout supplies the identical callback ABI. Studio can reuse its pinned FlexInput backend instead of taking a dependency on this opaque DLL.

Selected UTF-16 diagnostic strings in `APEXtoDS.exe`, with byte offsets in the hashed file:

| Offset | Embedded evidence | Implication |
| --- | --- | --- |
| `0x000e0c38` | `创建虚拟 DualSense(进程内 libVIIPER)` | The app creates an in-process virtual DualSense backend. |
| `0x000e1484`, `0x000e14d8`, `0x000e15c2` | `抽取输出不是 1 kHz`, `FirDecimator`, `48:1 抽取` | The haptic path filters and decimates 48 kHz audio to 1 kHz. |
| `0x000e15d6`, `0x000e1660`, `0x000e16c6` | `环形缓冲`, `注册原始音频回调失败`, `触觉音频来源 = libVIIPER 设备内部` | It consumes raw audio inside the virtual device and buffers the converted waveform. |
| `0x000e1978` | `打开 APEX6 音频通道(此后 XInput 震动失效,由音频流独占马达)` | Stream mode takes motor ownership; ordinary rumble needs coordinated handling. |
| `0x000e1a88` | `启动音频流(8ms 节拍,握把与扳机共同输出)` | A timed writer sends the grip/trigger output stream. |
| `0x000e1f18` | `监听点已切换为 off` with the main path continuing on internal raw audio | Listening is an optional side path. |
| `0x000e2810`, `0x000e2820`, `0x000e2890` | Overflow drops, underrun silence, post-gain clipping counters | Buffer age, starvation and clipping are intentional diagnostics. |

The supported architecture is game -> composite virtual DualSense -> raw PCM callback -> channel selection/FIR decimation/ring buffer -> 8 ms vendor HID output -> physical APEX motors. Eight 1 kHz samples per grip per output block follows from that cadence and independently matches OpenFlydigi's protocol implementation. This is a resampled waveform relay; it does not preserve all 48 kHz samples or establish identical DualSense actuator response. Eight milliseconds is a packet cadence, not a measured end-to-end latency.

The executable also imports WASAPI/COM functionality and contains speaker playback, format-probe and optional monitor paths. Those do not establish desktop audio loopback as the haptic source. Windows still renders game audio to the virtual device; the app receives it inside the USB backend rather than recapturing the desktop mix. The manual and diagnostic strings describe separate ordinary-HID-rumble and native-trigger handling, independent grip/trigger gains, trigger-press gating and right/native priority. Exact FIR coefficients, buffer capacity, mixing formulas and native-trigger translation cannot be recovered from these strings alone.

Physical input uses XInput plus private HID/EF reports for motion and extra buttons. Diagnostic strings show reply routing, stale-EF handling, partial-start rollback and restoration of the original EF state. APEXtoDS also describes targeted physical-device reconnect during isolation. These are evidence about its own implementation, not a reason to replace Studio's timestamped SDL event seam or reproduce device resets automatically.

### Implemented Studio adaptation and remaining acceptance

| Area | Pinned reuse, adaptation and remaining work |
| --- | --- |
| Virtual DualSense | Imported FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be` `crates/usbip` and `crates/virtual/src/composite_device.rs`. `attach_existing` supplies an original-PCM callback and requires an existing USB/IP host controller. `crates/engine/src/dualsense.rs` owns attachment, readiness and virtual-device identity protection. No automatic driver setup or global stale-device sweep. |
| Original audio | `crates/usbip/src/audio.rs` compacts validated ISO packet ranges, emits discontinuities and rejects queued packets from former stream epochs. `crates/engine/src/haptics.rs::Bus` accepts PCM with a nonblocking callback, bounded storage and session epochs, separately from scalar `FeedbackFrame`. |
| Waveform conversion | `crates/engine/src/haptics/dsp.rs` ports OpenFlydigi `9ab15b4b8a75e1d43904909525da8729e9a9b53e` `flydigi/waveform.py::StereoResampler`: 769-tap Blackman-windowed low-pass, 350 Hz cutoff, channels 3/4, 48:1 decimation and 1 kHz stereo. Coefficients are not claimed to match APEXtoDS. Gain, clipping, sample age and 8 ms packets are handled by Studio's output worker. |
| APEX transport | `haptics/{protocol,transport,apex}.rs` ports MIT `flydigi/gpa6.py::{Protocol.grip_stream,Protocol.restore_motors,waveform}`. HID descriptors, model/capability, UID, profile slot and restorable RAM modes are validated before volatile `0x53` mode writes; `0x57` carries eight samples. The separate selected-path HID handle uses the same pinned SDL DLL. Shared access and reply behavior with SDL's existing reader still require physical Windows validation. |
| Motor ownership | One worker owns all motor commands in stream mode; ordinary rumble is mixed as 80/160 Hz carriers following MIT `flydigi/ds5_apex6.py::Feedback`. Setup disables trigger modes and enables grip streaming; exit checks UID, disables streaming, rereads RAM and attempts to restore all four modes. Partial setup rolls back. Firmware commands lack acknowledgments, and OpenFlydigi reports mode-1 restore rejection: successful software writes do not prove physical restoration. Native-trigger effects are deferred. |
| Session/UI | DualSense target, default-off APEX toggle, gain and counters are exposed in the normal profile UI. Capture/pause/navigation discard audio; F12/stop/switch/fault join the worker and attempt restoration. Reconnect retains UID and rejects a different pad behind the receiver. USB serial ancestry protects the owned virtual controller. Input processing retains the SDL per-sample clocks/FIFO. Virtual speaker forwarding is deferred; the UI tells users to keep normal game sound on speakers/headphones. |

Native DualSense audio reception and buffering can serve other output adapters. The APEX mode commands, packet format, capability checks and restoration are device-family-specific. A physical DualSense output adapter would be separate work; the pinned `devices/src/dualsense_haptic.rs` currently synthesizes audio from amplitude/frequency and does not already expose a raw-PCM relay.

Offline PCM fixtures and mock HID/USB/IP tests cover ISO padding removal/reset epochs, left/right separation, exact output sample count and chunk continuity, passband/alias filtering, bounded queues/stale silence, ordinary-rumble mixing, worker cancellation, partial setup rollback and replacement-UID rejection. Automated checks keep physical backends disabled. The user still needs to validate wired and receiver operation, coexistence with motion input, game feedback, latency and restoration of ordinary rumble and trigger modes on the exact firmware. OpenFlydigi's documented mode-restore rejection makes cleanup a concrete acceptance item.

Earlier feasibility verification passed seven isolated FlexInput audio tests, one ISO PCM-callback test and 21 OpenFlydigi feedback tests using its mock controller. Those upstream tests do not prove the missing Studio adapters or continuous PCM across ISO padding. The subsequent Studio implementation adds 16 passing offline tests across native haptics, profile/layer compatibility, USB audio and Sony feedback, plus the existing headless regression coverage. Two pre-existing failures (`releasing_a_chord_modifier_does_not_scroll_the_still_held_single_binding` and `full_native_automap_preserves_buttons_trigger_and_stick_axes`) reproduce unchanged on baseline `7c18b6f`; they are not counted as passing. The final host lifecycle suite passes 38 tests; the web build, translation/native-default checks, 168-file resource verification and delayed shared-SDL link check pass. IPC passes five synthetic-input/lifecycle tests; the empty-lease guardian test is blocked by the already running installed Studio holding the output mutex, and the physical test stays skipped. The desktop development executable embeds the new web assets. No driver, HidHide rule or physical device was changed during validation. Physical Windows validation remains pending.

### 0.18.0 initial physical feedback and release scope

On 2026-11-15 the user reported feeling audio haptics and then seeing an error after unplugging or changing the connection/configuration. The exported snapshot records 9,572,160 received 48 kHz PCM frames (199.42 seconds of audio), 43,423 waveform writes, zero recorded dropped frames and 18 clipped output samples. Its final error is `APEX identity heartbeat timed out`, with mapping stopped. This confirms initial reception/output plus user-observed grip response; it does not establish all games, firmware, channels, restoration or uninterrupted long-session stability. No private diagnostic file, device identifier or profile identifier is included in the repository.

The user requested publication with subsequent changes driven by user feedback. Keep native haptics opt-in and experimental. Disclose that when the haptic worker detects lost identity replies before the SDL disconnect path, it faults the session instead of entering the original input reconnect flow. Users must restart mapping after reconnection. Native-trigger translation, virtual-speaker forwarding and this recovery refinement remain deferred.

## Flick hold-to-pause input

Pinned upstream: FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, `crates/engine/src/eval/modules/rws.rs::{rws_stick_uses,compute_rws,reset_flick}`. The native third-input gate already governs Flick and companion stick aim, while the Studio adapter owns the independent gesture graph and queued virtual-stick angle budget. The missing interface is a saved inverse hold input alongside Studio's existing `enable_input`, not a Flick algorithm.

Studio adds optional `gyro.motion.flick.pause_input` (default `None`) to validation, the settings picker/search and layer inheritance. `Engine::flick_active` requires the existing enable conditions and an unpressed pause input; enable and pause are mutually exclusive, with the picker clearing the other field on selection and backend validation rejecting any profile that sets both. The existing inactive lifecycle clears the native graph and owed angles immediately and returns the original stick to ordinary mappings, leaving the independent gyro gate unchanged. Pausing with the Flick stick beyond its engage threshold reuses the snapshot/recenter guard so releasing pause cannot create a new turn from an already-held stick. Sensor clocks and ordered input edges are unchanged. No additional vendor change or hash update is required. IPC protocol 18 keeps an older strict profile parser from receiving the new field.

## Ordinary stick-mouse speed range and units

Pinned upstream: FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, `crates/engine/src/eval/compute.rs` (`module.vec_response_curve`) and `crates/engine/src/eval/modules/rws.rs::compute_rws`. Studio's existing `stick_mouse_graph` converts the legacy exponent to native response points and supplies `scale = stick_mouse.speed / BUS_GYRO_DPS`; upstream integrates `rate * dt * scale` into mouse counts. This path already produces the configured counts per second at full deflection, independently of the output rate or gyro sensitivity.

The Studio picker previously capped `stick_mouse.speed` at 4000 although profile validation already allowed 10000. The UI now exposes that existing upper bound, labels it in counts/s, and explains that a larger response exponent slows partial pushes. Existing saved values and defaults are retained. Regression checks run the original input/curve/RWS path and scheduled dispatcher into a mock sink at multiple rates, including fractional-count accumulation. No new motion algorithm or vendor change is introduced.


## Stateful mappings and layer switches (protocol 20)

Pinned upstream: FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be` (v0.16.9), `crates/engine/src/eval/compute.rs` (`module.switch`) and `crates/engine/src/eval/activation.rs` (`PressGate`, native press recognition/turbo and `OutputHoldBack`). The JSM bind interpreter has its own toggle modifier, but using it would require a second binding interpreter beside Studio's existing native gate path. The existing switch node is the smaller reusable interface.

Vendor adaptation: expose a small `SwitchLatch` wrapper in activation.rs that invokes the unchanged module.switch evaluator only when its input changes. Add read-only native gate arbitration reasons and an activation serial to distinguish newly recognized gestures whose timed pulses overlap. Recognition, switch and turbo algorithms remain upstream; original upstream hashes and license notices are retained. No changes to compute.rs, SDL, clocks or sensor sampling are needed. The current activation.rs hash is updated in the manifest after documenting this interface change.

Studio owns optional action/digital-gamepad `toggle` (false by default), layer `activation_mode` (hold by default), optional layer `exit_input` and base `layer_reset_input`. Latched turbo is applied after recognized activation and chord hold-back, using another native PressGate, so turbo pulses cannot repeatedly flip the latch. Wheel outputs remain pulses unless repeat_ms is set. A winning chord cancels the consumed single binding's latch. Unchanged bindings retain state across layer-setting changes; removed/changed mappings release their outputs. Layer order, whole-input action replacement and base geometry/hysteresis are preserved. Close/reset inputs do not consume unrelated action bindings.

Lifecycle adaptation clears latches on stop/fault/disconnect, profile replacement, input resync and capture. Snapshots seed toggle inputs without creating an activation; a held activation must release before rearming. A global layer reset closes hold and toggle layers until their held activation inputs release. The chord full-release adapter now clears blocked state on the release edge itself, so consecutive FIFO release/repress edges no longer depend on an intervening idle tick.

The UI remains game/action based: common trigger fields expose output holding, layer management exposes switching and conditional priority-conflict previews. Mapping status is a bounded snapshot of the currently resolved keyboard/mouse and digital-pad bindings, built only at status publication cadence; it reports native waiting/claim states and active/latched state. It is not a lossless event trace; brief states between UI updates may be missed. Layer-disabled actions are explained by the separate static override preview. Protocol 20 prevents an older strict profile parser from accepting the new fields.

Local publication now runs the pure mapping and mocked host lifecycle regressions before packaging. Tests never open controllers, emit desktop input, alter HidHide or install drivers.


Validation: 151 pure core integration checks (bindings, activators, layers/state, engine/output, JSM import, motion, touchpad and swipes) and 34 mocked runtime checks pass. The previous native-automap failure was a stale expected PadState: full trigger travel already set both digital trigger flags in the pinned Studio adapter; the assertion now includes those flags and verifies release, without changing runtime trigger routing. Three pure UI configuration checks cover conditional/canonical layer overrides and persistence. Headless browser checks cover toggle/turbo editing, layer toggle/exit/reset recording and save, mapping-status profile isolation, and Chinese/English layouts; the existing input-listener suite also passes. Web build, desktop cargo check and vendor integrity checks pass. Validation uses only synthetic devices and mock sinks; real-device/game testing remains with the user.

## Controller mapping detail view

Pinned upstream remains FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`: `crates/engine/src/eval/activation.rs` supplies the existing trigger/hold behavior and `crates/engine/src/eval/compute.rs` supplies the switch evaluator. The detail view only presents their configured values and adds no runtime mapping, filtering or input/output algorithm. No vendor source or hash changes are needed for this view.

Studio's `src/studio/controller-mapping-overview.ts` reuses `src/layers.ts::editingProfile` and the shared `src/virtual-gamepad-layout.json`. Its read-only draft projection follows the canonical whole-input replacement in Studio's `crates/engine/src/layers.rs::resolve`, preserving original action names and source indexes for editing. The missing UI contract is a preview of an unsaved draft with base plus the selected editing layer, including inheritance provenance; a live engine snapshot cannot represent that draft. This projection never feeds runtime configuration back into the engine. Null virtual bindings use the standard layout as in Studio's `crates/engine/src/gamepad_bindings.rs::standard_bindings`; editing or deleting one such row materializes the complete default list so other outputs remain present. Explicit empty lists remain empty.

The dialog reuses the existing controller SVG and editor flows, and measures connecting-line geometry only on layout changes, not on each input sample. Pure projection checks cover canonical chords, layer replacement/disable, provenance, original names/indexes, default/empty virtual layouts and motion settings. Mocked headless browser checks cover visible action names/outputs, editor navigation, inherited actions, default-layout editing, long names, empty profiles and Chinese/English responsive layouts; browsing alone causes no save, capture or mapping-start calls. Physical devices and desktop output remain disabled during validation.

## Component removal

At FlexInput commit `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, Studio uses `crates/hidmaestro/src/deploy.rs::uninstall_driver` to remove the main and XInput packages, verify the DriverStore and retire the associated signing trust. The authenticated Studio helper holds the output lease and checks `claims::other_live_owner`, per-index legacy owners and active HIDMaestro nodes before removal. The desktop serializes maintenance with mapping and completes any outstanding automatic HidHide recovery before removing its driver.

HidHide and ViGEmBus use the current and legacy upgrade codes from their official installer projects. Studio resolves the installed machine product through Windows Installer and runs its registered uninstall with automatic restart suppressed. Multiple registrations or a driver without a matching MSI entry lead to Windows Installed apps. USB/IP uses its official Inno Setup registration, driver services and existing host-controller probe, with removal through Installed apps. [HidHide setup](https://github.com/nefarius/HidHide/blob/v1.5.230.0/Setup/HidHide.aip) · [ViGEmBus setup](https://github.com/nefarius/ViGEmBus/blob/v1.22.0/setup/ViGEmBus.aip) · [Windows Installer product lookup](https://learn.microsoft.com/en-us/windows/win32/api/msi/nf-msi-msienumrelatedproductsw) · [usbip-win2 setup](https://github.com/vadimgrn/usbip-win2/blob/master/userspace/innosetup/setup.iss) · [usbip-win2 removal](https://github.com/vadimgrn/usbip-win2#uninstalling-usbip)

After a driver package is unregistered, Windows can keep its kernel service running until the next restart. Studio reports a pending restart when the native service query returns `ERROR_SERVICE_MARKED_FOR_DELETE` or the service has the `DeleteFlag` DWORD set to `1`. This takes precedence over a still-readable HidHide interface or a cached hiding session. [Windows service deletion lifecycle](https://learn.microsoft.com/en-us/windows/win32/api/winsvc/nf-winsvc-deleteservice)

## First-use component setup guidance

Pinned upstream remains FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`. Component detection reuses `crates/hidmaestro/src/install.rs::driver_state` through Studio's existing status adapter. USB/IP readiness exposes the existing `crates/usbip/src/vhci.rs::is_available` as `motion_core::dualsense::host_controller_available`; this only lists the host-controller interface through CfgMgr32 and does not open, attach or install a device. No vendor source, original hash, license notice or SDL runtime changes are needed.

The missing application contract was a startup check and visible installation path: previously components were checked only after entering Settings. `src/component-setup.ts` explains the current draft's requirements using the same backend/target choices as `crates/host/src/runtime.rs::probe_output`, plus the existing auto-hide setting. HIDMaestro remains required for its selected keyboard/mouse backend; ViGEmBus applies to ViGEm Xbox/DS4, and DualSense uses USB/IP independently of that choice. HidHide guidance uses native driver health, independently of optional CLI tools and pre-existing engine allow/cloak rules, which remain owned by the mapping lifecycle.

Studio adds one read-only startup request, de-duplicated with explicit/settings refreshes, outside the input polling path. A first-use dialog, persistent header notice and quick-start step explain only required components and reuse the existing `install_component` command, installer verification and explicit Windows consent. USB/IP uses an allowlisted official-project link; there is no automatic installation or attachment. Known missing/broken prerequisites redirect an explicit output start into setup; unknown/stopped states retain the native readiness check as the authority, and input observation stays available. Installation never starts mapping automatically. Cancel/failure results remain visible; a reported restart requirement is retained for the current app session, permits the remaining installers and prevents starting output until restart. Native checks still apply after reopening the app.

Validation uses pure requirement/status tests and headless mocked IPC for startup/skip/reopen, installation success/cancel/failure/retry, required-only selection, USB/IP instructions, restart guidance, observation and Chinese/English layouts. Automated checks do not call installers, acquire controllers, create output devices or change HidHide rules.

The HidHide audit found that the former component status path invoked `HidHideCLI`, while automatic mapping already used the native driver. CLI availability is not a valid automatic-hiding prerequisite. The pinned official HidHide 1.5.230.0 `HidHideCLI/src/FilterDriverProxy.cpp` also immediately maintains its own whitelist entry during construction, so query flags do not make that process a strictly read-only probe. The driver's control handle is exclusive, and long CLI device enumeration could contend with the running lease. See [pinned CLI implementation](https://github.com/nefarius/HidHide/blob/v1.5.230.0/HidHideCLI/src/FilterDriverProxy.cpp) and [official control-device contract](https://docs.nefarius.at/projects/HidHide/API-Documentation/#control-device).

The HidHide repair action uses FlexInput commit `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, `crates/hidmaestro/src/hidhide.rs::{open_checked,checked_state,set_whitelist}`, through Studio's shared native driver adapter and named lease mutex. The desktop serializes repair with mapping, uses the existing session recovery command for pending automatic rules, and verifies the installed engine file before adding and confirming its NT image path. It then refreshes the controller list when the engine is idle. The bundled HidHide setup runs driver installation and class registration during a fresh install. A machine registration with a missing service is reported through the existing component maintenance guidance. [Pinned HidHide installer](https://github.com/nefarius/HidHide/blob/v1.5.230.0/Setup/HidHide.aip#L281-L296)

`crates/engine/src/visibility/control.rs` now exposes the already adapted FlexInput `crates/hidmaestro/src/hidhide.rs::{open_checked,checked_state}` at commit `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`. The existing Studio lease mutex and checked-state conversion move into this shared adapter; hiding policy, ownership and rollback remain unchanged. The component probe takes that same mutex without waiting, sends only native GET requests and closes the handle before optional SetupAPI enumeration or executable-path conversion. An active/recovering lease therefore prevents any competing probe handle, even across a start/stop race. During mapping, the desktop status command uses the existing session snapshot instead. Missing service, stopped driver, busy control, access denial, invalid configuration and read errors remain distinct, with one health result shared by Settings and the setup guide. Optional manual rules still use their existing explicit CLI flow; their old system/CLI integration test is now ignored by default, because it can write the CLI's own allow-list entry. Normal automated tests use mock gates, driver states and session snapshots only.

The setup guide adds a single sequential install action using the existing verified installers; it rechecks each item before installing, stops on cancellation/failure, skips newly installed components and refreshes status afterward. The original HidHide 1.5.230.0 `Setup/HidHide.aip` and ViGEmBus 1.22.0 `setup/ViGEmBus.aip` both use Advanced Installer. Their documented `/exenoui /qn /norestart` parameters suppress the wizard while preserving explicit Windows elevation and restart reporting; `/L*V` records a component-specific log in Studio's data directory. Installer bytes, signatures, license notices and manifest hashes are unchanged. Sources: [HidHide installer project](https://github.com/nefarius/HidHide/blob/v1.5.230.0/Setup/HidHide.aip), [ViGEm installer project](https://github.com/nefarius/ViGEmBus/blob/v1.22.0/setup/ViGEmBus.aip), [Advanced Installer parameters](https://docs.advancedinstaller.com/exe-setup-file.html#command-line-switches-order). Unattended driver installation itself remains a user-performed Windows acceptance check.

## ViGEm DS4 sensor passthrough

This route reuses the calibrated, timestamped SDL sensor event path at FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be` and the reserved `DS4ReportEx` / `DS4ExSubmit` layout in `crates/virtual/src/windows.rs`, exposed through Studio's derived `crates/virtual/src/native_gamepads.rs`. The gap was a live extended submission accepting timed sensor values. The same ViGEm IOCTL accepts the packed 71-byte request for the 63-byte DS4 payload. Its sensor units and axis signs invert the receiving Sony calibration and FlexInput canonical basis, using the bundled ViGEmBus 1.22.0 calibration feature report and the pinned Sony HID encoding conventions. Timing is derived from the selected input clock with DS4's wrapping 16-bit counter. Report resubmissions retain their sample timestamp. [Official client](https://github.com/nefarius/ViGEmClient/blob/master/src/ViGEmClient.cpp#L1017-L1074) · [ViGEmBus calibration reply](https://github.com/nefarius/ViGEmBus/blob/v1.22.0/sys/Ds4Pdo.cpp#L492-L504) · [ViGEmBus report submission](https://github.com/nefarius/ViGEmBus/blob/v1.22.0/sys/Ds4Pdo.cpp#L1119-L1148) · [SDL PS4 sensor decoding](https://github.com/libsdl-org/SDL/blob/main/src/joystick/hidapi/SDL_hidapi_ps4.c#L1070-L1093).

Studio extends its output DTO with a separate calibrated six-axis sample, translates the profile choice `gyro.output = "ds4_imu"` to that route, and checks the selected backend and physical sensor capabilities. Each valid gyro event uses the most recent fresh acceleration sample and is submitted from the existing FIFO, outside analog-state coalescing. ViGEm's existing nonfatal 259 handling retains the latest report for the next output slot. Pausing, stopping, switching away and stale data stage an extended clearing report, with a zero calibrated angular velocity and the last valid gravity direction. If the target remains connected, retries continue until clearing succeeds. The ordinary DS4 submission preserves the low byte of the cached sensor timestamp because the driver copies the basic report's tail padding. No driver binary, original source hash or license is changed. The derived file's current hash and patch description record the change. IPC protocol 22 guards profiles that select the new enum.

The direct report uses Studio's existing gyro activation and pause bindings. Optional profile settings under `gyro.ds4_imu_filter` apply the existing Rhai `RawGyro` stage, FlexInput's calibrated radial `gyro_dz_ease` gate in `crates/engine/src/eval/device_cal.rs` at `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, and the Studio aiming EMA coefficient over the three sensor axes. This adapter keeps physical angular velocity in degrees per second and leaves the calibrated acceleration and original sample timestamp intact. The mouse and stick aim projection, sensitivity, and two-dimensional script stages are outside the DS4 filter path. Filter history resets on activation transitions, stale samples, and changes to the direct filter settings. IPC protocol 23 carries the optional profile field. Existing profiles default to unfiltered passthrough.

## Known game right-stick response curves

The same game response can linearize a physical stick routed to the virtual right stick. In that mode the physical deflection requests a linear fraction of full camera rate. The existing `Pad::tick_with_response` adds gyro and Flick, then performs one inverse lookup. Ordinary mapped reports use that same inverse when the native mixer is idle or aimed at the mouse. This option defaults off.

The Studio editor stores cubic handles separately from the existing point table and built-in settings. Straight segments convert exactly. On first use, a non-linear acceleration preset seeds editable anchors from the existing native sensitivity preview, and a game segment with an exponent seeds its handles from interior samples. Adding an anchor to an existing cubic uses de Casteljau subdivision. Stick mouse builds a bounded, adaptive point table for FlexInput's `module.vec_response_curve`, with at most 256 points covering all the saved anchors.

FlexInput `eval/curves.rs::sample_curve` at `c69f53ad3bca4ed34ef5f2d63509addaa7c767be` supports linear segments with an optional quadratic bias. Studio's `bezier.rs` supplies two independently positioned cubic handles per segment and a bounded forward/inverse solver. Game response requires monotone speed. Acceleration, motion actions and stick mouse use forward sampling and can decrease. The stick mouse adapter builds the native vector-response point table when the profile is configured. The vendor change in `crates/engine/src/eval/modules/jsm/aim.rs` adds an optional gain callback at the existing sensitivity calculation. It receives post-filter, post-angle-snap speed on each timestamped sample. Existing native callers use their original gain. IPC protocol 30 carries these opt-in profile settings.

Motion Studio uses FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`'s `crates/engine/src/eval/modules/jsm/pad.rs` to combine managed stick travel, gyro and Flick in camera degrees per second. The upstream mixer models the game with a single exponent and inner/outer deadzones. Its headless `Pad::tick_with_response` adapter accepts an optional forward/inverse radial response for each virtual stick. The ordinary `Pad::tick` entry retains the upstream exponent, low-speed threshold and idle parking.

Studio stores known full-travel game response points in the game profile. `crates/engine/src/stick_response.rs` selects the interval, applies its optional local exponent and uses the pinned `eval/curves.rs::sample_curve` for interpolation. The desktop graph uses the same evaluator. Equal speeds describe deadzones or plateaus. Positive demand at a plateau uses the first travel reaching that speed, and zero demand returns to center. With a custom curve, the point data includes both deadzones. Curve compensation runs once inside the native rate mixer and uses its original saturation and output clock.

Protocol 41 supersedes the manual landmark timing previously used for game-curve measurement in protocol 32. See the in-game curve calibration section above.

For a segment from `(x0, y0)` to `(x1, y1)`, the game speed is `y0 + (y1 - y0) * ((x - x0) / (x1 - x0))^p`. The optional third number at the starting point supplies `p` (default 1). Both coordinates are normalized in TOML. The editor accepts percentages and normalized tables. For dragging, it caches native preview samples for each distinct exponent and rescales those drawing coordinates between the handles. It commits the points to the profile draft on release. IPC protocol 28 checks compatibility with the strict profile parser in the engine process. The profile and its layers carry this optional setting through the existing save and share paths.

```toml
[gyro.right_stick_curve]
enabled = true
points = [[0, 0], [0.10, 0, 2], [0.50, 0.20], [0.90, 1], [1, 1]]
```

## Editing motion and stick response on the graph

At FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, `crates/engine/src/eval/curves.rs::sample_curve` evaluates Studio motion-action and custom acceleration control points. The editor draws the native piecewise-linear segments and constant tails, permits descending outputs and preserves the order of the inputs at f32 precision.

Stick mouse uses the same revision's `module.vec_response_curve` in `eval/compute.rs` followed by `processing.rws`. The optional `stick_mouse.response_points` profile array supplies the radial node with 2–32 normalized points, anchored at center and full speed. Existing exponent profiles use their original 129-sample native table. The editor displays that table and selects editable knots from it. The first deliberate point edit writes a piecewise table to the draft. Restoring the exponent removes the optional override, including through the existing layer clear operation. IPC protocol 29 distinguishes engines that accept this field.

Markers on parametric graphs edit the corresponding sensitivity, smoothing, cutoff, snap, brake and Flick timing settings. The plotted samples come from the existing headless previews of `eval/modules/jsm/{aim,cc,knobs}.rs` and `eval/curves.rs::flick_release_progress`. The Flick graph scales the native progress samples to the configured half-turn duration. Pointer moves preview locally and only release writes the profile draft.
### HIDMaestro relative mouse delivery

Studio uses FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, `crates/hidmaestro/src/shm.rs` (`InputSection` and `DeliveryAck`). The single input slot needs delivery ordering for relative mouse reports. The direct path compares the delivered and submitted sequences using the SDK's wraparound rule. When the slot is occupied, motion goes to Studio's ordered queue and only the output worker waits for the previous ACK. Idle zero reports follow the same rule. Emergency release can supersede pending motion.

### Physical DualSense feedback

FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`: extend `virtual/src/composite_device.rs::poll_outputs` to expose the latest valid raw effect block per side in the current poll. Studio forwards those native blocks using the selected open SDL handle, preserving per-zone data. The existing USB/IP PCM callback supplies the unmodified four-channel stream. Reuse the upstream device container lookup from `devices/src/devnode.rs` to identify the matching physical WASAPI endpoint; a bounded playback worker routes the front pair when the USB speaker is enabled and the rear pair when native grip feedback is enabled. USB native grips require a matching four-channel endpoint. The native mode forwards trigger effects on either transport and takes priority over ordinary rumble, including layer overrides. The upstream `dualsense_haptic` renderer synthesizes grip waveforms and does not take speaker PCM. Feedback is optional, and suspended or disconnected sessions release owned effects.

Physical DualSense/Edge grip fallback uses pinned FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, `core/src/haptic_pcm.rs::HapticConverter`, via the existing USB/IP PCM callback. An amplitude-only accessor exposes both existing channel envelopes without running pitch detection on the mapping thread. Studio sends these amplitudes to the selected SDL rumble output independently of HID command freshness and clears the envelope on suspension, discontinuity or 50 ms without PCM. The USB speaker can consume the same callback.

The opt-in Bluetooth grip route reuses that USB/IP PCM callback, the selected SDL HID interface, the bounded haptic worker and the existing stereo FIR resampler at 3 kHz. Pinned FlexInput only provides native DualSense grip playback over USB. The local change to `crates/devices/src/gyro.rs` exposes its original DualSense Bluetooth CRC function. The Studio transport implements the 142-byte single-frame waveform layout from [DS5Dongle audio.cpp at 37fe79b](https://github.com/awalol/DS5Dongle/blob/37fe79b66acab55327a773b5bc751170ad218830/src/audio.cpp). Trigger and light commands continue on their SDL gamepad handle.

The Bluetooth speaker route reuses the same FlexInput c69f53ad3bca4ed34ef5f2d63509addaa7c767be USB/IP four-channel PCM sink, SDL HID handle, pacing and checksum. The pinned modules have no Bluetooth speaker encoder. Studio adapts the single-frame speaker/grip report from [DS5Dongle audio_send_single](https://github.com/awalol/DS5Dongle/blob/5ecd384bff9e411a633fb8a93793be1ef8c44dad/src/audio.cpp#L111) using stereo constant-bitrate libopus and the existing waveform worker. Every 512 front-channel frames produce 480 encoder samples per channel alongside 32 grip samples. The speaker path runs independently of haptic gain.

Native DualSense grip mode uses the same pinned FlexInput composite_device.rs poll at c69f53ad3bca4ed34ef5f2d63509addaa7c767be. SonyFeedback retains its normalized rumble pins for generic devices. The composite adapter also exposes ordered native grip commands including the legacy and improved emulation flags and raw actuator amplitudes. The selected physical DualSense relay preserves these bits in its trigger and light updates and gates only rear-channel PCM while compatibility mode is active.

DualSense speaker diagnostics use the same pinned FlexInput USB/IP SET_REPORT queue (device.rs) and composite_device.rs. The composite adapter recognizes only the audio feature 0x80 speaker selection and WAVEOUT_CTRL state, as used by [DualSense Tester](https://github.com/daidr/dualsense-tester/blob/5bc7ecee9f9bd09c7a562b5f0f2cbc0c35c710f9/src/utils/dualsense/ds.util.ts#L673). Studio sends the corresponding fixed commands to the selected physical pad on a separate HID worker, stopping the tone on release or teardown. The FlexInput gyro.rs CRC routine supplies the Bluetooth SET_FEATURE prefix 0x53. File playback continues through the four-channel virtual audio endpoint.

Virtual DualSense touch forwarding uses the two SDL finger slots, the existing FlexInput hidmaestro PinState and its Sony touch encoder at c69f53ad3bca4ed34ef5f2d63509addaa7c767be. Studio's FlexVirtualSink passes complete dispatcher PadState snapshots through to the transport before native encoding. Its generic VirtualDevice pins still support individual graph writes. In touch passthrough mode Studio routes contacts and the mechanical click to the virtual device while suppressing touch actions and cursor gestures. Each submitted input change advances the composite HID report sequence independently of IMU mode. Idle ticks repeat the last report without displacing contact transitions. The composite adapter assigns a 7-bit tracking ID at touch-down, preserves it across moves and releases, and reports USB data/power on its virtual USB interface. The usbip device's existing bounded FIFO preserves pending touch reports when ordinary or idle reports follow. The selected Sony controller's SDL Misc1 uses the existing btn_mute encoder pin. Native IMU samples retain their own timestamps.

Protocol comparison: [OpenDS USB input conversion](https://github.com/Jac0b-Shi/OpenDS/blob/1fcd74c08b9a17a9c38dbc2f82e6cc69331e7a8a/src/report.rs#L185). OpenDS translates the native Bluetooth input payload as a whole. Studio builds the virtual report after applying the user's bindings and sensor processing. OpenDS source is a reference only. Physical microphone audio capture, accessory jack routing, and full device feature-report parity are outside the implemented bridge today.

The APEX worker uses the selected slot returned by the same validated motor-map read that precedes grip setup. Its read-only GPA6 queries follow OpenFlydigi 9ab15b4b8a75e1d43904909525da8729e9a9b53e (flydigi/gpa6.py, Protocol.ask and Protocol.motor_map): 600 ms for identification and 1500 ms per slot/RAM query. Studio retains its cancellable worker, asynchronous streaming heartbeat, UID verification, and per-chunk slot checks. A failed motor-map read identifies setup versus restoration and counts unrelated input reports received during the wait.

## HIDMaestro maintenance with missing OEM INF files

FlexInput c69f53ad3bca4ed34ef5f2d63509addaa7c767be, crates/hidmaestro/src/install.rs and deploy.rs. Studio keeps the elevated output lease, device ownership checks and upstream uninstall_driver for package removal and certificate retirement. When that fails, the helper checks Windows-published packages with PnPUtil because INF content scanning cannot resolve deleted OEM files. It validates the provider, original name and numeric OEM filename, rechecks before removal and retries upstream verification. Reinstallation requires a fresh missing state and uses the existing bundled installer. No vendor files changed.

## Physical controller groups for automatic hiding

FlexInput c69f53ad3bca4ed34ef5f2d63509addaa7c767be, crates/devices/src/devnode.rs (interface_instance_id, ancestors, xinput_devnodes, strings_property and container_of_instance) and crates/hidmaestro/src/hidhide.rs. Studio groups physical gaming nodes by device ancestry, persists an optional representative per input path and resolves it again in the host and helper. A logical slot is not evidence of device identity. Recheck saved choices when slots are reassigned. Shared receiver roots with unrelated inputs and ambiguous multiple gamepads are excluded. The existing lease, virtual output verification and journal still own rule changes.

The connection assistant uses the same FlexInput device queries at c69f53ad3bca4ed34ef5f2d63509addaa7c767be in crates/devices/src/devnode.rs and the GameInput container from crates/devices/src/sdl_raw.rs. Studio supplies the interface preview, rejects ambiguous automatic groups even on the sensor path and validates explicit selections against current ancestry in both processes. The existing HidHide lease supplies rule readback. Previewing does not open the driver. No upstream code changed for this feature.

## Screen-axis filtering

FlexInput c69f53ad3bca4ed34ef5f2d63509addaa7c767be, crates/engine/src/eval/modules/jsm/{cc,aim}.rs. Upstream exposes only paired controls. Add default-both axis masks at existing smoothing, One Euro, cutoff, snap and brake stages. Studio selects screen-script channels after projection. Keep original timing, projection, gain, blocking, Flick and raw IMU processing.

The direction editor names the motion to straighten. Horizontal priority keeps X and corrects Y, so it retains the stored `snap_axis = "vertical"`. Vertical priority keeps Y and corrects X. The preview samples `cc.rs::angle_snap` and applies Studio's `FilterAxis::select` to match the component selection in `aim.rs::gyro_sample` at the same revision. When pre-smoothing and One Euro target different axes, the editor enables only the stages for the chosen direction in the isolated single-axis preview. This requires no profile migration, live processing changes or vendor edits.

## Button-edge stabilization

FlexInput c69f53ad3bca4ed34ef5f2d63509addaa7c767be crates/devices/src/click_gate.rs: expose SampleClickGate as a thin entry point to the existing Gate::begin_hold and Gate::emit. The public ClickGates::apply consumes a polled pin map and cannot take separate timestamped edges and samples. Keep the native reference median, overlapping holds and release ramp. Studio supplies its validated hold/release durations directly (including longer Studio windows), with no lookahead, and handles trigger hysteresis, press/release selection and screen-axis strength blending. The estimator continues to observe unmodified physical samples.

Pre-smoothing switch: FlexInput c69f53ad3bca4ed34ef5f2d63509addaa7c767be crates/engine/src/eval/modules/jsm/aim.rs and cc.rs already bypass rolling and decay smoothing with zero window and threshold. Studio applies those zeros only to runtime settings and preview, preserving saved parameters and independent One Euro and button stabilization settings.

Mouse and virtual stick aiming use the same native ClickGate at every nonzero strength. At full strength the selected axes use the complete gated signal. The obsolete until_release flag is accepted on load and omitted on save.

## Physical stick response for virtual gamepads

FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, `crates/engine/src/eval/compute.rs::eval_pure` (`module.vec_response_curve`) and `crates/engine/src/eval/curves.rs::apply_curve` handle radial travel and directional projection. Studio resolves each virtual destination to its bound physical thumb, supplies preset or custom knots, and uses the existing `bezier::table` adapter for cubic handles the native module does not accept. The adapter caches each unchanged axis pair to avoid evaluating the same vector on every IMU report. Linear mode bypasses processing to preserve the original signed axes. This runs after input calibration and stick rotation, before right-stick game compensation and motion mixing. Direction buttons, zones, stick mouse, and Flick keep their original inputs. No upstream source or hashes changed for this feature.

## Per-controller hiding preferences

FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, `crates/hidmaestro/src/hidhide.rs`
provides the native control client. Studio resolves the per-input preference and
legacy opt-outs in `Settings::hiding_for` before starting a manual or automatic
mapping session. The existing session journal owns temporary rules. Explicit
manual XInput selection uses the existing management API. No vendor changes.

## Independent Flick Stick output

Layer transitions reuse FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`,
`crates/engine/src/eval/device_cal.rs` and `crates/engine/src/eval/modules/jsm/aim.rs::Aim::reset_sticks`.
Studio owns the layer lifecycle. It compares the selected stick's effective
calibration, deadzone shape and shared rebound settings and rechecks activation
after refreshing input. Unrelated input edits preserve the native gesture and
queued samples. No vendor changes.

FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, `crates/engine/src/eval/modules/jsm/aim.rs::Aim::tick_sampled` computes stick mouse displacement in `cam` but drops it from `Aimed.mouse` when the gyro destination is a stick. Expose that existing vector as `Aimed.stick_mouse` before the compatibility gate. The original combined output and timing are unchanged. Studio consumes this vector only for a mouse gesture paired with right-stick gyro. It supplies separate `gyro_dest` and `flick_dest` to the existing `jsm/pad.rs` mixer and uses the original native flick, rotation, and stick aim math. The profile defaults to following gyro output. The new destination key is distinct from the retired output key to avoid reactivating legacy overrides.

DualSense Bluetooth feedback pacing reuses FlexInput c69f53ad3bca4ed34ef5f2d63509addaa7c767be `crates/virtual/src/composite_device.rs` (ordered grip commands and per-side trigger updates). The virtual device has no physical transport pacing. Studio's `crates/engine/src/dualsense_relay.rs` folds the last Bluetooth grip command into a pending control write and limits redundant standalone sustained motor refreshes to one per 16 ms. Mode, amplitude and stop transitions remain immediate. USB and raw SDL input are unchanged. The interval is a tuning choice pending physical latency measurements.

At FlexInput c69f53ad3bca4ed34ef5f2d63509addaa7c767be, `crates/usbip/src/device.rs` tracks only overflow at the Studio sensor seam. Timestamp queued reports with Instant and expose depth, peak depth and peak wait until interrupt-IN dequeue via `crates/usbip/src/lib.rs` and `crates/virtual/src/composite_device.rs`. Statistics use a nonblocking snapshot and reset on USB disconnect. No capacity, scheduling, report or ordering changes. Studio separately measures synchronous gamepad writes and SDL host timestamp gaps. Neither measures game consumption.

FlexInput c69f53ad3bca4ed34ef5f2d63509addaa7c767be `crates/devices/src/sdl_backend.rs` sends both SDL motors on each individual pin. Extract its unchanged signal conversion and let `crates/devices/src/sdl_raw.rs` stage the strong value for a complete Studio strong/weak pair. The weak pin performs the single original SDL write, including stops and keepalives. This avoids an intermediate mixed motor state on all SDL event connections. Single pins and LED handling retain the original path.

### Independent thumb sensitivity and vertical ratio

FlexInput c69f53ad3bca4ed34ef5f2d63509addaa7c767be, crates/engine/src/eval/compute.rs (module.vec_response_curve), eval/curves.rs (sample_curve), eval/modules/rws.rs and eval/modules/jsm/aim.rs. The radial curve has no per-source Y gain with an optional unit-radius endpoint across sinks. Studio scales physical thumb axes and supplies a three-point gain curve to sample_curve when preserving full travel. The midpoint is at half input or half output, whichever comes first. Apply after the analog response curve, on normalized stick-mouse displacement, or before continuous JSM aim. Flick geometry, gyro, zones and digital directions retain their original inputs. No vendor edits.

## DualSense waveform forwarding and vibration preview (IPC 38)

Pinned FlexInput revision `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`. No vendor changes or checksum updates in this adaptation.

- `crates/virtual/src/composite_device.rs::poll_outputs`, `take_grip_updates`, `take_trigger_updates`, `crates/virtual/src/sony_feedback.rs` and `crates/usbip/src/audio.rs` supply the ordered controls, feedback pins and four-channel PCM callback. The existing Sony HID relay keeps control bits independent of the PCM gain. `crates/core/src/haptic_pcm.rs::HapticConverter` and `crates/devices/src/dualsense_haptic.rs` provide envelope conversion and synthesis but do not implement the APEX stereo waveform packet transport.
- Studio reuses FlexInput's `crates/engine/src/hr_timer.rs::HrWaiter`, `crates/devices/src/gyro.rs::dualsense_bt_crc32` and selected shared SDL HID interface. Studio owns bounded queue pacing, startup reserve, drift correction, discontinuity handling and transport counters. The optional combined 547-byte Bluetooth report follows the wire layout in [BL618 audio.c](https://github.com/sqlCRT/ds5dongle-bl618-opensource/blob/f7e36e1fb13151a7e9d376fe2f74f29cca104185/src/audio.c) and [ds5_protocol.h](https://github.com/sqlCRT/ds5dongle-bl618-opensource/blob/f7e36e1fb13151a7e9d376fe2f74f29cca104185/src/ds5_protocol.h). The existing single-frame implementation remains the default. The paired mode holds one slot, advances a separate two-slot counter and discards pending audio on reset.
- The legacy stereo filter and APEX carrier approximation derive from OpenFlydigi `9ab15b4b8a75e1d43904909525da8729e9a9b53e` (`flydigi/waveform.py` and `ds5_apex6.py`). Studio adds shorter linear-phase filters, offline minimum-phase spectral factorization in `scripts/haptic-filters.mjs`, optional Bluetooth point sampling, independent envelope ducking and peak protection. APEX playback preserves the game’s left and right grip channels without hardware matching EQ or amplitude fitting. The packet format, device checks and motor restoration path are unchanged.
- At the same pinned commit, `crates/virtual/src/headless.rs::VirtualDevice::inject_rumble_ping` defaults to a no-op. Implementations in `crates/virtual/src/composite_device.rs` and `hidmaestro_device.rs` set ordinary rumble levels, with no timed multichannel PCM playback contract across backends. Studio feeds temporary levels through its existing `FeedbackRouter` and the selected FlexInput SDL output in `crates/devices/src/sdl_raw.rs`. For audio haptics, Studio’s `crates/engine/src/haptics/probe.rs` gates game audio for a bounded, explicitly requested effect and writes only the two grip channels to the same `flexinput_usbip::PcmSink` as game audio. Preview never updates a virtual device’s stored rumble state, writes profile settings, or reads the accelerometer.

## Independent SDL capture and scheduled mapping/output

Pinned FlexInput commit `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`. The desktop app calls `crates/devices/src/lib.rs::init_backends`, which wraps SDL in `OwnThread`. Studio's headless `SdlBackend::for_events` previously bypassed that wrapper. The desktop `OwnThread::poll` requests a sampled signal list and can fall back to a previous state with motion cleared after a short wait. This interface cannot transfer both IMU timestamps or multiple button edges in one poll.

- Restore `crates/devices/src/own_thread.rs` from that revision and factor its worker launch, priority and job channel into `spawn_worker`. Both the original wrapper and Studio's raw session use this bootstrap. Expose it in `crates/devices/src/headless.rs`. In `crates/devices/src/sdl_raw.rs`, time the existing SDL update, event flush and IMU watchdog separately without changing their order.
- Extract `crates/engine/src/thread.rs::EngineSync` to `crates/engine/src/engine_sync.rs` for both the full and headless entries. Expose the original kick wait through `crates/engine/src/headless.rs`. The owner publishes each completed poll. The consumer waits on that event or its own output deadline using `HrWaiter`. Add an output-only mode to the existing extraction in `crates/virtual/src/io_schedule.rs` from `crates/ui/src/app/threads.rs`. Keep the original deadline advance, rate-based slack and display-clock lead. The owner uses the same scheduler at the configured polling rate.
- Studio's `crates/host/src/runtime/capture.rs` constructs, polls and drops the SDL session on the owner thread. Device operations, including feedback and snapshots, stay there. Only the shared SDL clock is read on both threads. Setup commands can request a reply. Live mapping consumes completed FIFO batches without waiting for a device call. Each batch carries a pre-poll watermark, including empty polls, so input timers advance only after all earlier edges. Gyro and accelerometer samples retain both clocks. The consumer in `crates/host/src/runtime.rs` still bounds drain slices and advances continuous motion separately at output deadlines. It never integrates a previous gyro sample a second time.
- FlexInput's `crates/devices/src/sdl_backend.rs::DeviceBackend::send` supports rumble and LED pins, but has no raw DualSense control-report pin. Keep Studio's existing `crates/engine/src/dualsense_relay.rs` report builder and move the SDL gamepad lookup and effect write to the same owner as polling and close. Ordinary motor and LED requests coalesce independently. Native control reports retain ordering, with a bounded queue and a release path on shutdown. Audio and HID streaming keep their own original workers.
- Keep at most 4096 events or 1024 polls in the handoff. Overflow faults the session and releases output. A disconnect bypasses queued events. A capture stall over 100 ms or stale input causes a release and requests a fresh snapshot from a subsequent timely poll. A snapshot seeds held controls without manufacturing new presses. A full restart clears the FIFO at its snapshot boundary. A press-preserving profile change keeps the live stream. F12 releases output independently of SDL polling.
- The exported `stats.capture` records the peak queue and handoff delay, timeout and resync counts, and the three stages of the slowest poll. The historical `worst_output_interval.sdl_poll_us` and `output_long_with_slow_poll` fields count synchronous output-thread SDL work only and stay zero on this path. Use `capture_handoff_us` to identify slow handoff during a long output interval. A delayed physical report can still delay new input even when virtual output stays on schedule.

## SDL polling and virtual button diagnostics

FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be` initializes the exclusive event session in `crates/devices/src/sdl_backend.rs::ensure_init`. The filter in `crates/devices/src/raw.rs::capture` consumes mapped inputs in timestamp order. `crates/devices/src/sdl_raw.rs::update_events` flushes only the joystick event range. In SDL `e21b424c76b3c27cf07b420cfd565292c876d554`, [the gamepad watcher](https://github.com/libsdl-org/SDL/blob/e21b424c76b3c27cf07b420cfd565292c876d554/src/joystick/SDL_gamepad.c#L519-L536) generates a separate gamepad completion notification outside that range. The generic gamepad events switch omits this notification. Each [queue flush](https://github.com/libsdl-org/SDL/blob/e21b424c76b3c27cf07b420cfd565292c876d554/src/events/SDL_events.c#L1313-L1342) revisits retained events.

Studio disables both unused completion notifications once in `crates/engine/src/sdl.rs::Sdl::load` through the shared SDL import before discovery. Joystick translation and the original button, axis, touch, sensor and removal events stay enabled. The synthetic input trace checks for unconsumed gamepad notifications after injection.

Studio records the configured clocks and aggregate poll time alongside a bounded history of 64 digital button changes during virtual pad output. `crates/host/src/runtime.rs` tags SDL edges and snapshot baselines. `crates/engine/src/output/button_trace.rs` uses the existing pin tables and records successful submissions and resets on the same clock. The FlexInput `crates/virtual/src/hidmaestro_device.rs::flush` path carries Xbox state through the XUSB companion. Neither a sink submission nor the sibling HID acknowledgement can confirm game consumption. No extra device reads, waits or changes to press timing are required.

## Bounded input batches and scheduled motion delivery

Pinned FlexInput revision `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`. No vendor changes.

- `crates/virtual/src/io_schedule.rs::IoSchedule` and `crates/virtual/src/display_clock.rs` own polling, output deadlines, slack and display phase. The raw seam in `crates/devices/src/raw.rs` and `crates/devices/src/sdl_raw.rs` supplies timestamped FIFO events. The native scheduler cannot interrupt Studio's in-progress FIFO drain. During emission, Studio checks deadlines between events. When both clocks are due, Studio normally allows half a period from the start of the pass, capped at 750 µs. A late SDL update leaves up to one eighth of a period (at most 100 µs) from the start of dequeue, still bounded by the display tick. An event and its adjacent same-timestamp companion axis may finish together. A single event or synchronous SDL update can overrun. A one-event lookahead distinguishes a genuinely pending FIFO from a completed drain. A continuation retains the original poll watermark and leaves the next native poll deadline outstanding. When output becomes due during an input-only pass, Studio checks the same native clock and flushes before another SDL update or UI work. Stick and Flick timing uses the output preparation time or the upcoming display tick. Press timers advance through a watermark only once the FIFO drains.
- `crates/engine/src/eval.rs::eval_graph_tick`, `crates/engine/src/eval/config.rs::TickOutput`, `crates/core/src/pinkey.rs::recycle_keys` and `crates/engine/src/eval/modules/jsm/{analog,aim,pad}.rs` retain native input calibration, stateful preprocessing, sample integration and stick mixing. Studio marks unchanged source input between physical changes, precomputes action pins and validated outputs, and shares the processed physical source when layers cannot alter calibration. Layer-dependent physical filters keep independent histories. The pinned evaluator’s same_input flag only reuses source preprocessing. Studio also reuses the result of its stateless controls graph (constants, comparisons, conjunctions and direct pad wires) while every wired input and the suppressed stick selection are unchanged. The input list includes direct device.sink multi_sources. This cache is invalidated on reset and rebuilt with the graph. Physical preprocessing, gestures, press timers, chords, layer checks and timestamped sensor processing continue independently. A sample discontinuity resets graph state and filters while retaining the compiled graph. UI telemetry is copied on publication.
- Studio's scheduled dispatcher stages fractional mouse deltas and the latest continuous pad state by reference. Edges, wheel events, touch changes and timestamped IMU reports still take the immediate path. The HIDMaestro worker uses `crates/hidmaestro/src/shm.rs::DeliveryAck::wait_for` before reusing the slot. After waiting it can combine an adjacent same-button move that fits one report. Reset, modifier, wheel and button boundaries remain ordered. Worker ACK waits now contribute to keyboard/mouse wait statistics.
- Output timing counts scheduled flush starts while emitting. `output_overrun_p99_us` is the last statistics window's positive excess over the target interval, with a 4096 µs overflow bucket. `output_long_intervals` counts intervals at least twice the target. Peak flush duration includes idle backend submissions. The last nonempty timing windows survive stop until a new session begins. The worst_output_interval snapshot records the previous flush, SDL polls, FIFO processing including input timers, queue age, event counts, unfinished input and output preparation between the same two flush starts. The two output_long_with_slow_* counters count long intervals with at least one target period spent in the corresponding stage and can overlap. Waits, OS scheduling and periodic work are outside those stage totals. These counters measure host scheduling only. Driver acknowledgements, USB queue depth and input gaps should be examined separately when diagnosing a stall.

## Gyro sample quality and vibration preview (IPC 37)

Pinned FlexInput revision `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`. No vendor changes.

- `crates/devices/src/raw.rs::capture` and `crates/devices/src/sdl_raw.rs::take_raw_event` provide ordered raw triads with both SDL clocks. `crates/devices/src/sdl_backend.rs::ImuWatchdog` detects a frozen six-axis stream. It does not estimate repeat rates or classify intermediate samples. Studio's `crates/host/src/runtime/signals.rs` passively counts events as they leave the FIFO, before calibration, stale-event checks and mapping. The integrated counter records successful time steps in the actual mapping clock. Observation never changes clock selection or filters output.
- Adjacent identical finite XYZ values count as repeats within a continuous host stream. A possible linear midpoint requires a moving middle sample (at least 5 °/s), nonzero changes on both sides, total vector displacement of at least 0.06 °/s, interval mismatch at most 10% and midpoint error at most 1% of a step. Positive sensor intervals take precedence over host intervals. Exclude intervals over 50 ms and avoid assigning midpoints to closed statistics windows. Hide the estimated rate below 60% movement. Smooth motion can match and nonlinear or rounded interpolation can be missed. Screened counts cannot establish a physical sensor's native rate.
- `crates/virtual/src/composite_device.rs::poll_outputs`, `crates/virtual/src/sony_feedback.rs` and `crates/usbip/src/audio.rs` supply existing rumble and PCM feedback. The monitor reuses routed strong/weak commands, DualSense relay motor levels and existing stereo haptic output peaks. The graphs represent command levels and peak envelopes, with no measurement of physical grip acceleration.
- Counters cover every raw event. Only an open view renews the four-second preview lease. The host retains 64 consecutive gyro points and 32 recent motor updates in bounded buffers. The UI combines complete one-second windows for a five-window capture and keeps five seconds of vibration history. No device writes, new polling loop or alternate SDL instance are required.

## Action-driven layer conditions

Pinned FlexInput revision `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`. No vendor or license changes.

- `crates/engine/src/eval/activation.rs` provides `PressGate`, `PressCompetition`, `OutputHoldBack` and `SwitchLatch`. The output graph and layer observers share Studio's action recognizer and unordered chord deadlines. Turbo is an output cadence, so the observer keeps the recognized action active across turbo gaps.
- `crates/engine/src/eval/compute.rs` provides binary `logic.and`, `logic.or` and `module.switch`. The graph has no profile action identities or lifetime for an action replaced by a layer. Studio resolves up to four layer conditions against the original profile. Each physical condition has independent threshold hysteresis. The native switch samples the combined state, preserving distinct repeated action pulses while overlapping alternatives share one activation.
- A referenced base action gets a stable optional ID. A layer's `input` accepts physical pins and `action:<id>` terms joined by `+` (all) or `|` (any). Existing single inputs and chords retain their meaning. Only referenced actions are observed, with their base competition and threshold settings, before layer overrides. This avoids a cycle when a layer disables or replaces its own trigger. Observers emit no keys or virtual reports.
- `crates/host/src/runtime.rs` advances these gates on FIFO control events and drained input timestamps for delayed presses and expiry. Configuration changes and capture, disconnect and stop paths discard observer state. Gyro sample processing and output delivery clocks are unchanged. IPC 44 distinguishes hosts that understand the extended profile.

## Controller discovery before selection and during reconnect

Pinned FlexInput revision `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`. No vendor changes.

- FlexInput separates `crates/devices/src/sdl_backend.rs::DeviceBackend::poll` from slow enumeration. The headless equivalents in `crates/devices/src/sdl_raw.rs` are `SdlBackend::update_events` and `event_devices`. In SDL `e21b424c76b3c27cf07b420cfd565292c876d554`, [joystick updates process pending device changes](https://github.com/libsdl-org/SDL/blob/e21b424c76b3c27cf07b420cfd565292c876d554/src/joystick/SDL_joystick.c#L1298-L1357) while [enumeration reads the published list](https://github.com/libsdl-org/SDL/blob/e21b424c76b3c27cf07b420cfd565292c876d554/src/joystick/SDL_joystick.c#L1874-L1904).
- Before selection, Studio's `crates/host/src/runtime/capture.rs` wakes the same SDL owner every 50 ms for `update_events`. `crates/engine/src/sdl.rs` also updates before an unbound enumeration. This keeps late GameInput arrivals visible after startup. No idle polls reach the mapping queue. An already selected device retains its original pause, FIFO, sensor clocks and live schedule.
- `crates/host/src/runtime.rs` publishes the list every two seconds while idle. An explicit scan preserves a newly arrived usable pad. Reconnect waits for the original path across two scan intervals before a fresh takeover handshake. Raw collections, virtual outputs and failed opens remain ineligible.

## Live XInput, mapping and physical I/O scheduling

Pinned FlexInput revision `c69f53ad3bca4ed34ef5f2d63509addaa7c767be` (MIT). The live scheduler below supersedes the two-clock mapping/output arrangement described under “Independent SDL capture and scheduled mapping/output”. Observation and mock sinks retain the local dispatcher.

- `crates/devices/src/gilrs_backend.rs::GilrsBackend::poll` reads XInput with `xinput_read_live`. Expose that reader, `request_xinput_probe`, the hardware packet number, buttons, integer sticks and triggers as `NativeXInput`. Share the original stick-sign correlation predicate with the gilrs path. No new XInput FFI, empty-slot scan on the polling thread or second SDL runtime is needed.
- The native sampled interface has no digital event history, hardware IMU timestamps or stable physical device identity. Studio's `crates/host/src/runtime/native_xinput.rs` binds the selected SDL Xbox-class interface to its explicit slot or to a unique live slot across two distinct non-neutral stick positions. Check the full button mask, both sticks and calibrated trigger travel. Reject known virtual devices, ambiguous mirrors, sensor/touch interfaces and disconnected or persistently mismatched slots. The SDL pump remains the FIFO and hotplug authority. Match native stick coordinates to the original SDL timestamps and insert newly observed stick motion on the same SDL host clock with a zero sensor timestamp only when no corresponding axis event was delivered. Button, trigger, touch and per-sample gyro edges still come from SDL. Reconnect and baseline recovery discard slot state. The two components of an adjacent stick vector with identical clocks are committed through one graph evaluation. Other timestamps, repeated axes and intervening controls remain separate.
- `crates/engine/src/thread.rs::TickClock` is shared verbatim apart from public visibility in `crates/engine/src/tick_clock.rs` and included by both the upstream thread and `crates/engine/src/headless.rs`. `crates/engine/src/headless_schedule.rs` exposes `spawn_processing_thread`'s priority, fixed dt, half-interval phase tracking, catch-up ceiling, kick fallback and `EngineSync` frame/consumed fence. The fallback rechecks the publication counter and stops at 8 ms for legacy Studio clocks below 125 Hz. Only the continuous stick, turn and repeat integrator uses this fixed rate. IMU integration uses both original timestamps and input gesture deadlines can only advance through a drained watermark.
- `crates/ui/src/settings.rs::SampleRateMode` and `AppSettings::effective_sample_rate_hz` supply manual (default 2000 Hz), output and twice-output modes, clamped to 125–8000 Hz. Add the workspace serde dependency to `crates/engine/Cargo.toml` to preserve the upstream enum serialization. Studio accepts 60–8000 Hz input and fixed output rates independently, warns above 2000 Hz and leaves saved clock choices intact.
- `crates/ui/src/app/threads.rs::spawn_io_thread` supplies the live `IoSchedule`, the shorter-period 85% wait, three consecutive misses and one second of bypass. The adapter in `headless_schedule.rs` uses the upstream `EngineSync::wait_consumed` with a dedicated `HrWaiter`. One `IoClock` owns both physical deadlines and kicks the SDL owner on poll slots. The owner publishes after the FIFO is ready. Output-only slots kick processing directly. The writer shortens the budget on a late wake and uses `crates/virtual/src/display_clock.rs::PreciseWait` for the last part of a high-frequency fixed interval as well as for display sync. The independent JoyShockMapper checkout at `57034a013bccf475478d27b001d737ff3255674c`, `JoyShockMapper/src/SDLWrapper.cpp::PollingTimer`, provided the comparison for a coarse wait followed by a short precision wait. The implementation uses FlexInput's existing waiter.
- `crates/engine/src/thread.rs::{publish_sink_bus,drain_sink_bus_into}` accept graph pins and floating-point signals. They cannot carry ordered typed Studio frames, signed 16-bit contacts, timestamped IMU reports, f64 fractional displacement or synchronous neutralization. Studio's `crates/host/src/runtime/output_worker.rs` adapts the latest-level / banked-displacement contract to a bounded double buffer. Only adjacent continuous frames merge. Scroll, button, trigger, contact, IMU and trace transitions are barriers. The real dispatcher owns the device, reset/release handshake, F12 latch, heartbeat guard, ordered feedback and flush timestamps. No I/O runs under the frame queue lock.
- IPC 45 adds the optional pad-trace subscription and mapping clock settings. Gyro quality counters continue without a viewer. Graph samples are collected on demand, while current states and keyboard/mouse overlays stay available. Unchanged HID report history is omitted from recurring engine packets and cached in the Tauri client for diagnostics export. Timing counters separate capture, mapping, bounded waits, submission, status construction and preview snapshots. Host and driver timing cannot establish when a game consumed a report.
- On the same pin, `crates/engine/src/eval.rs::preprocess_device_sources` extracts the physical-device portion of `eval_graph_tick`. Both paths share `eval/device_cal.rs::{preprocess_dev_sigs_into,filter_stick_rebound,filter_trackpads}`, including the native baseline cache and digital-trigger state. The selected Studio controller previously used a no-op source-to-sink graph (one wire per pin, no menu, MIDI, mixing or sink scaling). It now consumes the native BusMap directly. Directions and regions are derived once on the editable control bus, with the base bus kept separate for layers. The physical calibration stage remains separate from action and aim processing.
- `crates/devices/src/{raw.rs,sdl_raw.rs}` extend the Studio raw SDL seam on `c69f53ad3bca4ed34ef5f2d63509addaa7c767be` with a whole-FIFO exchange. The previous per-event API required another capture lock for every sample. The same sticky overflow guard applies to both APIs. Conversion runs after the swap and only the SDL owner drains the buffer, preserving every event and both clocks. Unbound XInput slot matching skips four-slot scans without a changed stick position, since those cannot confirm a second distinct sample. Bound slots are still sampled every poll.
- At FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, `crates/engine/src/eval/compute.rs::eval_pure("module.vec_response_curve")` reads JSON points and biases on every invocation. Extract its parameter read and radial calculation as `VectorResponseCurve`, shared with the original graph. Studio prepares the same data only on profile or layer changes, for analog pad curves and stick mouse. `crates/engine/src/eval.rs::rws_rotation_mouse` calls `eval/modules/rws.rs::compute_rws` with the same three inputs and node state every tick. This fixed rate-only patch has no bound turns, graph suppression or measurement wires. Studio passes the already masked input, preserving the native displacement and sensitivity. JSM and calibration retain their own existing paths.
- Studio compiles validated single-source analog stick and trigger wires separately from the action graph. `eval.rs::eval_graph_tick` copies a sole direct signal without mixing or scaling on this sink, but a changing wire used to invalidate every button node. The same calibrated pins now feed `PadState::set`, with trigger hold-back and stick suppression retained. All wired action conditions still execute through the graph when their inputs change, and timers advance independently. `eval/modules/touch_zones.rs` remains the swipe recognizer. Its swipe-only graph can sleep after a release and the last pulse, without creating a new signal map on unrelated controls.
- Timing records pass through a bounded, nonblocking diagnostic channel. If the reader falls behind, a diagnostic record can be lost without delaying the next hardware write. Button histories are shared between changes and HID report history is reference counted through serialization and diagnostics export. A pad-only session skips empty keyboard/mouse preview reads. The capture owner checks atomic requests before locking the control feedback queue or requesting a new baseline.
- The Studio typed bus returns the previous buffer's held-key set for reuse. Its key union is rebuilt on effective keyboard or mouse button changes and on layout/reset boundaries. Shared-key releases, wheel deltas and ordered pad edges keep the existing semantics. Shortcut matching uses borrowed pin names with the same press and release thresholds. The ordinary UI gets the six processed axes from the same native source at snapshot time.

## On-demand stick precision and Xbox readback

Pinned FlexInput revision `c69f53ad3bca4ed34ef5f2d63509addaa7c767be` (MIT), with the bundled HIDMaestro v2.0.1 protocol. No vendor, driver, controller profile or scheduler changes.

- The optional Controller Lab plugin (`src/studio/ControllerLab.tsx`) reuses this capture path and the gyro and feedback preview described above. Studio checks plugin availability before starting a stick session or renewing the signal preview. Ending a session remains available during cleanup. Switching tools unmounts the current view and stops renewal. The device page and the plugin share the same UI status subscription with a snapshot fallback. Raw events, clocks, FIFO ordering and the engine protocol are unchanged.
- FlexInput's `crates/engine/src/thread.rs::SCOPE_TAP_PINS` and `crates/ui/src/app/threads.rs` support gyro and accelerometer scopes. Stick XY, successful gamepad submissions and virtual device readback are outside that interface. Studio taps the existing `crates/devices/src/sdl_raw.rs` event stream and optional `crates/devices/src/gilrs_backend.rs::NativeXInput` supplement after the existing same-report XY pairing. This measures the coordinates received by Studio, downstream of the selected provider.
- `crates/host/src/runtime/stick_precision.rs` records one stick for up to ten seconds. Mapped points come from the frame before continuous-output coalescing. The submission tap observes successful sink states before UI history bucketing. The initial state seeds each stream. Equal consecutive coordinates are suppressed, with no interpolated samples. The existing `crates/virtual/src/hidmaestro_device.rs::flush` and `crates/hidmaestro/src/encode.rs::gip_from_state` remain responsible for Xbox output.
- An XInput slot alone cannot identify the virtual pad owned by a session. Studio matches the exact instance from `crates/hidmaestro/src/orchestrator.rs::create_xusb_companion_node` using `crates/hidmaestro/src/identity.rs::is_ours` and `crates/devices/src/devnode.rs::{interface_list, interface_instance_id}`. Missing or ambiguous ownership disables readback. `crates/engine/src/hidmaestro/stick_readback.rs` reads the capability masks from the 36-byte layout in `crates/hidmaestro/profiles/models/xusb-companion.json` and the signed axes from [HIDMaestro v2.0.1 GET_STATE](https://github.com/hifihedgehog/HIDMaestro/blob/v2.0.1/driver/companion.c#L863-L887). It issues only GET requests.
- A bounded telemetry queue keeps device queries and trace serialization off the mapping and output threads. Readback samples the latest value after a submission and can skip intermediate positions. The report includes submission, read, match and dropped telemetry counts. The UI compares point spacing, axis coverage and distinct values separately from advertised masks. Third-party polling, motion speed and output cadence all affect visible density. Only the dedicated export carries the full timestamped coordinates.

At FlexInput revision `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, Studio uses `crates/devices/src/own_thread.rs::spawn_worker`, `crates/virtual/src/io_schedule.rs::prepare_io_thread` and `crates/engine/src/headless_schedule.rs::prepare_engine_thread` for scheduling. Studio owns the 100 ms output watchdog. A stale publication releases output and discards pending frames. The writer continues polling and wakes the mapper through `crates/engine/src/engine_sync.rs::EngineSync::input_published`. The mapper clears the bus and requests the existing physical input baseline before resuming. Failed releases and device faults propagate through the normal shutdown path.

### Action-driven configuration layers

Pinned FlexInput commit `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, module
`crates/engine/src/eval/activation.rs`. Studio uses FlexInput's PressGate through
the existing ActionState recognizer for timed actions and SwitchLatch for condition
toggles. The existing chord arbitration and timestamped input edges also feed
layer commands. No vendor changes or additional device polling are required.

The pinned gates do not manage Studio profile identity, ordered overlays, or
inheritance. Studio's layers.rs and engine/layer_actions.rs adapt them to hold,
toggle, activate, remove and reset commands. Commands are consumed before output
dispatch. Held sources retain ownership until release even when their own row
is masked. Higher layers suppress new commands from shadowed bindings.

An absent patch preserves legacy input-wide replacement, fixed priority and
whole virtual binding lists. New patches address actions by stable ID and pad
bindings by canonical chord, trigger and destination. Later activations override
earlier ones. Single layers are prepared up front and the bounded cache keys
combinations by activation order. The host applies validated profiles only on
stack transitions, retaining the input session and unchanged control states.

### Cycle on each activation

At the same pin (`c69f53ad3bca4ed34ef5f2d63509addaa7c767be`), Studio reuses
`crates/core/src/menu.rs::cycle_step` for ordered wraparound and
`crates/engine/src/eval/activation.rs::PressGate::activation_serial` for pulse
boundaries. Studio adapts the menu index to a precompiled action output, keeping
the selected pin through release and press handoff. The optional cycle flag
defaults to false so existing chords retain simultaneous output.

## Recovery under capture and output pressure

Pinned FlexInput 0.16.9, commit `c69f53ad3bca4ed34ef5f2d63509addaa7c767be` (MIT).

- `crates/devices/src/own_thread.rs::spawn_worker` owns SDL. The existing Studio headless extension in `crates/devices/src/raw.rs` previously latched overflow until device selection. Calling `crates/devices/src/sdl_raw.rs::select_events` again would disable and re-enable sensors. The extension now counts discarded events and exposes a selected-device-only overflow acknowledgement. A normal batch still uses the original single-lock FIFO exchange. Existing callers see the sticky error until it is explicitly acknowledged. The previous vendored SHA-256 for this Studio-added file was `da3c00daa304907c94af173aadb9303a9619e468015b9f2690388ca249ebd087`. No upstream hash or license notice changed.
- The host quarantines the whole interrupted interval, including any pending mapper slice. After release, a new physical snapshot from a subsequent timely poll seeds the existing SDL and XInput observers. An epoch rejects an in-flight poll across that boundary. All valid raw samples retain their original order and both clocks. Queue capacities are 4096 events and 1024 polls.
- `crates/hidmaestro/src/shm.rs` provides `DeliveryAck::{delivered_sequence,wait_for,release_on_exit_supported}` and `InputSection::driver_half`. The helper continues to validate the protocol and release lease. Only the key/mouse worker waits on the same sequence, with health checks at 5, 20 and 50 ms. At 100 ms the host fences output. Keyboard and mouse neutral reports share one 500 ms deadline. Failed release is terminal. The fast motion path stays nonblocking. For coalesced, unsent movement only, the host paces backlog from 8 ms and bounds the contribution beyond 30 ms. A stale interval is discarded at 100 ms.
- `crates/virtual/src/io_schedule.rs`, `crates/engine/src/engine_sync.rs` and `crates/engine/src/headless_schedule.rs` still own deadlines, wakeups and mapping waits. The host coordinates the two queues, hardware leases and baseline. A transient I/O submission failure may return a neutral dispatcher to its owner after join. Only two replacements are allowed in 30 seconds. F12, disconnect, release failure, panic and permanent faults cannot restart it.
- Profile preparation uses the same Motion Studio engine and layer compiler on an ordered background worker. It does not acquire output devices. Only the mapping owner commits the candidate and transfers live input state. The host retains at most 24 recovery events. The 256-observation ACK window measures actual worker waits, excluding direct stream readiness checks. The existing 4096 µs saturated timing histogram cannot represent these longer waits.

## Configurable Studio navigation

FlexInput revision `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, `crates/devices/src/sdl_raw.rs`. Studio maps its existing SDL button indices and stick axes to window navigation commands in `crates/engine/src/navigation.rs`. IPC 47 updates this UI binding table and the alternate stop key on engine startup and preference changes. The F12 release path remains available.

## Filter Lab and user plugin SDK 1

Reviewed FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, `crates/engine/src/eval/modules/jsm/aim.rs::gyro_sample` and `crates/devices/src/sdl_raw.rs`. The optional Filter Lab owns only script authoring, library files and synthetic previews through the existing Studio `crates/filters` API. Profiles keep their original Rhai stages, timestamps, processing order and failure bypass even when the plugin is absent. User plugins consume permission-selected UI telemetry from the current observation or mapping session. Their approximate 30 Hz views and examples cannot replace the raw event queue or issue mapping commands. No provider, vendor code, SDL import or runtime algorithm changed.

## Per-binding and layer-command feedback

FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, `crates/engine/src/eval/activation.rs::PressGate::activation_serial` supplies recognized press edges before turbo modulation. Studio consumes that serial after chord arbitration and applies per-command preferences to actual layer membership changes. Continuous wires use a threshold crossing on the existing mapped travel. The physical rumble path reuses `crates/devices/src/sdl_raw.rs::event_feedback` and Studio’s existing audio and DualSense relay owners. The adapter times a 65 ms pulse, mixes with current game levels, and requests the existing desktop overlay for selected layer commands. Old profiles default to silent. No vendored code changed.

## Optional mapping lifecycle

FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, `crates/devices/src/sdl_raw.rs::event_devices` and `event_connected` already supply enumeration and connection state. Studio consumes the existing snapshots to request the regular mapping start at launch or on a selected physical device arrival. It rechecks the session and device before starting. On loss, the optional stop policy uses the same runtime stop and release path in place of the normal reconnect wait. No extra SDL reader, input processing, vendor changes or timing changes.

### Configurable Studio stop key

At FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, `crates/virtual/src/keyboard.rs` maps F1–F12 for HID output. Studio's physical stop-key polling is host policy. Reuse the existing `SetUiBindings` and emergency release path, with F12 as the default and zero for no keyboard binding. No vendor, SDL or output catalogue changes.

## DualSense direct Bluetooth audio tests

FlexInput commit `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`. The physical paths in
`crates/devices/src/sdl_backend.rs::DeviceBackend::send` and
`crates/devices/src/layouts.rs::dualsense_outputs` expose controller feedback.
`crates/usbip/src/audio.rs` serves the virtual device. None provides a physical
Bluetooth microphone source or a headphone test stream. Studio uses
`crates/devices/src/gyro.rs::dualsense_bt_crc32` and FlexInput's SDL HID bindings
to the existing verified DLL. No vendor files changed.

`crates/engine/src/haptics/bt_audio.rs` shares Studio's stereo Opus encoder and
512-to-480 conversion with `haptics/dualsense_bt.rs`. Report fields were checked
against [dualsense-tester](https://github.com/daidr/dualsense-tester/tree/5bc7ecee9f9bd09c7a562b5f0f2cbc0c35c710f9/src/utils/dualsense)
(`microphoneProtocol.ts`, `btAudioStream.ts`) and its
`src/composables/useDualSenseMicrophone.ts`. The worker uses only the selected
physical Bluetooth interface. Clip samples remain in the worker, capped at ten
seconds. The UI renews the session every 500 ms with a two-second lease.
During explicit microphone tests in observation mode the capture owner keeps
polling for disconnects but suppresses mixed reports and their trailing events.
SDL 3.4.16's HIDAPI PS5 driver otherwise interprets both subtypes of 0x31 as pad
state. Normal capture still processes timestamped events in FIFO order.

## Gyro curve editor coordinates (issue #4)

FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be` exposes
`crates/engine/src/eval/modules/jsm/cc.rs` as `jsm_motion_curves`.
Its `Settings` and `sensitivity` concern runtime response. Studio stores an optional
`gyro.acceleration.editor_mode` for display and editing because normalized response
curves and free gain curves share the same serialized gain points. Legacy profiles
use the stored scales and anchor positions to infer the editor. Studio's
`crates/engine/src/engine/jsm.rs` continues to sample the original gain points.
The metadata does not affect evaluation. No vendor changes.

## Stillwater (止澜) optional Filter Lab package

Reviewed FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, in
`crates/engine/src/eval/modules/jsm/`. `motion.rs` and `aim.rs::project_motion`
provide the screen rates. `cc.rs` provides Decay, OneEuro and a speed-based
Brake. These do not measure repeated changes of direction or limit rebound
suppression by the angle travelled back along a recent sweep. The optional
`examples/filters/stillwater.rhai` script adds those two gain controls at
`before_builtin` using the existing per-sample interval. The existing `aim.rs::gyro_sample`,
mouse integration and `pad.rs::Pad::tick_with_response` retain sensitivity,
calibration and output routing. No vendor or default profile changes.

## Stillwater Super (喷喷手感 · 超级稳定) for the base layer

FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be` supplies the projection and
output paths in `crates/engine/src/eval/modules/jsm/aim.rs` and `pad.rs` described
above. The smoothers and brake in `crates/engine/src/eval/modules/jsm/cc.rs`
do not gate each axis by recent signed angular travel. The optional
`examples/filters/stillwater-super.rhai` integrates a bounded, decaying angle
per axis using each sample's `dt`. This lets vertical sway cancel while horizontal
turning continues. A fast sweep leaves extra angle to absorb a short reversal.
Combined speed gradually opens both axes for fast diagonal turns. Only the
current rate contributes to output, so stopping produces no trailing motion.

Import `examples/filters/stillwater-super.msfilter` in Filter Lab. Enable this
one filter at `before_builtin` in the base layer and uncheck it in the aiming
layer. Studio's existing layer overrides handle the switch. Small deliberate
corrections can be lost while the filter is active. No changes to FlexInput,
the sample clock, output routing or saved profiles.

## Flydigi feedback and optional control center

FlexInput remains pinned at `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`. Reviewed `vendor/flexinput/crates/devices/src/sdl_raw.rs` and `gyro.rs`. Input stays on the timestamped SDL event stream and FIFO, including gyro and button edges. The pinned provider lacks Flydigi force and voice coil control. No changes to vendor sources, hashes or licensing. Only the verified shared SDL HID API is used for the selected vendor interface.

Studio's `feedback::HardwareRoute` selects the physical feedback writer. Local Flydigi triggers can coexist with SDL grip rumble. The existing `haptics::{apex,protocol,transport}` adapter and 1 kHz renderer retain the OpenFlydigi MIT attribution at `9ab15b4b8a75e1d43904909525da8729e9a9b53e`. Protocol reference for the new Rust adapter was ReynArts/ApexSenseBridge at `1080b5fb98aec0dd5b63d737b1a0cdf822fecb45` (GPL, including `src/flydigi/Apex5Protocol.cpp`). No code or binaries from that project are bundled.

Studio owns V2 identification, volatile force settings, V3 trigger routing, previews, timeout handling and per-profile persistence. V2 verifies model and link type only and releases controlled sides to normal mode. V3 checks the UID and reads the current motor mapping for restoration. No onboard profile changes or button remapping are issued. Only one trigger signal can be routed to either or both sides per block. Bluetooth and 2 kHz streaming remain outside this adapter. USB and receiver hardware acceptance is pending.

APEX 4 and action feedback use the same pins above. FlexInput devices/src/gamepad.rs and devices/src/gilrs_backend.rs expose strong/weak rumble, without per-coil destinations or trigger waveforms. The Studio adapter reuses FeedbackRouter, the existing action/analog/layer cue edges and the 1 kHz stream. It adds bounded preset envelopes, frequency and impact mapping for ordinary rumble, and an optional shared trigger send. Legacy V1 identity and FORCEADAPT report fields were checked against src/flydigi/Apex4Protocol.h, Apex4Protocol.cpp and Apex5Identity.cpp at the ApexSenseBridge revision above. DInput on 04b4:2412 requires the vendor collection and a recognized device type. V1 also lacks unique identity verification. Only simulated reports have been tested.

### Flydigi game effects and travel controls (1.2.0)

At FlexInput c69f53ad3bca4ed34ef5f2d63509addaa7c767be, crates/virtual/src/composite_device.rs supplies trigger edges in right/left order. crates/devices/src/gyro.rs defines the Sony zone masks and strength fields. crates/core/src/haptic_pcm.rs supplies HapticConverter through Studio’s existing GripRumble. crates/devices/src/sdl_raw.rs and sdl_backend.rs provide selected-device LED output. Input timing, vendor code and hashes are unchanged.

The adapter in crates/engine/src/haptics/flydigi/effects.rs interprets game effects, preserves each side independently and synthesizes position-dependent break, bow, vibration and rhythm commands. V1/V2 use separate travel and force fields, with 64 as a conservative conversion ceiling for resistance, pending measurement. V3 maps these cues to its shared trigger sample. The reference for field semantics was ApexSenseBridge 1080b5fb98aec0dd5b63d737b1a0cdf822fecb45, src/dualsense/AdaptiveTriggerTranslation.cpp and src/flydigi/Apex4Protocol.cpp and Apex5Protocol.cpp. LED sync is limited to SDL-capable interfaces. No RGB configuration slot or persistent lighting RAM writes are issued. Device-specific timing, force scaling and LED availability still require hardware verification.

### Experimental APEX 6 Pro input

FlexInput c69f53ad3bca4ed34ef5f2d63509addaa7c767be, crates/devices/src/{sdl_raw.rs,raw.rs,sdl_backend.rs,gyro.rs}. The SDL provider only exposes mapped gamepads, so an unrecognized vendor collection cannot supply missing motion or shoulder buttons there. Studio's crates/engine/src/sdl/apex_input.rs uses the verified delayed shared SDL HID API for the selected physical 37d7:2502 / FFA0 collection. It reuses the existing transport and frame helpers. Only one event stream enters the FlexInput RawEvent conversion and the existing capture FIFO, baseline, calibration, graph and fault-release path. No vendor sources or hashes changed.

Protocol references include SDL e21b424c76b3c27cf07b420cfd565292c876d554 src/joystick/hidapi/SDL_hidapi_flydigi.c (V2 state, status, lease and scale) and src/joystick/SDL_gamepad.c (paddle and misc indices), plus ApexSenseBridge 1080b5fb98aec0dd5b63d737b1a0cdf822fecb45 src/flydigi/{Apex6Protocol,Apex6Imu}.cpp (GPA6 frame and checksum). Each valid EF report gets a host clock reading and its own gyro and accelerometer sample. EF has no hardware timestamp. The nominal sensor step follows the pinned SDL implementation at 970 Hz wired and 295 Hz receiver. These are estimates, not measurements. USB and receiver timing, third-party takeover and special editions require real-device checks. Automatic selection keeps SDL when both sensors are advertised. An unknown SKU must pass capability, identity and EF validation and is not authorized for native motor writes.

#### APEX bottom buttons

The native adapter in crates/engine/src/sdl/apex_input.rs translates recognized bits from each validated EF frame into crates/devices/src/raw.rs::RawEvent::Button. Offsets are zero-based after removing the optional HID report ID. The temporary raw button probe and its per-bit counters have been removed.

Model 150, FW 0x9086, 2.4 GHz: the user's separate bottom-button captures showed four transitions at EF byte 14 bit 1 (left) and twelve at bit 0 (right). The native decoder uses the existing FlexInput misc4 and misc5 slots (indices 23 and 24, crates/devices/src/sdl_backend.rs at c69f53ad3bca4ed34ef5f2d63509addaa7c767be). Held reports create no extra edges. The known model 152 shares this mapping pending verification. Unidentified editions ignore these bits. The SDL route and existing paddle, LM and RM indices are unchanged.

### Independent Windows output readback

At FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, `crates/devices/src/gyro.rs` keeps the USB decoders and the logical Sony pin mapping private. The only vendor change for this feature exposes a USB report adapter over `parse_ds4`, `parse_dualsense` and `push_sony_reading`. This lets the observer reuse `PadState::set` without starting the physical provider or maintaining a separate decoder. Preserve the upstream blob, hash and license when updating the vendored hash.

The separate `motion-probe.exe` uses `crates/devices/src/devnode.rs` for interface and ancestor IDs, `crates/hidmaestro/src/identity.rs::is_ours` for MS tokens, `crates/usbip/src/lib.rs::serial_for` for the DualSense composite and `crates/devices/src/gilrs_backend.rs::NativeXInput` for independent XInput samples. Studio matches the live session's protected IDs, reads the existing HIDMaestro XUSB GET_STATE layout or the virtual Sony HID stream and checks access to the selected physical game interfaces. XInput comparison cannot prove slot ownership. The observer does not start SDL, inject inputs or configure drivers.

### Controller Lab IMU diagnostics

FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, `crates/devices/src/raw.rs::capture`, forwards each SDL accelerometer and gyro vector with host and sensor timestamps. The lab needs gravity for the static check. It takes the input samples before MS calibration and filtering, since `crates/core/src/imu.rs` defines the acceleration signal with gravity removed. Native input providers supply the same SI units.

While the existing signal preview is watched, Studio's `crates/host/src/runtime/signals/imu.rs` accumulates bounded 10 ms buckets over roughly 1.5 seconds using the host clock. Each FIFO sample contributes individually, including its vector magnitude. Display units are g (9.80665 m/s²) and degrees per second. The lab estimates scale and bias near ±1 g from opposite resting orientations. These values never feed back into mapping, calibration, or the sample clock. No vendor or SDL changes were made.

### Physical feedback selection

FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be` in `crates/devices/src/identification.rs::ControllerKind::detect` distinguishes DualShock 4 from DualSense and Edge by USB IDs. Studio needs the selected interface for native writes. `crates/host/src/runtime.rs::feedback_route` checks the saved feedback route against the connected input using `dualsense_relay::supports_triggers` and the Flydigi HID transport's supported vendor/product pairs and path prefix. Initialization, active feedback and profile handoff share this check. Unmatched inputs use standard SDL feedback without modifying the saved profile or virtual output type. Errors opening a matching transport still propagate. No vendor changes.

### Controller Lab pipeline timing

FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be` provides poll and output deadlines in `crates/virtual/src/io_schedule.rs::IoSchedule` and the processing tick count in `crates/engine/src/headless_schedule.rs::TickClock::processing_ticks` using `crates/engine/src/tick_clock.rs::TickClock::due`. These supply the schedule. Studio measures the actual intervals in its host because the capture, mapper and writer run on separate threads.

`crates/host/src/runtime/pipeline.rs` uses the capture batch completion time, each completed continuous mapping step (including catch-up ticks), and the start timestamp of each successful writer flush. Per-stage online population variance and extrema are bounded and published on the existing performance window. Missing writer telemetry suppresses that window's output readings. The input and output rates describe host activity only. No vendor changes, new device access, scheduling changes or changes to sensor integration.

### Copy and import curve data

FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be` supplies the evaluator in `crates/engine/src/eval/curves.rs` (`sample_curve`). Studio adds a clipboard and file format in `src/curve-transfer.ts` and `src/curve-parameters.ts`. The format preserves editable anchors, handles, segment powers or named guides. Import uses the existing game table parser and checks coordinates against the engine's single-precision limits and Bézier constraints before updating the draft. Preview reuses Studio's existing samplers and game preview command. No runtime evaluation or vendor code changes are needed for data exchange.

### Game stick response scan (curvescan)

Optional automatic verification uses the same pinned FlexInput response interface described below. The Studio bridge `RightStickCurve::compensation_travel` delegates to `StickResponse::travel_at` for each target. Protocol v58 carries the resulting fractional travel separately from the nominal level. A second WGC pass measures the game response without installing the temporary curve in the active profile.

FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be` defines `StickResponse` in `crates/engine/src/eval/modules/jsm/pad.rs`, re-exported by `eval::jsm_aim` in `crates/engine/src/eval/modules/jsm/mod.rs`. The curve sampler is `crates/engine/src/eval/curves.rs::sample_curve`. Studio keeps `crates/engine/src/stick_response.rs::RightStickCurve` for validation and response evaluation. The scan produces forward points (virtual travel, relative game speed, exponent 1). Existing compensation handles inversion.

The pinned modules do not measure game-window motion. Studio extends `crates/host/src/runtime/curve_probe.rs` with one timed, uncompensated horizontal deflection per request, reusing the calibration reservation, output, neutral return and interruption paths. `src-tauri/src/curve_scan.rs` coordinates the selected foreground window and engine session. `src-tauri/src/curve_scan/capture.rs` samples timestamped Windows Graphics Capture strips, and `analysis.rs` estimates horizontal displacement, checks opposing speeds and normalizes by full travel. This change leaves vendor files, SDL ownership and the per-sample gyro path unchanged.

## Installer driver cleanup

FlexInput commit c69f53ad3bca4ed34ef5f2d63509addaa7c767be, `crates/hidmaestro/src/deploy.rs` (`ensure_driver_installed`, `uninstall_driver`) and `crates/hidmaestro/src/install.rs` (published INF discovery). Studio records the two published packages only when deployment reports a fresh install. The uninstaller checks that record again under the elevated maintenance lease and reuses the idle-device checks. USB/IP uses the existing Studio receipt and host removal path alongside `crates/usbip/src/vhci.rs` for active imports. The NSIS page collects consent only during standalone interactive removal. No vendored code or input handling changed.

## DualSense reconnect and diagnostics

Pinned FlexInput commit c69f53ad3bca4ed34ef5f2d63509addaa7c767be. The adapter uses
crates/virtual/src/composite_device.rs (attach_existing and a Windows-only
take_attachment seam), crates/usbip/src/vhci.rs (imported, detach,
stop_attach_attempts), crates/usbip/src/lib.rs (serial_for and device drop)
and crates/devices/src/devnode.rs (ancestors and locate). The original Drop
logs a failed detach without returning the exact attachment identity. The
seam hands that responsibility to Studio once, leaving other callers alone.
Studio records the VHCI port, service and bus ID, checks the loopback host,
and gates reuse on removal of the matching row and composite device.
Do not use sweep_stale to recover a single device. The physical WASAPI
worker retries on the same container only. The desktop diagnostic ring never
feeds the input FIFO or changes sensor timestamps.

## Virtual controller lifetime across physical reconnects

FlexInput pin c69f53ad3bca4ed34ef5f2d63509addaa7c767be.
Studio keeps the instance from crates/virtual/src/composite_device.rs
(attach_existing, flush_idle, reset_outputs) alive while the original
input is missing or paused. crates/usbip/src/audio.rs provides PcmSink
and crates/usbip/src/lib.rs owns the USB device and PCM callback.
The callback lifetime spans physical controller sessions. Studio swaps
its physical consumer under a short lock and drops audio in the gap.
The host output worker releases mapped controls, removes the old poll
driver, drains feedback and uses the existing idle reports. It binds a
new poll driver and feedback baseline only after input setup. Full stop
still uses the existing attachment cleanup. No vendor changes.

## Custom touch regions

At FlexInput c69f53ad3bca4ed34ef5f2d63509addaa7c767be, the host uses
crates/core/src/touchzones.rs (zone_count and locate_unit) for the grid.
crates/engine/src/eval/modules/touch_zones.rs supplies the four existing
swipe signals and crates/engine/src/eval/trackpad.rs handles pointer,
tap, drag and scrolling. Studio stores row and column edges in the profile,
latches each contact to its initial cell until release, and filters input
to these existing evaluators. Touch and physical press cells use the
existing action and gyro graphs through six pairs of digital inputs.
The pinned geometry helper does not arbitrate a shared physical switch.
Studio assigns it to the latest active contact on press and keeps the
owner until switch release, independently of contact release.
No changes to vendor sources, SDL event ordering or sensor timestamps.

## Radial menus

At FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, MS calls
`crates/core/src/menu.rs::radial_unit` and `crates/core/src/touchzones.rs::locate_unit`
for clockwise stick coordinates and sector lookup. The graph evaluator in
`crates/engine/src/eval/modules/menu.rs::eval_menu_node` is crate-private and
requires graph snapshots and the collector bus. MS adapts the timestamped button
and axis FIFO in `crates/engine/src/engine/radial.rs`, centering the first sector
at twelve o'clock, retaining selection across small boundary movements, and
merging a single release pulse with existing action outputs. The stick stays
reserved until recentered. The Windows overlay only displays engine state.

## Desktop crosshair

FlexInput `c69f53ad3bca4ed34ef5f2d63509addaa7c767be` supplies the timestamped
`crates/devices/src/raw.rs::RawEvent` input seam via
`crates/devices/src/sdl_raw.rs::SdlBackend::select_events`. The host tracks
one parity bit per button or trigger at the existing input-serial edges.
This preserves toggles across status frames without opening another device,
consuming inputs or changing mapping timing. Hold uses live input levels.
The click-through Windows display belongs to the Studio overlay plugin.

## Steam Controller 2 and selective FlexInput 0.19.0 modules

The repository pin stays at FlexInput 0.16.9
`c69f53ad3bca4ed34ef5f2d63509addaa7c767be`. The following source modules use
FlexInput 0.19.0 `c44a509694f5adf7471744f5c63107453d1b3200`. Each entry in the vendor
manifest records its source blob, SHA-256 and local adaptation. The initial
hashes remain available on the file entry. The module pin takes precedence
over the base commit for those files only.

- `crates/devices/src/steam_controller.rs` keeps the native report parser,
  pad stabilization, pressure click hysteresis, separate reader and keeper,
  receiver interface selection and stale handle recovery. A selected path
  adapter in `steam_controller/studio.rs` taps Slot::take before held buttons
  or ImuAverage. The generic sampled provider retains the base layout API.
  MS uses the selected path exclusively and checks VID, PID, usage and Puck
  slot. A link-down or full bounded queue ends the session. Both workers
  observe cancellation, including on a silent read. Neither a second SDL
  gamepad nor an all-device native discovery worker is started for it.
- At the 0.19.0 pin above, `steam_controller::sdl_trigger` maps the maximum
  raw pull to 32766. The MS SC2 decoder restores that endpoint to 32767
  before the existing JSM analog stage checks for 1.0. For HidHide,
  the MS Windows inventory mirrors `steam_controller::is_slot` using PnP
  usage identifiers and Puck interface numbers, reusing the Valve product
  check. Each physical slot remains its own hide target. No vendor edits.
- `crates/devices/src/steam_haptics.rs` supplies trackpad tones, press and
  release, trigger edges, ordinary rumble and paired 0x88 grip streams.
  The output worker is restricted to the selected path, discards queued
  clicks on stop and uses a bounded nonblocking channel. Studio gates the
  worker on an active mapping and the device plugin. Movement ticks are
  short pulses on the original pad tone pins. HD mode assigns the game's
  two rumble magnitudes to preset carriers, with no audio device takeover.
  Standalone FlexInput raises setting 68 while simulating trigger clicks.
  Studio binds the two hardware switches, so its headless worker leaves
  setting 68 alone. It uses the original trigger_edges press, release,
  rest and rearm points for feedback. The keeper can start on a link
  announcement even if the first full state packet is still pending.
- `crates/core/src/automap.rs` takes only the capacitive, click and pitch
  definitions used by those modules. `crates/core/src/haptic_pcm.rs` retains
  the Studio amplitudes accessor. `crates/core/src/touchzones.rs` provides
  the independent swipe names. Studio routes one instance per pad of the
  existing 0.16.9 `crates/engine/src/eval/modules/touch_zones.rs` evaluator.
  Pointer and scroll still use `crates/engine/src/eval/trackpad.rs`.
  Each physical pad can instead use its own zone layout or supply the
  same-side trigger using the larger of physical travel and pad pressure.
- The Studio-owned `crates/devices/src/raw.rs` and `sdl_raw.rs` seams retain
  pressure in touch events. The new native adapter uses the same SDL clock
  as the existing FIFO. The SDL 3.5 source at
  `e21b424c76b3c27cf07b420cfd565292c876d554` in
  `src/joystick/hidapi/SDL_hidapi_steam_triton.c` defines digital trigger
  switches and the two IMU tick formats. Studio unwraps 16-bit ticks in
  32 microseconds and 32-bit ticks in microseconds. Repeated IMU stamps
  do not suppress button or pressure changes. No second SDL library.
- `crates/engine/src/eval/modules/jsm/names.rs` and `jsm/parse.rs` at
  0.19.0 inform the Studio import adapter for LTOUCH, RTOUCH and per-side
  MOUSE mode. The shared controller map keeps its existing Misc indices.
  Calibration already uses the selected device path, keeping distinct USB,
  BLE and receiver paths separate. No change to gyro filtering, defaults,
  HIDMaestro, the USB/IP composite, or virtual output lifetime.

Validation uses recorded-format synthetic packets, input/gesture tests,
offline plugin provisioning and a mocked browser UI. Device firmware, Puck
re-enumeration, Steam Input coexistence and actual haptics need hardware.

### Steam Controller artwork and preview

FlexInput 0.19.0 at `c44a509694f5adf7471744f5c63107453d1b3200` supplies
`app/assets/SC/sc2.svg` and `app/assets/models/Steam Controller/`.
Run `node scripts/import-controller-models.mjs <extracted-root> --steam`
against that revision. The separate `steam-controller.manifest.json` pins
the original SVG, OBJ files, metadata, colors and notices by SHA-256 along
with the generated paths and GLB. The five earlier models keep their base pin.

The importer splits the compound front-view path into interactive contours.
Studio adds shoulder and trigger targets, live input feedback and leader
anchors for the editor and exported maps. The 3D importer follows
`crates/ui/src/model/obj.rs` for SDL part aliases and pad tilts,
`crates/ui/src/canvas/viewer/controller3d.rs` for sensor and paddle names,
and `crates/ui/src/model/callback.rs` for touch placement and motion.
The WebView uses Three.js materials and baked button strokes in place of
the upstream shader and `crates/ui/src/model/texture.rs` glyph atlas.
SC2 uses one independent contact per pad. The two PlayStation contacts
continue to share a single surface. Identification uses the physical
Valve product IDs independently of the native plugin's active state.

The converted 3D model retains CC BY-NC-SA 4.0. Original Valve, FlickStick
Videos and ceski credits and license terms ship in `licenses/Steam-Controller/`.
The GLB also carries attribution and the list of changes. See
`THIRD_PARTY_NOTICES.md` before redistribution.

## Counter-steer boost acceleration exclusion

FlexInput pin `c69f53ad3bca4ed34ef5f2d63509addaa7c767be`, `vendor/flexinput/crates/engine/src/eval/modules/jsm/aim.rs`, under the retained MIT license (`licenses/FlexInput-MIT.txt`; original copyright and license files unchanged). Upstream `gyro_sample` multiplies both camera axes by the acceleration sensitivity but does not report the multiplier it used. Studio's optional left-stick counter-steer gain needs the actual x multiplier to stop an active boosted half-axis from being magnified by acceleration, while y (pitch) keeps its acceleration.

Local adaptation only: `GyroAim` carries `accel_gain_x: f32` (manual `Default` = 1.0). In `gyro_sample` the native linear/curve branch records `cc::sensitivity(...x...) / min_sens.0` (1.0 when the x base sensitivity is zero or non-finite, or the result is non-finite); the optional bezier `gain=Some` branch records that callback's multiplier. Braking is not folded into this field. `sample_projected_motion_with_gain` passes `(velocity, accel_gain_x)` to its post-sensitivity transform (the parameter is now `FnOnce(Vec2, f32) -> Vec2`); `sample_projected_motion` keeps its one-argument transform API and ignores the multiplier, while `sample_motion` and all existing native callers retain their behavior. `measurement_rate` never calls the transform. Studio's `engine/jsm.rs::OppositeGain::scale` uses this read-only value only while its own counter-steer factor is active on the opposing final screen yaw: with `suppress_accel` on (the default), x is multiplied by `factor / accel_gain_x` (non-finite or `|gx| <= 1e-6` treated as 1; ratio below 1 is allowed and not clamped); with `suppress_accel` off it multiplies the accelerated x by `factor` alone; y is untouched. Linear `after_builtin` scripts commute exactly; non-linear scripts are a post-compensation approximation because the multiplier was measured before the script.

Original upstream SHA-256: `481997db60aea3944217a537c89f4a238225b59706912062d273def7851aa299`; vendored SHA-256 before this change: `49599b43cd8094f6ad470ba5aedd11ccdae77a3597e69732312e80f5748fdf25`; vendored SHA-256 after: `1d35b99075e59859be85f30a94395c331f76e12ad3fc7036caf8733e2f2e14f0`. `vendor/flexinput/manifest.json` records the updated hash and notes; no other vendor source changed. Studio's own profile schema, UI and tests are outside vendor and retain their own notices.
