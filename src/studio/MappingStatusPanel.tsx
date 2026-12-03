import type {Status} from '../types';
import {inputLabel,outputLabel} from '../types';
import {t} from '../i18n';
import {triggerNames} from './BindingFields';
import {actionOutputLabel,gamepadControlLabel} from './GamepadBindingEditor';
import styles from './MappingStatusPanel.module.css';

const reasons:Record<string,string>={
  idle:'未触发',active:'正在输出',latched:'保持按下',blocked:'需先松手再触发',
  waiting_chord:'等待组合键',waiting_long:'等待长按',waiting_double:'等待双击',
  waiting_release:'等待松手',claimed:'已被同键其他动作接管',consumed:'已优先触发组合键',
};
export function MappingStatusPanel({status,profileId}:{status?:Status;profileId?:string}) {
  const running=!!status&&status.profile_id===profileId&&status.emitting&&!status.binding_capture&&!status.ui_navigation;
  const entries=running?(status.mapping??[]):[];
  const relevant=entries.filter(row=>row.reason!=='idle');
  return <details open className={styles.panel} data-mapping-status>
    <summary>实时映射状态{running&&<span>{relevant.length}</span>}</summary>
    {!running?<p>当前未启动映射（或正在录键／手柄导航），启动映射后就能看到实时触发状态。</p>:<>
      <p>运行层：<span translate="no">{status.active_layers?.length?status.active_layers.join(' + '):t('基础层')}</span></p>
      <p>这里显示已保存配置的实时触发情况，极短暂的触发可能会一闪而过。</p>
      {relevant.length?<ul>{relevant.map((row,index)=><li key={index}>
        <strong translate="no">{(row.name===row.output&&row.name.startsWith('pad:'))?gamepadControlLabel(row.name.slice(4),status.output_gamepad?.target):row.name}</strong>
        <span>{inputLabel(row.input)} · {t(triggerNames[row.trigger])}{!(row.name===row.output&&row.name.startsWith('pad:'))&&<> → {actionOutputLabel(row.output,status.output_gamepad?.target)}</>}</span>
        <em data-active={row.active||row.latched}>{t(reasons[row.reason]??'未触发')}</em>
      </li>)}</ul>:<p>当前没有触发中的按键动作。</p>}
    </>}
  </details>;
}
