import {pieceAmount, pieceDefault} from './lib/food.mjs';

type Serving = Record<string,any>;

// Keep the nutrition label unchanged. Only the consumed quantity is converted.
export function servingControl(host:HTMLElement,row:Serving,label:string,update:()=>void) {
  const unit=row.unit||'g';
  const canCount=unit==='g'||unit==='mL';
  const number=(name:string)=>{
    const field=document.createElement('input');
    Object.assign(field,{type:'number',min:'0.001',max:'100000',step:'any',inputMode:'decimal',required:true});
    field.setAttribute('aria-label',label+name);
    field.onfocus=()=>field.select();
    field.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();field.blur()}};
    return field;
  };
  const qty=number('먹은 양');
  const mode=document.createElement('select');
  mode.setAttribute('aria-label',label+'섭취 단위');
  mode.add(new Option(unit,unit));
  if(canCount)mode.add(new Option('개','개'));
  mode.value=row.pieces?'개':unit;
  const size=number('한 개당 양 ('+unit+')');
  size.value=pieceDefault(row)??'';
  size.placeholder='입력';
  const note=document.createElement('small');
  const factor=document.createElement('div');
  factor.className='piece-factor';
  factor.append('1개 ≈ ',size,unit,note);
  host.className='portion-control';
  host.replaceChildren(qty,canCount?mode:document.createTextNode(unit),factor);
  const counting=()=>canCount && mode.value==='개';
  function sync(){
    const count=counting();
    size.disabled=factor.hidden=!count;
    qty.setAttribute('aria-label',label+'먹은 양 ('+mode.value+')');
    if(count){
      row.pieces=qty.value;
      row.pieceSize=size.value;
      row.amount=+qty.value>0 && +size.value>0?pieceAmount(+qty.value,+size.value):'';
      note.textContent=row.amount?'약 '+row.amount+unit:'1개당 '+(unit==='g'?'무게':'부피')+'를 입력하세요.';
    }else{
      delete row.pieces;
      delete row.pieceSize;
      row.amount=qty.value;
    }
    qty.setCustomValidity(+row.amount>100000?'먹은 양이 너무 큽니다.':'');
    update();
  }
  qty.value=String(row.pieces??row.amount??'');
  qty.oninput=size.oninput=sync;
  mode.oninput=()=>{
    const count=+row.amount/+size.value;
    qty.value=counting()?(count>0 && Number.isInteger(count)?String(count):'1'):String(row.amount||row.basis||'');
    sync();
    if(counting()&&!size.value)size.focus();
  };
  sync();
}
