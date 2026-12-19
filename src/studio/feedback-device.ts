import type {FeedbackConfig, Profile} from '../types';

export function nativeFeedback(f?:FeedbackConfig){
  return f?.feedback_device ? f.feedback_device==='dual_sense' : !!(f?.dualsense_bt_haptics||f?.dualsense_speaker||f?.dualsense_triggers);
}

export type NativeChannel='dualsense_speaker'|'dualsense_bt_haptics'|'dualsense_triggers'|'dualsense_rumble';

export function selectFeedback(profile:Profile, f:FeedbackConfig, device:NonNullable<FeedbackConfig['feedback_device']>, patch:Partial<Record<NativeChannel,boolean>>={}){
  // Initialize once. All channels off is a valid saved choice after that.
  if(!f.feedback_device&&!nativeFeedback(f)){
    f.dualsense_speaker=true;
    f.dualsense_bt_haptics=true;
    f.dualsense_triggers=true;
  }
  profile.feedback={...f,feedback_device:device,...patch};
  for(const layer of profile.layers??[]){
    const o=layer.settings.feedback as Partial<FeedbackConfig>|undefined;
    if(!o||typeof o!=='object')continue;
    delete o.feedback_device;
    delete o.dualsense_rumble;
    delete o.dualsense_speaker;
    delete o.dualsense_bt_haptics;
    delete o.dualsense_triggers;
  }
}
