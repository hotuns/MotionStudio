import {padOutputLabel} from './trigger-output';
import {t} from './i18n';
import {keyboardKeys} from './keyboard';
export {keyNames} from './keyboard';
export type TriggerSettings = {toggle?:boolean;trigger?:'down'|'short'|'long'|'double'|'on_press'|'on_release';trigger_ms?:number;sustain?:boolean;turbo_ms?:number|null;allow_simultaneous?:boolean;chord_wait_ms?:number;start_delay_ms?:number;end_delay_ms?:number};
export type CueLevel='off'|'low'|'medium'|'high';
export type CoilCue={strength:Exclude<CueLevel,'off'>;pattern:'click'|'shot'|'heavy'|'double'|'ramp'|'latch';motor:'left_grip'|'right_grip'|'grips'|'left_trigger'|'right_trigger'|'triggers'|'all'};
export type CueStrength=CueLevel|{coil:CoilCue};
export type LayerCue = {haptic?:CueStrength;show_name?:boolean};
export type Action = TriggerSettings & {haptic?:CueStrength;layer_cues?:Record<string,LayerCue>;cycle?:boolean;id?:string;name:string;input:string;output:string;threshold:number;repeat_ms?:number|null};
export type OutputBackend = 'hid_maestro';
export type GamepadBackend = 'hid_maestro'|'usb_ip';
export type GamepadStatus = {target:GamepadTarget;backend:GamepadBackend;connected:boolean;player_index:number|null;sensor_queue_drops?:number;protected_devices:string[]};
export type MouseTracePoint = {sequence:number;time_ms:number;position:[number,number];age_ms?:number};
export type KeyMouseEvent = {age_ms:number} & ({kind:'button';name:string;down:boolean}|{kind:'wheel';delta:[number,number]});
export type KeyMousePreview = {held:string[];recent:KeyMouseEvent[]};
export type VirtualPadPreview = {buttons?:number;mic_mute?:boolean;touches?:([number,number]|null)[];touchpad_click?:boolean;left_x:number;left_y:number;right_x:number;right_y:number;left_trigger:number;right_trigger:number};
export type PadTracePoint = {sequence:number;time_ms:number;axes:[number,number,number,number]};
export type OutputPreviewStatus = {generation:number;mouse:MouseTracePoint[];key_mouse?:KeyMousePreview;pad:VirtualPadPreview|null;pad_trace?:PadTracePoint[];pad_time_ms?:number;sample_ms?:number};
export type GamepadTarget = 'none'|'xbox_360'|'dualshock_4'|'dualsense';
export type AimOutput='mouse'|'right_stick'|'both';
export type CurveModel = 'points' | 'bezier';
export type ResponsePoint = [x:number, y:number];
export type MotionBinding={name:string;input:string;output:string;range:number;threshold:number;mode:'hold'|'toggle'|'turbo';turbo_ms:number;curve:ResponsePoint[];curve_model?:CurveModel;curve_bezier?:ResponsePoint[]};
export type FilterStage='raw_gyro'|'before_builtin'|'after_builtin';
export type CustomFilter={api_version:number;id:string;name:string;enabled:boolean;requires_accel?:boolean;stage:FilterStage;source:string;params:Record<string,number>};
export type ImuFilter={smoothing_ms?:number;noise_gate?:number;use_custom_filters?:boolean};
export type FilterStatus={id:string;name:string;stage:FilterStage;enabled:boolean;bypassed:boolean;error:string|null;calls:number;last_us:number;max_us:number};
export type FilterPreview={points:{t:number;input:number[];output:number[]}[];status:FilterStatus};
export type TurnBinding={name:string;input:string;degrees:number;duration_ms:number;output:AimOutput};
export type SensorCalibration={accel_offset:number[];accel_scale:number[];gyro_sign:number[];accel_sign:number[];mounting:number[];gyro_noise_dps:number;accel_noise_g:number;accel_faces:(number|null)[][]};
export type MotionTelemetry={filters?:FilterStatus[];accel_g:number[];accel_fresh:boolean;orientation:number[];orientation_quat?:[number,number,number,number]|null;quantities:number[];rotation_offset:number;rotation_taken:boolean;measured_degrees:number;measurement_peak:number;measuring:string|null;measurement_error:string|null};
export type FilterAxis='both'|'horizontal'|'vertical';
export type ButtonStability={enabled:boolean;inputs:string[];axis:FilterAxis;press:boolean;release:boolean;strength:number;hold_ms:number;recover_ms:number};
export type LeftStickOppositeGain={enabled:boolean;max_gain:number;threshold?:number;suppress_accel?:boolean};
export type MotionConfig={
  button_stability?:ButtonStability;
  smooth_axis?:FilterAxis; euro_axis?:FilterAxis; idle_axis?:FilterAxis; snap_axis?:FilterAxis; brake_axis?:FilterAxis; script_axis?:FilterAxis;
  space:'pitch_yaw'|'pitch_roll'|'yaw_plus_roll'|'player'|'player_lean'|'world'|'world_lean';mode:'pointer'|'steering'|'stick_rotation';
  hold_angles:number[];roll_contribution:number;invert_x:boolean;reset_input:string|null;neutral_input:string|null;
  steering_range:number;steering_exclude_y:boolean;recenter_strength:number;reset_ease_ms:number;drift_correction:boolean;
  smoothing:'ema'|'decay'|'one_euro';decay_threshold:number;one_euro_cutoff:number;one_euro_beta:number;
  angle_snap:number;angle_snap_ease:boolean;brake_strength:number;brake_threshold:number;cutoff_dps:number;recovery_ms:number;noise_gate:number;
  edge:{mode:'off'|'ramp'|'momentum'|'both';zone:number;blend:number;ramp:number;max_dps:number;momentum:number;decay_s:number;gyro_keep:number;horizontal_only:boolean};
  rotation:{stick:'right'|'left';sensitivity:number;deadzone:number;smooth_ms:number;relative:boolean;return_ms:number;takeover:boolean;takeover_dps:number;outer:number};
  flick:{destination?:'follow'|'mouse'|'right_stick';enabled:boolean;only?:boolean;rotate_only?:boolean;rotate_smooth_override?:number;snap_mode?:'none'|'four'|'eight';snap_strength?:number;snap_range_deg?:number;standalone?:boolean;stick:'right'|'left';enable_input:string|null;pause_input?:string|null;deadzone:number;release_ratio?:number;disengage_ms?:number;time_exponent?:number;smooth_ms:number;release_ease:number;forward_deadzone:number;stabilise_ms:number;speed_gate_ms:number;slow_lock:boolean;suppress:'full'|'deadzone'|'off';stick_aim:boolean;aim_sensitivity:number;max_dps:number;vertical_ratio:number};
  left_stick_opposite_gain?:LeftStickOppositeGain;
  trackball:{horizontal_input:string|null;vertical_input:string|null;decay:number};bindings:MotionBinding[];turns:TurnBinding[];custom_filters?:CustomFilter[];
};
export type StickResponsePoint = [travel:number, speed:number, exponent?:number];
export type Gyro = {
  enabled:boolean;
  right_stick_curve?:{enabled?:boolean;linearize_gyro?:boolean;linearize_stick?:boolean;model?:'points'|'bezier';points?:StickResponsePoint[];bezier_points?:ResponsePoint[]};
  jsm_response?:{
    auto_calibrate_gyro?:boolean; mouse_x_axes?:number|null; mouse_y_axes?:number|null;
    smoothing_enabled?:boolean; smooth_time_ms?:number; smooth_threshold_dps?:number; decay_smoothing?:boolean; one_euro?:boolean;
    cutoff_recovery_dps?:number; right_undeadzone_inner?:number; right_undeadzone_outer?:number; right_unpower?:number;
  };
  output:'mouse'|'right_stick'|'ds4_imu'|'dualsense_imu';
  activation:string;
  activation_mode:'hold'|'toggle';
  activation_threshold:number;
  pause_input:string|null;
  counts_per_degree:number;
  stick_full_scale_dps:number;
  sensitivity:number;
  vertical_ratio:number;
  invert_y:boolean;
  timestamp_source:'host'|'sensor';
  ds4_imu_filter?:ImuFilter;
  smoothing_ms:number;
  noise_threshold:number;
  acceleration:{editor_mode?:'shape'|'accel';fast_multiplier:number;start_dps:number;full_dps:number;curve:'linear'|'natural'|'power'|'quadratic'|'sigmoid'|'jump'|'custom'|'bezier';natural_half:number;power_reference:number;power_exponent:number;sigmoid_mid:number;sigmoid_width:number;jump_width:number;points:ResponsePoint[];bezier_points?:ResponsePoint[]};
  motion:MotionConfig;
};
export type StickDirections = 'axis_threshold'|'eight_way';
export type ControllerInputConfig= {lstick_deadzone_square?:number;rstick_deadzone_square?:number;ltrig_digital?:boolean;rtrig_digital?:boolean;deadzone_left?:number;deadzone_right?:number;lstick_directions?:StickDirections;rstick_directions?:StickDirections;lstick_overlap_degrees?:number|null;rstick_overlap_degrees?:number|null;lstick_center:number[];rstick_center:number[];lstick_radial:number[];rstick_radial:number[];ltrig_min:number;ltrig_max:number;rtrig_min:number;rtrig_max:number;digital_triggers:boolean;ltrig_digital_threshold:number;rtrig_digital_threshold:number;trig_hysteresis:number;trig_debounce_ms:number};
export type HapticFilter='balanced'|'legacy'|'minimum_phase'|'direct';
export type HapticTuning={ds_filter:HapticFilter;ds_double:boolean;apex_filter:HapticFilter;ducking:boolean};
export type HapticProbe={session:number;revision:number;running:boolean;complete:boolean;step:number;total:number};
export type AdaptiveTrigger={mode:'game'|'off'|'resistance'|'click'|'bow'|'vibration'|'progressive';sync?:'manual'|'soft'|'full'|'both';start:number;end:number;strength:number;snap:number;frequency:number};
export type FlydigiEffect={mode:'off'|'game'|'resistance'|'break'|'lock'|'pulse'|'buzz'|'vibration'|'progressive'|'bow';
  start:number;strength:number;end?:number;frequency?:number;snap?:number;sync?:AdaptiveTrigger['sync']};
