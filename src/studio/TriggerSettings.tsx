import type {Profile, TriggerStageMode, TriggerStagesConfig} from '../types';
import {t} from '../i18n';
import {Range, Toggle} from './Controls';
import {SettingField,SettingLabel,SettingSection,settingStyles,useSettingUiMode} from './SettingLayout';
import type {MotionUpdate} from './AdvancedMotion';
import {TriggerInputSettings} from './ControllerInputSettings';
import styles from './MotionControls.module.css';

const triggerModes: Record<TriggerStageMode, string> = {
  no_full: '仅轻拉',
  no_skip: '全拉时保留轻拉',
  no_skip_exclusive: '全拉时替换轻拉',
  may_skip: '快速全拉跳过轻拉，慢拉可叠加',
  must_skip: '仅快速拉到底触发全拉',
  may_skip_r: '轻拉立即响应，快速全拉时替换',
  must_skip_r: '轻拉立即响应，仅快拉可切换',
};
const simpleTriggerModes: TriggerStageMode[] = ['no_full', 'no_skip', 'no_skip_exclusive'];
const stageDefaults: TriggerStagesConfig = {
  left_mode:'no_skip', right_mode:'no_skip', soft_threshold:0.25, skip_delay_ms:150,
};
const modesFor = (pro: boolean, current: TriggerStageMode): TriggerStageMode[] =>
  pro
    ? (Object.keys(triggerModes) as TriggerStageMode[])
    : simpleTriggerModes.includes(current)
      ? simpleTriggerModes
      : [...simpleTriggerModes, current];

export function TriggerSettings({profile, layerMode, update, onEditBase}: {
  profile: Profile;
  layerMode: boolean;
  update: MotionUpdate;
  onEditBase: () => void;
}) {
  const pro = useSettingUiMode() === 'pro';
  const stage = profile.trigger_stages ?? stageDefaults;
  const updateStages = (patch: Partial<TriggerStagesConfig>) => update(draft => {
    draft.trigger_stages = {...(draft.trigger_stages ?? stageDefaults), ...patch};
  });
  const skipping = [stage.left_mode, stage.right_mode].some(mode => mode.startsWith('may_skip') || mode.startsWith('must_skip'));
  return <div className={settingStyles.page}>
    <SettingSection id="trigger-stages" title="扳机轻拉与全拉" defaultOpen summary={layerMode?'基础层共用':'轻拉与全拉'}>
      <p className={styles.hint}>在动作映射里可以分别给 LT / RT 的「轻拉」和「全拉」绑不同按键（比如轻拉瞄准、按到底屏息）。全拉点按校准后的最大行程判定。</p>
      {layerMode && <div className="studio-actions">
        <p className={styles.hint}>双段扳机规则只在基础层设置，所有配置层共用。</p>
        <button type="button" className="secondary-btn" onClick={onEditBase}>编辑基础层</button>
      </div>}
      <fieldset className="studio-content" disabled={layerMode}>
        <div className={settingStyles.fieldGrid}>
          <SettingField label="左扳机全拉模式"><div className="studio-field">
            <SettingLabel label="左扳机全拉模式"/>
            <select aria-label="左扳机全拉模式" value={stage.left_mode}
              onChange={event => updateStages({left_mode: event.currentTarget.value as TriggerStageMode})}>
              {modesFor(pro, stage.left_mode).map(mode => <option key={mode} value={mode}>{t(triggerModes[mode])}</option>)}
            </select>
          </div></SettingField>
          <SettingField label="右扳机全拉模式"><div className="studio-field">
            <SettingLabel label="右扳机全拉模式"/>
            <select aria-label="右扳机全拉模式" value={stage.right_mode}
              onChange={event => updateStages({right_mode: event.currentTarget.value as TriggerStageMode})}>
              {modesFor(pro, stage.right_mode).map(mode => <option key={mode} value={mode}>{t(triggerModes[mode])}</option>)}
            </select>
          </div></SettingField>
        </div>
        {(pro || stage.soft_threshold < 0) && <Toggle label="随扳机移动触发轻拉" value={stage.soft_threshold < 0}
          onChange={enabled => updateStages({soft_threshold:enabled ? -1 : stageDefaults.soft_threshold})}/>}
        <div className={settingStyles.fieldGrid}>
          {stage.soft_threshold >= 0 && <Range label="轻拉阈值" value={stage.soft_threshold} min={0} max={0.99} step={0.01}
            onChange={soft_threshold => updateStages({soft_threshold})}/>}
          {(pro || skipping) && skipping && <Range label="快速全拉时间窗" value={stage.skip_delay_ms} min={0} max={5000} step={1} unit=" ms" slider={false}
            onChange={skip_delay_ms => updateStages({skip_delay_ms})}/>}
        </div>
      </fieldset>
    </SettingSection>
    {pro && <TriggerInputSettings profile={profile} update={update}/>}
  </div>;
}
