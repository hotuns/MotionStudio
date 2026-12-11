import {isSensorOutput,sensorOutputLabel} from '../sensor-passthrough';
import {memo} from 'react';
import {Range, Toggle} from './Controls';
import {usesJsmAim} from '../motion-presets';
import type {ImuFilter, FilterStatus, Gyro, Profile} from '../types';
import {useLanguage} from '../i18n';
import styles from './MotionControls.module.css';
import {FilterAxisChoice, MotionControlModeChoice, MotionPostureControls, MotionBehavior, AccelerationSettings, StabilitySettings, MotionChoice, MotionOutputChoice, MotionCalibrationSettings} from './AdvancedMotion';
import {CustomFilters} from './CustomFilters';
import {MotionActionList} from './MotionActionList';
import {gyroInputs} from '../types';
import {GyroBindingInput} from './GyroBindingInput';
import {SettingField, SettingLabel, SettingSection, settingStyles, useSettingUiMode} from './SettingLayout';

type Update=(update:(profile:Profile)=>void)=>void;

export type MotionSettingsInputs = {
  split:boolean;
  missingImu:boolean;
  deviceNoise?:number;
  bindingLocked:boolean;
  onOpenDevice:()=>void;
  onPreviewOutput:()=>void;
  filtersRunning:boolean;
  filterStatuses?:FilterStatus[];
  onMotionAction:(action:string)=>void;
};

const analogActivationInputs = new Set([
  'left_trigger', 'right_trigger',
  'left_stick_up', 'left_stick_down', 'left_stick_left', 'left_stick_right',
  'right_stick_up', 'right_stick_down', 'right_stick_left', 'right_stick_right',
]);