export type CoilMix={enhance:boolean;low_hz:number;high_hz:number;impact:number;triggers:number};
export type FlydigiConfig={model:'apex4'|'apex5'|'apex6';mix?:CoilMix;triggers:[FlydigiEffect,FlydigiEffect]};
export type FeedbackConfig={flydigi?:FlydigiConfig;flydigi_brightness?:number;left_trigger?:AdaptiveTrigger;right_trigger?:AdaptiveTrigger;haptic_tuning?:HapticTuning;rumble_enabled:boolean;rumble_gain:number;lightbar_enabled:boolean;audio_haptics_enabled?:boolean;audio_haptics_gain?:number;feedback_device?:'standard'|'flydigi'|'dual_sense';dualsense_rumble?:boolean;dualsense_triggers?:boolean;dualsense_bt_haptics?:boolean;dualsense_speaker?:boolean};
export type HapticStatus={route:string;input_peak:number[];output_peak:number[];limited_samples:number;ducked_samples:number;missed_deadlines:number;callback_drops:number;max_write_us:number;max_interval_us:number;clock_corrections:number;buffer_target_ms:number;mode_flags:number[];state:string;received_frames:number;sent_packets:number;dropped_frames:number;underrun_samples:number;clipped_samples:number;queued_ms:number;error:string|null};
export type TouchZoneMode='touch'|'mouse'|'swipe'|'off';
export type TouchZones={enabled:boolean;columns:number[];rows:number[];modes:TouchZoneMode[]};
export type SteamPadMode='buttons'|'mouse'|'swipe'|'trigger'|'off'|'zones';
export type SteamSettings={
  modes:[SteamPadMode,SteamPadMode];layouts:[TouchZones,TouchZones];
  force:[number,number];click:[boolean,boolean];motion:[boolean,boolean];trigger_click:boolean;hd:boolean;
};
export type TouchpadConfig={steam?:SteamSettings;zones?:TouchZones;enabled:boolean;passthrough?:boolean;pointer_speed:number;scroll_speed:number;natural_scroll:boolean};
export type TouchContact={pressure?:number;active:boolean;x:number;y:number};
export type JsmFile = {name:string;text:string};
export type TriggerStageMode = 'no_full'|'no_skip'|'no_skip_exclusive'|'may_skip'|'must_skip'|'may_skip_r'|'must_skip_r';
export type TriggerStagesConfig = {left_soft_threshold?:number;right_soft_threshold?:number;left_mode:TriggerStageMode;right_mode:TriggerStageMode;soft_threshold:number;skip_delay_ms:number};
export type GamepadBinding = TriggerSettings & {haptic?:CueStrength;input:string;output:string;threshold?:number};
export type StickCurveMode = 'linear'|'slow'|'fast'|'s_curve'|'points'|'bezier';
export type StickTuning = {sensitivity:number;vertical_ratio:number;preserve_max:boolean;output_square?:number|null};
export type StickCurve = {tuning?:StickTuning;mode:StickCurveMode;points?:ResponsePoint[];bezier?:ResponsePoint[]};
export type StickRegion = 'center' | 'inner' | 'normal' | 'outer';
export type StickZones = {left_inner?:number;right_inner?:number;left_outer:number;right_outer:number;hysteresis:number};
export type RadialSlot={label:string;output:string};
export type RadialMenu={button:string;left:boolean;slots:RadialSlot[]};
export type Profile = {radial_menus?:RadialMenu[];stick_curves?:Partial<Record<'left'|'right',StickCurve>>;trigger_stages?:TriggerStagesConfig;feedback?:FeedbackConfig;touchpad?:TouchpadConfig;input?:ControllerInputConfig;schema_version:number;name:string;virtual_gamepad:GamepadTarget;gamepad_bindings?:GamepadBinding[];stick_deadzone:number;gyro:Gyro;stick_mouse:{enabled:boolean;stick:string;speed:number;deadzone:number;exponent:number;response_points?:ResponsePoint[]|null;response_model?:CurveModel;response_bezier?:ResponsePoint[]};actions:Action[];stick_rebound_ms?:number|null;stick_zones?:StickZones;layer_reset_input?:string|null;layers?:ProfileLayer[]};
export type MappingPatch={removed:string[];removed_pad:string[];pad:GamepadBinding[]};
export type ProfileLayer={patch?:MappingPatch;id:string;name:string;input:string;activation_mode?:'hold'|'toggle';exit_input?:string|null;activation_threshold?:number;activation_hysteresis?:number;settings:Record<string,unknown>;actions:Action[];disabled_inputs:string[]};
export type Entry = {id:string;profile:Profile};
export type Target = {kind:'none'|'restore'}|{kind:'profile';profile_id:string};
export type Shortcut={key:string;ctrl:boolean;alt:boolean;shift:boolean};
export type ShortcutRule={trigger:{kind:'keyboard';key:Shortcut}|{kind:'gamepad';input:string};target:string;return_on_repeat?:boolean};
export type GameSwitching = {cursor_enabled:boolean; cursor_debounce_ms:number; cursor_shown:Target; cursor_hidden:Target; shortcut_rules:ShortcutRule[]};
export type GameLink = {game_id:string; executables:string[]; entry:'default'|'last'|'specific'; profile_id:string};
export type GameDetection = {
  enabled:boolean; auto_start:boolean; on_blur:'keep'|'desktop'|'pause';
  on_exit:'restore'|'desktop'|'stop'|'keep'; desktop_profile:string; links:GameLink[];
};
export type LibraryGame = {id:string; name:string; profile_ids:string[]; default_profile:string|null; last_profile:string|null; use_game_rules:boolean; switching:GameSwitching|null};
export type GameEdit =
  | {kind:'rename'; id:string; name:string}
  | {kind:'move'; profile_ids:string[]; game_id?:string; new_game_name?:string}
  | {kind:'set_default'; id:string; profile_id:string}
  | {kind:'enable_rules'; id:string; enabled:boolean}
  | {kind:'set_rules'; id:string; switching:GameSwitching}
  | {kind:'ungroup'; id:string};
