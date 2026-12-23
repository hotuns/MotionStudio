import {useEffect,useRef,useState,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {Dialog} from './Controls';
import styles from './MotionControls.module.css';

type Props<T> = {
  serialized:string;
  disabled?:boolean;
  hint:string;
  parse:(text:string)=>{value:T;error?:never}|{error:string;value?:never};
  apply:(value:T)=>void;
  preview?:(value:T)=>ReactNode;
};

// Keep the dialog outside any enclosing profile or action form. Import never
// reads the clipboard in the background or commits on paste/file selection.
function TransferDialog<T>({serialized,hint,parse,apply,preview,manual,close,disabled}:Props<T>&{manual:boolean;close:()=>void}) {
  const [text,setText]=useState(manual?serialized:'');
  const [fileError,setFileError]=useState('');
  const [loading,setLoading]=useState(false);
  const textarea=useRef<HTMLTextAreaElement>(null);
  const fileInput=useRef<HTMLInputElement>(null);
  useEffect(()=>{textarea.current?.focus();textarea.current?.select()},[]);
  const parsed=!manual&&!fileError&&!loading&&text.trim()?parse(text):undefined;
  const value=disabled?undefined:parsed?.value;
  async function load(file:File){
    setLoading(true);setFileError('');setText('');
    try{
      if(file.size>256*1024){setFileError('曲线文件不能超过 256 KB。');return}
      const data=await file.text();
      if(!data.trim())setFileError('文件中没有曲线数据。');
      setText(data);
    }catch{setFileError('无法读取曲线文件，请重新选择或粘贴数据。')}
    finally{setLoading(false)}
  }
  return createPortal(<Dialog title={manual?'复制曲线数据':'导入曲线数据'} className={styles.stickCurveDialog}
    onClose={close} onSubmit={()=>{if(value!==undefined){apply(value);close()}}} error={fileError||parsed?.error}
    actions={manual?<button type="button" className="secondary-btn" onClick={close}>关闭</button>:<>
      <button type="button" className="secondary-btn" onClick={close}>取消</button>
      <button type="submit" className="primary-btn" disabled={value===undefined}>使用这条曲线</button>
    </>}>
    <p className={styles.hint}>{manual?'无法自动复制，请按 Ctrl+C 复制已选中的完整曲线数据。':hint}</p>
    <textarea ref={textarea} readOnly={manual} disabled={loading} spellCheck={false} aria-label="曲线数据"
      className={styles.stickCurveText} value={text} placeholder="在此粘贴曲线数据，或从文件导入"
      onChange={e=>{setFileError('');setText(e.target.value)}}/>
    {!manual&&<>
      <input type="file" hidden ref={fileInput} accept=".json,.txt,.csv,.tsv" onChange={e=>{
        const file=e.target.files?.[0];e.target.value='';if(file)void load(file);
      }}/>
      <button type="button" className="secondary-btn" disabled={loading} onClick={()=>fileInput.current?.click()}>选择曲线文件</button>
      {value!==undefined&&preview?.(value)}
    </>}
  </Dialog>,document.body);
}

export function CurveDataActions<T>(props:Props<T>){
  const [dialog,show]=useState<'manual'|'import'|null>(null);
  const [copied,setCopied]=useState(false);
  const reset=useRef<number>();
  useEffect(()=>()=>window.clearTimeout(reset.current),[]);
  async function copy(){
    try{
      await navigator.clipboard.writeText(props.serialized);
      setCopied(true);window.clearTimeout(reset.current);
      reset.current=window.setTimeout(()=>setCopied(false),2000);
    }catch{show('manual')}
  }
  return <>
    <button type="button" className="ghost-btn" disabled={props.disabled} onClick={()=>void copy()} aria-live="polite">{copied?'已复制':'复制曲线数据'}</button>
    <button type="button" className="ghost-btn" disabled={props.disabled} onClick={()=>show('import')}>导入曲线数据</button>
    {dialog&&<TransferDialog {...props} manual={dialog==='manual'} close={()=>show(null)}/>}
  </>;
}
