// Compare actual values so reverting an edit doesn't prompt. Morning readings
// intentionally have no names, and therefore aren't included in FormData.
export function guardEditor(form:HTMLFormElement){
  const dialog=form.closest('dialog')!;
  const snapshot=()=>JSON.stringify([...form.querySelectorAll<HTMLInputElement>('input,select,textarea')]
    .filter(el=>!el.disabled && (el.name || el.hasAttribute('data-value')))
    .map(el=>[el.name||el.dataset.value,el.value]));
  const initial=snapshot();
  const changed=()=>dialog.open && snapshot()!==initial;
  const cancel=(event:Event)=>{
    if(form.getAttribute('aria-busy')==='true' ||
      (changed()&&!confirm('저장하지 않은 변경 사항을 버리고 닫을까요?')))event.preventDefault();
  };
  const leaving=(event:BeforeUnloadEvent)=>{
    if(changed()){event.preventDefault();event.returnValue=true}
  };
  function clear(){
    dialog.removeEventListener('cancel',cancel);
    dialog.removeEventListener('close',clear);
    window.removeEventListener('beforeunload',leaving);
  }
  dialog.addEventListener('cancel',cancel);
  dialog.addEventListener('close',clear);
  window.addEventListener('beforeunload',leaving);
  return clear;
}