export type IoRates = {
  polling_hz: number;
  output_hz: number;
  sample_rate_mode?: 'Manual' | 'SameAsOutput' | 'TwiceOutput';
  sample_rate_hz?: number;
};
export type HidAckStats = {
  waits: number; wait_p99_us: number; wait_peak_us: number;
  over_5_ms: number; over_20_ms: number; over_50_ms: number; over_100_ms: number;
  release_timeouts: number; protocol: number; driver_version: number[]; release_protected: boolean;
};
export type RecoveryStats = {
  overflows: number; dropped_polls: number; dropped_events: number; output_interruptions: number;
  worker_restarts: number; baselines: number; switches: number; prepare_us: number; prepare_max_us: number;
  commit_us: number; commit_max_us: number; first_cause?: string | null;
  events: { at_ms: number; kind: string; detail: string }[];
};
export type CaptureStats = {
  handoff_max_us:number; queue_peak_events:number; queue_peak_polls?:number; poll_timeouts:number; stale_resyncs:number;
  output_stalls?:number; output_stall_max_us?:number;
  xinput_slot?:number|null; xinput_packets?:number; xinput_fallbacks?:number; xinput_read_max_us?:number;
  stick_pairs?:number; mapping_hz?:number; mapping_ticks?:number; mapping_skipped_ticks?:number;
  output_wait_misses?:number; output_wait_skips?:number; output_wait_max_us?:number;
  output_handoff_max_us?:number; output_no_new_frame?:number;
  status_build_max_us?:number; writer_snapshot_max_us?:number;
  long_intervals_with_status?:number; long_intervals_with_writer_snapshot?:number;
};
export type CrosshairConfig={
  enabled:boolean;shape:'dot'|'cross'|'ring';size:number;color:string;opacity:number;
  mode:'always'|'hold'|'toggle';button:string;monitor:string|null;
};
export type ControllerOverlayConfig={crosshair?:CrosshairConfig;enabled:boolean;obs_enabled?:boolean;content?:'controller'|'key_mouse'|'both';width:number;opacity:number;position:'top_left'|'top_right'|'bottom_left'|'bottom_right';monitor:string|null;follow_motion:boolean};
export type UpdateSource = 'sealos' | 'github';
export type UiBindings = {buttons:number[];swap_sticks:boolean;gesture:number[];start_pad?:number[]|null;stop_pad?:number[]|null;start_function?:number;stop_function:number};
export type ControllerLights={mode:'game'|'solid'|'breathe'|'battery'|'layer'|'rainbow'|'pressure';period_secs:number;player_battery:boolean;color:number[];brightness:number;player:number|null;mic_led:number|null};
export type Notifications = {mapping:boolean;profile:boolean;fault:boolean;battery:boolean;connection:boolean;saved:boolean;software:boolean;plugins:boolean;monitor:string|null};
export type FlydigiInput='auto'|'native'|'sdl';
export type Settings = {shortcuts_enabled?:boolean;flydigi_inputs?:Record<string,FlydigiInput>;game_detection?:GameDetection;auto_start_mapping?:boolean;map_on_connect?:boolean;stop_on_disconnect?:boolean;notifications?:Notifications;close_to_tray?:boolean;battery_threshold?:number;dualsense_lights?:ControllerLights;dualsense_speaker_volume?:number;quick_panels?:boolean;ui_bindings?:UiBindings;onboarding_pending?:boolean;language_selection_pending?:boolean;games?:LibraryGame[];controller_overlay?:ControllerOverlayConfig;mouse_display_sync?:boolean;io_rates?:IoRates;language?:'zh-CN'|'en';update_source?:UpdateSource|null;hide_targets?:Record<string,string>;hide_interfaces?:Record<string,string[]>;hide_overrides?:Record<string,boolean>;auto_hide:boolean;overlay_enabled:boolean;overlay_duration_ms:number;overlay_position:'top_left'|'top_right'|'bottom_left'|'bottom_right';version:number;selected_profile:string;device_path:string;device_profiles?:Record<string,string>;cursor_enabled:boolean;cursor_debounce_ms?:number;cursor_shown:Target;cursor_hidden:Target;shortcut_profile:string|null;shortcut_key:Shortcut|null;shortcut_pad?:string|null;shortcut_rules?:ShortcutRule[]|null;calibrations:Record<string,number[]>;motion_calibrations:Record<string,SensorCalibration>};
export type Device = {steam_controller?:boolean;apex_input?:{sdl_available:boolean;sdl_motion:boolean;native?:{model:number;firmware:number;wireless:boolean;compatible:boolean}|null};touchpads?:number;rumble?:boolean;lightbar?:boolean;id:number;name:string;vendor:number;product:number;path:string;origin:'physical'|'virtual'|'unknown';gyro:boolean;gamepad:boolean;accelerometer:boolean;buttons:string[];open_error?:string};
export type NavCommand='up'|'down'|'left'|'right'|'confirm'|'back'|'edit'|'save'|'sidebar'|'menu'|'previous_zone'|'next_zone';
export type MappingStatus={name:string;input:string;output:string;trigger:NonNullable<TriggerSettings['trigger']>;active:boolean;latched:boolean;reason:string};
export type GyroQuality = {
  interval_us?:number|null;jitter_us?:number|null;
  window:number; elapsed_us:number; received:number; invalid:number; repeated:number; linear:number;
  moving:number; shared_host:number; sensor_advanced:number; integrated:number; ns_batch_integrated:number;
};
export type ImuWindow = {
  latest:number[];mean:number[];stddev:number[];min:number[];max:number[];
  norm_mean:number;norm_stddev:number;count:number;duration_ms:number;age_ms:number;serial:number;
};
export type StageTiming = {
  target_hz:number;
  hz:number;
  samples:number;
  intervals:{count:number;mean_us:number;jitter_us:number;min_us:number;max_us:number}|null;
};
export type PipelineWindow = {
  duration_ms:number;
  input:StageTiming;
  mapping:StageTiming|null;
  output:StageTiming|null;
  dropped_output_records:number;
};
export type SignalPreview = {
  accel?:ImuWindow;
  angular?:ImuWindow;
  time_ms:number;
  gyro:[number,number,number,number,number,number][];
  rumble:[number,number,number][];
};
export type LinearityTest = {
  speeds: [number, number];
  repeats: number;
  compensated: boolean;
  reverse: boolean;
};

