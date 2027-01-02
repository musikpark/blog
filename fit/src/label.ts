import {reconcileLabel} from './lib/label.mjs';
const root = '/label-v1/';
let loading: Promise<any> | undefined;
function loadEngine(){
  if(!loading) loading=new Promise((resolve,reject)=>{
    const script=document.createElement('script');
    script.src=root+'tesseract.min.js';
    script.onload=()=>resolve((window as any).Tesseract);
    script.onerror=()=>{loading=undefined;reject(new Error('OCR 로드 실패'))};
    document.head.append(script);
  });
  return loading;
}
export async function recognize(canvas:HTMLCanvasElement, status:(s:string)=>void) {
  status('한글·영문 인식기 준비 중 · 첫 사용 시 약 9 MB');
  const engine=await loadEngine();
  const base=location.origin+root;
  let pass=1;
  const worker=await engine.createWorker(['eng','kor'],1,{
    workerPath:base+'worker.min.js',workerBlobURL:false,corePath:base,langPath:base,
    errorHandler:()=>status('인식기를 시작하지 못했습니다. 다시 시도해 주세요.'),
    logger:(m:any)=>{if(m.status==='recognizing text') status('글자 읽는 중 '+pass+'/2 · '+Math.round(m.progress*100)+'%')}
  });
  try {
    await worker.setParameters({tessedit_pageseg_mode:'6',user_defined_dpi:'250'});
    const mixed=(await worker.recognize(canvas)).data.text;
    if(!/[가-힣]/.test(mixed))return mixed;
    pass=2;
    await worker.reinitialize('eng',1);
    await worker.setParameters({tessedit_pageseg_mode:'6',user_defined_dpi:'250'});
    return reconcileLabel(mixed,(await worker.recognize(canvas)).data.text);
  }finally{await worker.terminate()}
}
export async function picture(file:File,preview:HTMLCanvasElement) {
  const img=await createImageBitmap(file);
  try {
    const scale=Math.min(1,2100/Math.max(img.width,img.height));
    preview.width=img.width*scale;
    preview.height=img.height*scale;
    preview.getContext('2d')!.drawImage(img,0,0,preview.width,preview.height);
  }finally{img.close()}
}
export function crop(preview:HTMLCanvasElement, target:HTMLCanvasElement, rect:number[]) {
  const [x,y,w,h]=rect;
  const scale=Math.min(2,1800/Math.max(w,h));
  target.width=w*scale;target.height=h*scale;
  const ctx=target.getContext('2d')!;
  ctx.filter='grayscale(100%) contrast(135%)';
  ctx.drawImage(preview,x,y,w,h,0,0,target.width,target.height);
}