export const MotionSettings = memo(function MotionSettings({profile,profileId,update,split,missingImu,
  bindingLocked,onOpenDevice,onPreviewOutput,filtersRunning,filterStatuses,onMotionAction,deviceNoise,
  canMeasure,onOpenCalibration}: MotionSettingsInputs & {
  profile:Profile; profileId:string; update:Update; canMeasure:boolean; onOpenCalibration:()=>void;
}) {
  useLanguage();
  const pro = useSettingUiMode() === 'pro';
  const gyro=profile.gyro;
  const output=gyro.output;
  const passthrough=isSensorOutput(output);
  const jsm=usesJsmAim(gyro);
  const sensorFilter=gyro.ds4_imu_filter;
  const setGyro=<K extends keyof Gyro>(key:K,value:Gyro[K])=>update(draft=>{draft.gyro[key]=value;});
  const setSensorFilter=(change:ImuFilter)=>update(draft=>{
    draft.gyro.ds4_imu_filter={...draft.gyro.ds4_imu_filter,...change};
  });
  const activation=gyro.activation==='always'?'always':gyro.activation_mode;
  const masterMode: 'off' | 'always' | 'hold' | 'toggle' = !gyro.enabled ? 'off' : activation;
  const passTouch=profile.virtual_gamepad==='dualsense' && !!profile.touchpad?.passthrough;
  const steering=gyro.motion.mode==='steering';
  const boundInputs=[
    ...(activation!=='always'?gyroInputs(gyro.activation):[]),
    ...gyroInputs(gyro.pause_input??''),
  ];
  const hasAnalogTriggerOrStick=boundInputs.some(k=>analogActivationInputs.has(k));

  function selectMasterMode(mode: 'off' | 'always' | 'hold' | 'toggle') {
    if (mode === masterMode) return;
    if (mode === 'off') {
      setGyro('enabled', false);
      return;
    }
    update(draft => {
      draft.gyro.enabled = true;
      draft.gyro.activation_mode = mode === 'always' ? 'hold' : mode;
      if (mode === 'always') {
        draft.gyro.activation = 'always';
      } else if (draft.gyro.activation === 'always') {
        const paused = gyroInputs(draft.gyro.pause_input ?? '');
        draft.gyro.activation = ['left_trigger', 'left_shoulder', 'right_trigger', 'right_shoulder', 'south']
          .find(input => !paused.includes(input))!;
      }
    });
  }

  const showOutputChoice = gyro.enabled && (profile.virtual_gamepad !== 'none' || gyro.output !== 'mouse');
  const showControlMode = gyro.enabled && pro && !passthrough && (profile.virtual_gamepad !== 'none' || gyro.motion.mode !== 'pointer');

  return <div className={settingStyles.page}>
    <section className={styles.gyroPrimaryCard} data-enabled={gyro.enabled} data-setting-section="motion-main" aria-label="体感设置">
      <div className={styles.gyroHeaderTop}>
        <div className={styles.gyroModeWrap}>
          <SettingField label="体感开关" path={['gyro.enabled', 'gyro.activation', 'gyro.activation_mode']} disabled={bindingLocked}>
            <div className={styles.gyroModeControl}>
              <SettingLabel label="体感开关" help={passthrough ? '开启后按所选方式，把校准后的体感数据直接传给虚拟手柄。' : '选择体感何时生效：关闭、始终开启、按住按键时开启，或按一下切换开关。'}/>
              <div className={styles.activationModes} role="group" aria-label="体感开启方式">
                {(
                  [
                    ['off', '关闭'],
                    ['always', '始终开启'],
                    ['hold', '按住开启'],
                    ['toggle', '按一下切换'],
                  ] as const
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    className="secondary-btn"
                    aria-pressed={mode === masterMode}
                    disabled={bindingLocked}
                    onClick={() => selectMasterMode(mode)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </SettingField>
        </div>
        {gyro.enabled && (pro || passthrough) && (
          <button type="button" className="secondary-btn" onClick={passthrough ? onOpenDevice : onPreviewOutput}>
            {passthrough ? '打开设备校准' : '查看输出预览'}
          </button>
        )}
      </div>
      {(showOutputChoice || showControlMode) && (
        <div className={styles.gyroHeaderBody}>
          <div className={settingStyles.fieldGrid}>
            {showOutputChoice && <MotionOutputChoice profile={profile} update={update} disabled={bindingLocked}/>}
            {showControlMode && <MotionControlModeChoice profile={profile} update={update} disabled={bindingLocked}/>}
          </div>
        </div>
      )}
      {gyro.enabled && (
        <div className={styles.gyroHeaderBody} data-setting-section="motion-activation">
          <SettingField label="开启与暂停按键" path={['gyro.activation', 'gyro.pause_input']} disabled={bindingLocked}>
            <div className={activation === 'toggle' ? settingStyles.fieldGrid : undefined}>
              {activation !== 'always' && (
                <GyroBindingInput field="activation" value={gyro.activation} passTouch={passTouch}
                  blocked={activation === 'toggle' ? gyro.pause_input : null} split={split} locked={bindingLocked}
                  onChange={value => update(draft => {
                    const g = draft.gyro;
                    g.activation = value;
                    if (activation === 'hold' && g.pause_input) {
                      const enabled = gyroInputs(value);
                      const remaining = gyroInputs(g.pause_input).filter(input => !enabled.includes(input));
                      g.pause_input = remaining.join(g.pause_input.includes('|') ? '|' : '+') || null;
                    }
                  })}/>
              )}
              {activation !== 'hold' && (
                <GyroBindingInput field="pause_input" value={gyro.pause_input} passTouch={passTouch}
                  blocked={gyro.activation} split={split} locked={bindingLocked}
                  onChange={value => setGyro('pause_input', value || null)}/>
              )}
            </div>
          </SettingField>
          {hasAnalogTriggerOrStick && (
            <Range label="扳机与摇杆阈值" value={gyro.activation_threshold}
              min={0} max={0.95} step={0.05} onChange={value => setGyro('activation_threshold', value)}/>
          )}
        </div>
      )}
      {gyro.enabled && !passthrough && gyro.motion.mode !== 'stick_rotation' && (
        <div className={styles.gyroHeaderBody} data-setting-section="motion-sensitivity">
          <div className={settingStyles.fieldGrid}>
            <Range label="体感灵敏度" value={gyro.sensitivity} min={0.1} max={10} step={0.1} unit="×"
              onChange={value => setGyro('sensitivity', value)} help="转得太慢就调高，容易转过头就调低。"/>
            {(!steering || !gyro.motion.steering_exclude_y) && (
              <Range label="垂直灵敏度比例" value={gyro.vertical_ratio} min={0.1} max={2} step={0.05} unit="×"
                onChange={value => setGyro('vertical_ratio', value)}/>
            )}
          </div>
          {jsm && gyro.motion.edge.mode !== 'off' && (
            <p className={settingStyles.notice}>此配置的边缘自动转身只在旧版角速度瞄准下生效。</p>
          )}
        </div>
      )}
      {gyro.enabled && pro && !passthrough && !jsm && (
        <MotionPostureControls profile={profile} update={update}/>
      )}
    </section>
    {passthrough&&<SettingSection id="motion-sensor" title={sensorOutputLabel(output)} defaultOpen>
      <p className={styles.hint}>{output==='dualsense_imu'
        ?'把校准后的体感数据直接传给虚拟 DualSense，适合原生支持 DualSense 体感的游戏或 Steam 输入。'
        :'把校准后的体感数据直接传给虚拟 DualShock 4，适合原生支持 DS4 体感的游戏或 Steam 输入。'}</p>
      {missingImu&&<p className={settingStyles.notice}>传感器直通需要手柄同时提供陀螺仪和加速度计数据。</p>}
      {pro && <SampleClock value={gyro.timestamp_source} onChange={value=>setGyro('timestamp_source',value)}/>}
    </SettingSection>}
    {gyro.enabled&&!passthrough&&<>
        {!steering&&<AccelerationSettings profile={profile} update={update}/>}
        {pro && <StabilitySettings profile={profile} update={update} onOpenDevice={onOpenDevice} deviceNoise={deviceNoise}/>}
        {pro && <MotionBehavior profile={profile} update={update}/>}
    </>}
    <MotionCalibrationSettings profile={profile} update={update}
      canMeasure={canMeasure} onOpenCalibration={onOpenCalibration}/>
    {!passthrough && (pro || gyro.motion.bindings.length > 0) && (
      <MotionActionList kind="motion" profile={profile} blocked={bindingLocked} update={update}/>
    )}
    {pro && gyro.enabled&&<>
      <SettingSection key={passthrough?'ds4':'aim'} id={passthrough?'motion-ds4-filters':'motion-filters'}
        title={passthrough?'直通滤波':'采样与自定义滤波'} defaultOpen={passthrough} lazy={!passthrough}
        summary={!passthrough&&<>{gyro.motion.custom_filters?.filter(filter=>!steering||filter.stage==='raw_gyro').length??0} 个滤波器</>}>
        {passthrough?<>
          <p className={styles.hint}>数据发给虚拟手柄前，可以先对陀螺仪做平滑或降噪；加速度计保持设备校准结果。</p>
          <div className={settingStyles.fieldGrid}>
            <Range label="直通平滑时间" value={sensorFilter?.smoothing_ms??0} min={0} max={120} step={1} unit=" ms"
            onChange={smoothing_ms=>setSensorFilter({smoothing_ms})}
            help="数值越大越稳，但快速甩手会略微发黏。设为 0 关闭。"/>
            <Range label="直通噪声抑制倍率" value={sensorFilter?.noise_gate??0} min={0} max={5} step={0.1} unit="×"
            onChange={noise_gate=>setSensorFilter({noise_gate})}
            help="根据静止校准测出的底噪过滤手部微抖。设为 0 关闭。"/>
          </div>
          <Toggle label="直通应用原始角速度脚本" value={sensorFilter?.use_custom_filters??false}
            onChange={use_custom_filters=>setSensorFilter({use_custom_filters})}
            help="直通时启用下方勾选的 Rhai 自定义滤波脚本。"/>
        </>:<SampleClock value={gyro.timestamp_source} onChange={value=>setGyro('timestamp_source',value)}/>}
        {jsm&&<Toggle label="自动校准陀螺仪偏移" value={gyro.jsm_response?.auto_calibrate_gyro??false}
          onChange={v=>update(p=>{p.gyro.jsm_response={...p.gyro.jsm_response,auto_calibrate_gyro:v};})}
          help="手柄静止时自动修正残留漂移（默认关闭）。"/>}
        {!passthrough&&!steering&&<FilterAxisChoice profile={profile} update={update} field="script_axis" label="屏幕坐标脚本作用轴"/>}
        <SettingField label="自定义滤波" path="gyro.motion.custom_filters"><SettingLabel label="自定义滤波"/>
          <CustomFilters key={profileId} profile={profile} update={update} embedded rawGyroOnly={passthrough||steering}
            running={(!passthrough||!!sensorFilter?.use_custom_filters)&&filtersRunning}
            statuses={filterStatuses}
            onReset={()=>onMotionAction('reset_filters')}/>
        </SettingField>
      </SettingSection>
    </>}
  </div>;
});

function SampleClock({value,onChange}:{value:Gyro['timestamp_source'];onChange:(value:Gyro['timestamp_source'])=>void}) {
  return <MotionChoice label="采样时钟" value={value}
    options={[["host","SDL 事件时间戳（推荐）"],["sensor","传感器时间戳"]]}
    onChange={next=>onChange(next as Gyro['timestamp_source'])}/>;
}

