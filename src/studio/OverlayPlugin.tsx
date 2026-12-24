import type {Settings} from '../types';
import {ControllerOverlaySettings} from './ControllerOverlaySettings';
import {FloatingController} from './FloatingController';
import {RecordingOverlay} from './RecordingOverlay';
import type {OverlayModel} from './OverlaySurface';
import QuickPanel from './QuickPanel';
import overlayStyles from './ControllerOverlaySettings.module.css';

type Props = {
  view:'settings';
  settings:Pick<Settings,'controller_overlay'|'quick_panels'|'shortcuts_enabled'>;
  busy:boolean;
  change:(patch:Partial<Pick<Settings,'controller_overlay'|'quick_panels'>>)=>void;
} | {
  view:'desktop'|'obs'|'map'|'tune';
  Model:OverlayModel;
};

export function OverlayPlugin(props:Props){
  if(props.view!=='settings'){
    if(props.view==='desktop')return <FloatingController Model={props.Model}/>;
    if(props.view==='obs')return <RecordingOverlay Model={props.Model}/>;
    return <QuickPanel map={props.view==='map'}/>;
  }
  const {settings,busy,change}=props;
  return <div className={overlayStyles.shell}>
    <ControllerOverlaySettings value={settings.controller_overlay} busy={busy}
      onChange={controller_overlay=>change({controller_overlay})}/>
    <section className={overlayStyles.section}>
      <label className={overlayStyles.switchRow}><input type="checkbox" disabled={busy} checked={!!settings.quick_panels}
        onChange={event=>change({quick_panels:event.target.checked})}/>启用游戏内快捷面板</label>
      {!settings.shortcuts_enabled && <p className={overlayStyles.note}>快捷键已关闭。请在「系统设置 → 快捷键」中启用。</p>}
      <p className={overlayStyles.note}>映射运行时，Ctrl + Alt + M 显示或关闭当前动作图，Ctrl + Alt + P 打开或关闭鼠标调参面板。快捷键仍会传给其他应用。</p>
    </section>
    <p className={overlayStyles.footerNote}>离开此页后悬浮窗和 OBS 源可继续运行。卸载插件会关闭显示和快捷面板，重新安装后恢复原设置。</p>
  </div>;
}
