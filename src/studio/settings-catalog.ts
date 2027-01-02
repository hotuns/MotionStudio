import type {GameTab} from './game-tabs';

export type SettingTarget = {path: string; label: string; tab: GameTab; section: string; keywords?: string};
export type SettingRequest = SettingTarget & {serial: number};
const group = (tab: GameTab, section: string, prefix: string, fields: [string, string, string?][]): SettingTarget[] =>
  fields.map(([key, label, keywords])=>({path:prefix + key, label, tab, section, keywords}));

export const settingsCatalog: SettingTarget[] = [
  ...group('motion','motion-main','gyro.',[
    ['enabled','启用体感'], ['output','体感输出','DS4 DualSense PS5 传感器直通 HIDMaestro USB/IP IMU'],
  ]),
  ...group('motion','motion-activation','gyro.',[
    ['activation','开启按键','任意按下 同时按下 多键触发方式'], ['activation_mode','开启方式'], ['pause_input','按住暂停'], ['activation_threshold','扳机与摇杆阈值'],
  ]),
  ...group('motion','motion-sensitivity','gyro.',[
    ['sensitivity','体感灵敏度'], ['vertical_ratio','垂直灵敏度比例'],
  ]),
  ...group('motion','motion-sensitivity','gyro.motion.left_stick_opposite_gain.',[
    ['enabled','左摇杆反向增益','反向 对向 左摇杆 陀螺仪 体感 水平 yaw'], ['max_gain','反向增益强度','反向增益倍率 左摇杆 陀螺仪'],
    ['threshold','反向增益触发阈值','触发阈值 左摇杆 反向增益 移动键 响应曲线'],
    ['suppress_accel','反向增益时关闭该侧加速度','反向增益 关闭加速度 抑制加速度 加速度互斥 不叠加速度 叠加'],
  ]),
  ...group('motion','motion-smoothing','gyro.motion.button_stability.',[
    ['enabled','按键防抖（开火/开镜时稳住准星）','按键扰动抑制'],['strength','按键防抖强度','扰动抑制强度'],['axis','抑制作用轴'],
  ]),
  ...group('motion','motion-smoothing','gyro.jsm_response.',[['cutoff_recovery_dps','完全恢复转速']]),
  ...group('motion','motion-direction','gyro.jsm_response.',[
    ['mouse_x_axes','水平瞄准输入轴','MOUSE_X_FROM_GYRO_AXIS'], ['mouse_y_axes','垂直瞄准输入轴','MOUSE_Y_FROM_GYRO_AXIS'],
  ]),
  ...group('motion','motion-filters','gyro.jsm_response.',[['auto_calibrate_gyro','自动校准陀螺仪偏移','AUTO_CALIBRATE_GYRO']]),
  ...group('motion','motion-direction','gyro.',[['invert_y','反转垂直方向']]),
  ...group('motion','motion-direction','gyro.motion.',[
    ['space','体感坐标','PLAYER_TURN PLAYER_LEAN WORLD_TURN WORLD_LEAN YAW_PLUS_ROLL'], ['invert_x','反转水平方向'], ['roll_contribution','歪手柄参与水平转向','横滚参与水平转向'], ['hold_angles','习惯握持角度'],
  ]),
  ...group('motion','motion-posture','gyro.motion.',[
    ['mode','控制方式'], ['reset_input','姿态归零按键'], ['neutral_input','设置正前方按键'],
    ['steering_range','达到满杆的转角'], ['recenter_strength','自动回中强度'], ['reset_ease_ms','手动归零过渡时间'], ['steering_exclude_y','只控制水平轴'],
    ['rotation.stick','旋转哪个摇杆'], ['rotation.sensitivity','旋转倍率'], ['rotation.deadzone','旋转死区'], ['rotation.smooth_ms','拇指方向稳定时间'],
    ['rotation.relative','相对模式：逐渐返回拇指方向'], ['rotation.return_ms','回归时间'], ['rotation.takeover','手腕转动时接管瞄准方向'],
    ['rotation.takeover_dps','体感接管速度'], ['rotation.outer','外圈交还拇指阈值'],
  ]),
  ...group('motion','motion-direction-stability','gyro.motion.trackball.',[
    ['horizontal_input','保持水平惯性'], ['vertical_input','保持垂直惯性'], ['decay','惯性衰减'],
  ]),
  ...group('motion','motion-acceleration','gyro.acceleration.',[
    ['fast_multiplier','快甩倍率','满速上限倍率 快速转动倍率 转动加速 高速加速'], ['start_dps','加速起点','慢速 1x 平台 RawAccel'], ['full_dps','达到最高倍率','参考满速转速'], ['curve','体感响应曲线','加速度曲线 线性 缓慢 激进 S 型 自定义曲线 同步右摇杆曲线 高速加速'],
    ['natural_half','达到半程加速的速度','达到半程倍率的速度'], ['power_reference','基准转速','参考转速'], ['power_exponent','加速弯度','幂指数'], ['sigmoid_mid','主要提速中点','过渡中点'],
    ['sigmoid_width','提速过渡跨度','过渡宽度'], ['jump_width','切换过渡宽度','跳变过渡宽度'], ['points','自定义控制点'],
    ['bezier_points','贝塞尔加速曲线','Bézier Bezier'],
  ]),
  ...group('motion','motion-smoothing','gyro.',[['smoothing_ms','平滑时间']]),
  ...group('motion','motion-smoothing','gyro.jsm_response.',[
    ['decay_smoothing','前置平滑方式'], ['smooth_time_ms','平滑窗口'], ['smooth_threshold_dps','平滑阈值'], ['smoothing_enabled','前置平滑'], ['one_euro','智能防抖（One Euro）','One Euro 自适应滤波'],
  ]),
  ...group('motion','motion-smoothing','gyro.motion.',[
    ['smoothing','平滑方式','智能防抖 One Euro 自适应滤波'], ['decay_threshold','退出平滑的转速'], ['one_euro_cutoff','静止稳度（截止频率）','最低截止频率'], ['one_euro_beta','快甩跟手度','速度响应系数'],
  ]),
  ...group('motion','motion-smoothing','gyro.',[['noise_threshold','静止微抖过滤','静止抑制']]),
  ...group('motion','motion-smoothing','gyro.motion.',[['noise_gate','底噪过滤倍率','实测噪声抑制宽度'], ['cutoff_dps','死区'], ['recovery_ms','离开死区后的恢复时间']]),
  ...group('motion','motion-direction-stability','gyro.motion.',[['brake_strength','减速刹车强度'], ['brake_threshold','刹车触发减速量']]),
  ...group('motion','motion-direction-stability','gyro.motion.',[['angle_snap','体感吸附角度','水平／垂直吸附角'], ['angle_snap_ease','柔和进入角度吸附'], ['snap_axis','吸附方向','吸附作用轴 水平优先 垂直优先']]),
  ...group('motion','motion-drift','gyro.motion.',[['drift_correction','使用重力修正姿态漂移']]),
  ...group('motion','motion-smoothing','gyro.motion.',[['smooth_axis','平滑作用轴'],['euro_axis','One Euro 作用轴'],['button_stability.inputs','触发按键','按键扰动抑制']]),
  ...group('motion','motion-smoothing','gyro.jsm_response.',[['smoothing_enabled','防抖预设','轻微 均衡 更稳 自定义']]),
  ...group('motion','motion-smoothing','gyro.motion.',[['idle_axis','死区作用轴']]),
  ...group('motion','motion-direction-stability','gyro.motion.',[['brake_axis','刹车作用轴']]),
  ...group('motion','motion-filters','gyro.motion.',[['script_axis','屏幕坐标脚本作用轴']]),
  ...group('motion','motion-bindings','gyro.motion.',[['bindings','体感动作','倾斜 甩动 探头']]),
  ...group('motion','motion-filters','gyro.',[['timestamp_source','采样时钟'], ['motion.custom_filters','自定义滤波']]),
  ...group('motion','motion-ds4-filters','gyro.ds4_imu_filter.',[
    ['smoothing_ms','直通平滑时间'], ['noise_gate','直通噪声抑制倍率'], ['use_custom_filters','直通应用原始角速度脚本','Rhai'],
  ]),
  ...group('motion','motion-calibration','gyro.',[
    ['stick_full_scale_dps','游戏满杆角速度','满杆角速度 满杆速度 转角校准'], ['counts_per_degree','每度鼠标移动量','基础鼠标计数 转角校准'],
  ]),
  ...group('sticks','stick-deadzone','input.',[['deadzone_left','左摇杆输入死区'], ['deadzone_right','右摇杆输入死区']]),
  ...group('sticks','stick-deadzone','input.',[
    ['lstick_deadzone_square','左摇杆死区形状','中心死区 圆角矩形'],['rstick_deadzone_square','右摇杆死区形状','中心死区 圆角矩形'],
  ]),
  ...group('sticks','stick-curves','stick_curves.',[
    ['left.tuning.output_square','左摇杆输出边界','矩形程度 圆形'],['right.tuning.output_square','右摇杆输出边界','矩形程度 圆形'],
  ]),
  ...group('sticks','stick-curves','stick_curves.',[
    ['left','左摇杆响应曲线','分段曲线 贝塞尔曲线'], ['right','右摇杆响应曲线','分段曲线 贝塞尔曲线'],
  ]),
  ...group('sticks','stick-antideadzone','gyro.',[
    ['jsm_response.right_undeadzone_inner','右摇杆内反死区','反死区 内死区补偿'],
    ['jsm_response.right_undeadzone_outer','右摇杆外反死区','反死区 外死区补偿'],
  ]),
  ...group('compensation','game-linear-compensation','gyro.',[
    ['right_stick_curve.linearize_gyro','应用到体感','线性补偿 体感瞄准 快速转向'],
    ['right_stick_curve.linearize_stick','应用到右摇杆','线性补偿 矫正实体摇杆输出'],
    ['right_stick_curve.enabled','游戏摇杆响应','分段曲线 线性补偿 游戏内曲线校准 标准 动态'],
    ['right_stick_curve.points','游戏曲线点'], ['right_stick_curve.bezier_points','游戏贝塞尔曲线','Bézier Bezier'],
    ['jsm_response.right_unpower','游戏视角加速指数','右摇杆响应指数'],
  ]),
  ...group('sticks','stick-zones','input.',[['lstick_directions','左摇杆方向判定'], ['lstick_overlap_degrees','左摇杆斜向重叠角度'], ['rstick_directions','右摇杆方向判定'], ['rstick_overlap_degrees','右摇杆斜向重叠角度']]),
  ...group('sticks','stick-calibration','input.',[['lstick_center','左摇杆中心偏移'], ['rstick_center','右摇杆中心偏移'], ['lstick_radial','左摇杆圆周倍率'], ['rstick_radial','右摇杆圆周倍率']]),
  ...group('sticks','stick-deadzone','stick_zones.',[['left_inner','左摇杆内圈上限'], ['right_inner','右摇杆内圈上限'], ['left_outer','左摇杆外圈阈值'], ['right_outer','右摇杆外圈阈值']]),
  ...group('sticks','stick-deadzone','stick_zones.',[['hysteresis','切换防抖缓冲','区域切换回差']]),
  ...group('sticks','stick-curves','stick_curves.',[
    ['left.tuning.sensitivity','左摇杆灵敏度'],['left.tuning.vertical_ratio','左摇杆垂直比例'],['left.tuning.preserve_max','推到底强制满速（100%）','左摇杆 保留满杆输出'],
    ['right.tuning.sensitivity','右摇杆灵敏度'],['right.tuning.vertical_ratio','右摇杆垂直比例'],['right.tuning.preserve_max','推到底强制满速（100%）','右摇杆 保留满杆输出'],
  ]),
  ...group('sticks','stick-deadzone','', [['stick_rebound_ms','防回弹窗口','启用摇杆防回弹']]),
  ...group('sticks','stick-mouse','stick_mouse.',[['enabled','启用摇杆鼠标'], ['stick','摇杆鼠标使用的摇杆'], ['speed','摇杆指针速度','最大移动速度'], ['exponent','摇杆鼠标响应'], ['response_points','摇杆鼠标响应曲线']]),
  ...group('flick','flick-main','gyro.motion.flick.',[
    ['enabled','启用快速转向','Flick Stick 拨动 转动'], ['only','仅拨动','FLICK_ONLY'], ['rotate_only','仅转动','ROTATE_ONLY'],
    ['stick_aim','连续瞄准','配套摇杆瞄准'], ['stick','使用的摇杆','拨动使用的摇杆'], ['destination','快速转向输出','Flick Stick FLICK_STICK_OUTPUT'],
  ]),
  ...group('flick','flick-angles','gyro.motion.flick.',[
    ['deadzone','拨动转身阈值','转动阈值 外圈 满速推幅'], ['forward_deadzone','正前方死角'], ['snap_mode','拨动角度吸附','FLICK_SNAP_MODE'],
    ['snap_range_deg','吸附角度范围','吸附范围'], ['snap_strength','拨动角度吸附强度','FLICK_SNAP_STRENGTH'],
    ['smooth_ms','180° 转身耗时','180° 基准释放时间 转角释放时间 转身完成时间'], ['time_exponent','按转角调整时间','拨动时间指数 FLICK_TIME_EXPONENT'],
  ]),
  ...group('flick','flick-angles','gyro.motion.flick.',[['rotate_smooth_override','慢转防抖阈值','外圈转动平滑阈值 ROTATE_SMOOTH_OVERRIDE']]),
  ...group('flick','flick-conditions','gyro.motion.flick.',[
    ['standalone','关闭体感时也启用'], ['enable_input','按住启用（不设置则常开）'], ['pause_input','按住暂停快速转向','按住暂停拨动 暂停摇杆瞄准'], ['suppress','原始摇杆输出'],
  ]),
  ...group('flick','flick-aim','gyro.motion.flick.',[['aim_sensitivity','摇杆瞄准倍率'], ['max_dps','连续瞄准基础转速'], ['vertical_ratio','摇杆纵向比例']]),
  ...group('flick','flick-turns','gyro.motion.',[['turns','定角转身','180度 一键转身']]),
  ...group('triggers','trigger-stages','trigger_stages.',[
    ['left_mode','左扳机全拉模式'], ['right_mode','右扳机全拉模式'], ['left_soft_threshold','左扳机轻拉阈值','随扳机移动触发轻拉'], ['right_soft_threshold','右扳机轻拉阈值','随扳机移动触发轻拉'], ['skip_delay_ms','快速全拉时间窗'],
  ]),
  ...group('triggers','adaptive-triggers','feedback.',[
    ['left_trigger','L2 左扳机效果','DualSense 自适应扳机 阻力 拉弓 振动'], ['right_trigger','R2 右扳机效果','DualSense 自适应扳机 阻力 拉弓 振动'],
  ]),
  ...group('triggers','trigger-input','input.',[
    ['ltrig_min','左扳机起始死区','左扳机最小原始值'], ['ltrig_max','左扳机满程位置','左扳机最大原始值 有效行程 短行程'], ['rtrig_min','右扳机起始死区','右扳机最小原始值'], ['rtrig_max','右扳机满程位置','右扳机最大原始值 有效行程 短行程'],
  ]),
  ...group('triggers','trigger-digital','input.',[
    ['ltrig_digital','左扳机数字模式'], ['rtrig_digital','右扳机数字模式'], ['ltrig_digital_threshold','左扳机数字阈值'], ['rtrig_digital_threshold','右扳机数字阈值'], ['trig_hysteresis','松开防抖缓冲','扳机数字回差'], ['trig_debounce_ms','扳机松开防抖时间'],
  ]),
  ...group('touch','touch-general','touchpad.',[['passthrough','触摸板透传'], ['enabled','启用触摸板鼠标'], ['pointer_speed','触摸板指针速度'], ['scroll_speed','触摸板滚动速度'], ['natural_scroll','自然滚动']]),
  ...group('feedback','feedback-general','feedback.',[
    ['rumble_enabled','回传普通游戏震动'], ['rumble_gain','普通震动强度'], ['lightbar_enabled','回传游戏灯光'],
    ['dualsense_bt_haptics','DualSense 原生反馈'], ['audio_haptics_enabled','跟随 DualSense 触觉反馈','飞智 八爪鱼 6 Pro APEX 6 Pro DS5'],
    ['audio_haptics_gain','音圈触觉强度'], ['preview','一键体验震动','自定义震动'],
  ]),
];

export const settingForLabel = (label: string) => settingsCatalog.find(setting=>setting.label === label);