export type Status = {
  training?:unknown;
  flydigi?:{model:FlydigiConfig['model']|null;session:number;active:boolean;completed:boolean;error:string|null};
  bt_audio?:{session:number;listening:boolean;recording:boolean;muted:boolean;headset:boolean;level:number;peak:number;clip_ms:number;playing:'speaker'|'headphones'|null;error:string|null};
  light_error?:boolean;
  power?:{connection:'wired'|'wireless'|'bluetooth'|null;percent:number|null;charging:boolean;charged:boolean};
  signal_preview?:SignalPreview;
  curve_probe?: {session_id:string;seeds:number[];push:number;round?:number;centered:boolean;phase:'ready'|'turning'|'finished'|'interrupted'|'returning'} | null;
  mapping?:MappingStatus[];
  mouse_display_sync?:{live:boolean;frame_hz:number;reports_per_frame:number;vrr?:boolean;fallback_hz?:number};
  output_preview?: OutputPreviewStatus | null;
  pad_inner_capture?: {serial: number; chord: string[]};
  pad_outer_capture?: {serial: number; chord: string[]};
  state:string;message:string;profile_id:string|null;profile_name:string|null;device:Device|null;emitting:boolean;mapping_paused?:boolean;binding_capture?:boolean;active_layers?:string[];visibility?:{requested:boolean;active:boolean;hidden_paths:string[];error:string|null};output_backend?:OutputBackend|null;output_gamepad?:GamepadStatus|null;haptic_probe?:HapticProbe|null;feedback?:{active:boolean;awaiting_new_command:boolean;dualsense_warning?:{grips:boolean;speaker:boolean;reason:string};rumble:number[];lightbar:number[]|null;forwarded:number;haptics?:HapticStatus|null};touches?:TouchContact[][];revision:number;reconnects:number;reload_error:string|null;buttons:boolean[];axes:number[];processed_axes?:number[];gyro:number[];calibration_progress:number;motion:MotionTelemetry;input_serial:number;stick_regions?:StickRegion[];pad_region_capture?:{serial:number;chord:string[]};pad_shortcuts?:{input:string;target:string}[];pad_shortcut_events?:{serial:number;index:number}[];pad_shortcut_serial?:number;pad_shortcut_baseline?:number;last_input:string|null;input_chord?:string[];ui_navigation?:boolean;navigation_serial?:number;navigation_events?:{serial:number;command:NavCommand}[];navigation_held?:NavCommand[];stats:{performance_window?:{pipeline?:PipelineWindow;elapsed_ms:number;poll_hz:number;events_hz:number;output_hz:number};sdl_polls?:number;input_events?:number;recovery?:RecoveryStats;gyro_quality?:GyroQuality;gyro_events:number;gyro_hz:number;stale_events:number;invalid_timestamps:number;gaps:number;process_p99_us:number;queue_p99_us:number;queue_max_us?:number;gyro_host_gap_max_us?:number;sdl_poll_max_us?:number;capture?:CaptureStats;feedback_tick_max_us?:number;input_full_batches?:number;input_budget_yields?:number;output_intervals?:number;output_long_intervals?:number;output_interval_max_us?:number;output_flush_max_us?:number;output_overrun_p99_us?:number;mouse_counts:number[];output?:{hid_ack?:[HidAckStats,HidAckStats];paced_motion?:number;trimmed_motion?:number;interruptions?:number;pad_submit_max_us?:number;pad_reports?:number;usb_queue?:{depth:number;peak_depth:number;peak_wait_us:number};queued:number;coalesced_motion:number;mouse_reports:number;keyboard_reports:number;wait_total_us:number;wait_max_us:number;queue_max_us:number}};
};
export type JsmReport={profile:Profile;lines:{file:string;line:number;source:string;status:'converted'|'approximate'|'skipped'|'ignored'|'overridden'|'included';message:string}[];warnings:string[];converted:number;approximate:number;skipped:number};
export type Snapshot = {detected_game?:{id:string;foreground:boolean};game_selection?:[number,string];game_start_blocked?:boolean;devices_ready?:boolean;status:Status;devices:Device[];restart_count:number;engine_ready:boolean;policy_error:string|null;logs:string[]};
export type Workspace = {profiles:Entry[];settings:Settings;snapshot:Snapshot;warnings:string[];data_dir:string};
export type ComponentKind = 'hidmaestro' | 'hidhide' | 'vigem' | 'usbip';
export type RemovalMethod = 'direct' | 'uninstaller' | 'driver' | 'windows';
export type ComponentRemoval = {kind: ComponentKind; method: RemovalMethod};
export type ComponentStatus = {supported?:boolean;vigemPackages?:string[];bundledVersions?:Partial<Record<ComponentKind,string>>;uninstallMethods?:Partial<Record<ComponentKind, RemovalMethod>>;usbip?:{status:string;error:string|null};hidmaestro?:{status:string;error:string|null};hidhide:{status:string;error:string|null};vigem:{status:string;error:string|null};cliAvailable:boolean;controlAvailable:boolean;hidhideSession?:boolean;cloakEnabled:boolean;inverse:boolean;engineAllowed:boolean|null;enginePath:string;hiddenCount:number;managedCount:number;error:string|null;devices:{id:string;name:string;description:string;listed:boolean;managed:boolean;xinputAvailable:boolean;sharedFunctions:number}[]};
export const buttonNames = ['south','east','west','north','back','guide','start','left_stick_click','right_stick_click','left_shoulder','right_shoulder','dpad_up','dpad_down','dpad_left','dpad_right','misc1','right_paddle1','left_paddle1','right_paddle2','left_paddle2','touchpad','misc2','misc3','misc4','misc5','misc6','cap_l','cap_r','grip_l','grip_r'] as const;
export const labels:Record<string,string> = {south:'A / 南键',east:'B / 东键',west:'X / 西键',north:'Y / 北键',back:'View / 返回',guide:'主菜单',start:'Menu / 开始',left_stick_click:'左摇杆按下',right_stick_click:'右摇杆按下',left_shoulder:'LB / 左肩键',right_shoulder:'RB / 右肩键',dpad_up:'方向键 ↑',dpad_down:'方向键 ↓',dpad_left:'方向键 ←',dpad_right:'方向键 →',left_trigger:'LT / 左扳机',right_trigger:'RT / 右扳机',left_stick_up:'左摇杆 ↑',left_stick_down:'左摇杆 ↓',left_stick_left:'左摇杆 ←',left_stick_right:'左摇杆 →',right_stick_up:'右摇杆 ↑',right_stick_down:'右摇杆 ↓',right_stick_left:'右摇杆 ←',right_stick_right:'右摇杆 →',left_paddle1:'左背键 1',right_paddle1:'右背键 1',left_paddle2:'左背键 2',right_paddle2:'右背键 2',touchpad:'触摸板按下'};
for(let n=1;n<=6;n++) labels['misc'+n]='扩展键 '+n;
Object.assign(labels,{touch1:'触摸接触 1',touch2:'触摸接触 2',left_stick_outer:'左摇杆外圈',left_stick_inner:'左摇杆内圈',right_stick_outer:'右摇杆外圈',right_stick_inner:'右摇杆内圈'});
const ringSectorLabels = {
  left_stick_inner_up:'左摇杆内圈 ↑', left_stick_inner_down:'左摇杆内圈 ↓',
  left_stick_inner_left:'左摇杆内圈 ←', left_stick_inner_right:'左摇杆内圈 →',
  right_stick_inner_up:'右摇杆内圈 ↑', right_stick_inner_down:'右摇杆内圈 ↓',
  right_stick_inner_left:'右摇杆内圈 ←', right_stick_inner_right:'右摇杆内圈 →',
  left_stick_outer_up:'左摇杆外圈 ↑', left_stick_outer_down:'左摇杆外圈 ↓',
  left_stick_outer_left:'左摇杆外圈 ←', left_stick_outer_right:'左摇杆外圈 →',
  right_stick_outer_up:'右摇杆外圈 ↑', right_stick_outer_down:'右摇杆外圈 ↓',
  right_stick_outer_left:'右摇杆外圈 ←', right_stick_outer_right:'右摇杆外圈 →',
};
Object.assign(labels, ringSectorLabels);
Object.assign(labels,{
  left_trigger_soft:'LT 轻拉', left_trigger_full:'LT 全拉',
  right_trigger_soft:'RT 轻拉', right_trigger_full:'RT 全拉',
});
export const triggerStageInputs = ['left_trigger_soft','left_trigger_full','right_trigger_soft','right_trigger_full'];
export const swipeInputs = ['touch_swipe_up','touch_swipe_down','touch_swipe_left','touch_swipe_right'];
Object.assign(labels,{touch_swipe_up:'触摸板上滑',touch_swipe_down:'触摸板下滑',touch_swipe_left:'触摸板左滑',touch_swipe_right:'触摸板右滑'});
export const zoneInputs = Array.from({length:12},(_,i)=>(i<6?'touch_zone_':'touch_zone_press_')+(i%6+1));
['触摸区 1','触摸区 2','触摸区 3','触摸区 4','触摸区 5','触摸区 6','触摸区 1 按下','触摸区 2 按下','触摸区 3 按下','触摸区 4 按下','触摸区 5 按下','触摸区 6 按下'].forEach((name,i)=>{labels[zoneInputs[i]]=name});
Object.assign(labels,{cap_l:'左摇杆触摸',cap_r:'右摇杆触摸',grip_l:'左握把感应',grip_r:'右握把感应'});
export const dualTouchInputs = [1,2].flatMap(n=>[...swipeInputs,...zoneInputs].map(pin=>{
  const id=pin.replace('touch_', 'touch'+n+'_');
  const side=n===1?'左板':'右板';
  labels[id]=side+' · '+labels[pin];
  return id;
}));
export const inputs = [...dualTouchInputs,...swipeInputs,...zoneInputs,'touch1','touch2','left_stick_outer','left_stick_inner','right_stick_outer','right_stick_inner',...Object.keys(ringSectorLabels),...buttonNames,'left_trigger','right_trigger',...triggerStageInputs,'left_stick_up','left_stick_down','left_stick_left','left_stick_right','right_stick_up','right_stick_down','right_stick_left','right_stick_right'];
export const chordParts=(value:string)=>value.split('+').map(v=>v.trim()).filter(Boolean);
export const inputLabel=(value:string)=>chordParts(value).map(v=>t(labels[v]??v)).join(' + ');
export const gyroInputs = (value: string) => value.split(/[+|]/).map(input => input.trim());
export function gyroInputLabel(value: string, label = inputLabel) {
  return gyroInputs(value).map(label).join(value.includes('|') ? ' ' + t('或') + ' ' : ' + ');
}
export const mouseOutputs=['mouse:left','mouse:right','mouse:middle','mouse:x1','mouse:x2'];
export const wheelOutputs=['wheel:up','wheel:down','wheel:left','wheel:right'];
export function replaceKeyMouseOutput(current:string,recorded:string) {
  const parts=[...chordParts(recorded),...chordParts(current).filter(part=>part.startsWith('pad:')||part.startsWith('layer:'))];
  return parts.length<=4 ? parts.join('+') : null;
}
export const layerOps={hold:'按住启用层',toggle:'切换层',on:'启用层',off:'退出层',reset:'返回基础层'};
export function layerOutput(part:string,layers:ProfileLayer[]=[]){
  const [,op,id]=part.split(':');
  const name=layers.find(layer=>layer.id===id)?.name;
  return t(layerOps[op as keyof typeof layerOps]??'配置层')+(name?' · '+name:'');
}
export const outputLabel = (value:string):string => chordParts(value).map(part=>part.startsWith('layer:')?layerOutput(part):part.startsWith('pad:') ? t('虚拟手柄')+' · '+padOutputLabel(part,control=>t(labels[control]??control)) : part.startsWith('key:') ? ({SPACE:'空格',ENTER:'回车',ESC:'Esc'}[part.slice(4)] || keyboardKeys.find(key=>key.name===part.slice(4))?.label || part.slice(4)) : ({'mouse:left':'鼠标左键','mouse:right':'鼠标右键','mouse:middle':'鼠标中键','mouse:x1':'鼠标侧键 1','mouse:x2':'鼠标侧键 2','wheel:up':'滚轮向上','wheel:down':'滚轮向下','wheel:left':'滚轮向左','wheel:right':'滚轮向右'}[part] || part)).map(t).join(' + ');
export const targetValue = (t:Target) => t.kind === 'profile' ? t.profile_id : t.kind;
export const targetFrom = (s:string):Target => s==='none'||s==='restore' ? {kind:s} : {kind:'profile',profile_id:s};
