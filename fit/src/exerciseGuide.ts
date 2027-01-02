import {guideFor} from './lib/guides.mjs';

export function setupGuide(gym:HTMLElement,context:()=>{name:string,profile:(n:string)=>string,canEdit:boolean}){
  const dialog=gym.querySelector<HTMLDialogElement>('[data-instructions]')!;
  const node=(key:string)=>dialog.querySelector<HTMLElement>('[data-'+key+']')!;
  const select=node('guide-select') as HTMLSelectElement;
  const source=node('guide-link') as HTMLAnchorElement;
  const player=node('player') as HTMLVideoElement;
  const seek=node('seek') as HTMLInputElement;
  const author=node('author') as HTMLAnchorElement;
  const toggle=node('toggle'), slow=node('slow');
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const play=()=>player.play().catch(()=>{ /* Mobile autoplay may require a tap. */ });
  function syncToggle(){
    toggle.textContent=player.paused?'재생':'일시정지';
    toggle.setAttribute('aria-label','시범 '+toggle.textContent);
  }
  player.onplay=player.onpause=syncToggle;
  player.ontimeupdate=()=>{
    if(player.duration)seek.value=String(100*player.currentTime/player.duration);
  };
  player.onerror=()=>{
    if(!player.error||!player.hasAttribute('src'))return;
    player.hidden=node('playback').hidden=true;
    node('unavailable').hidden=false;
  };
  toggle.onclick=()=>player.paused?play():player.pause();
  node('restart').onclick=()=>{player.currentTime=0;play()};
  slow.onclick=()=>{
    const half=player.playbackRate!==0.5;
    player.defaultPlaybackRate=player.playbackRate=half?0.5:1;
    slow.setAttribute('aria-pressed',String(half));
  };
  seek.oninput=()=>{
    if(!player.duration)return;
    player.pause();
    player.currentTime=Math.min(player.duration-0.01,player.duration*seek.valueAsNumber/100);
  };
  function stopDemo(){
    player.pause();
    player.removeAttribute('src');
    player.load();
    node('demo').hidden=node('attribution').hidden=true;
  }
  dialog.addEventListener('close',()=>{if(!dialog.open)stopDemo()});
  function showDemo(){
    const {video,credit,cue}=select.selectedOptions[0].dataset;
    if(!video)return stopDemo();
    node('demo').hidden=node('attribution').hidden=player.hidden=node('playback').hidden=false;
    node('unavailable').hidden=true;
    node('demo-caption').textContent=cue||'';
    node('license').hidden=credit==='FIT';
    author.textContent=credit==='Open Exercises Dataset'?credit+' by Laurent Wu':credit||'';
    if(credit==='FIT')author.removeAttribute('href');
    else author.href=credit==='OpenReps'?'https://github.com/murillowelsi/openreps':'https://github.com/laurentwu/open-exercises-dataset';
    player.setAttribute('aria-label',select.value+' 동작 시범');
    seek.value='0';
    player.muted=true;
    player.preload='auto';
    player.src=video;
    syncToggle();
    if(!reduced.matches)play();
  }
  let original='';
  function draw(){
    const guide=guideFor(select.value);
    const {profile,name,canEdit}=context();
    const matchesOriginal=guideFor(original)===guide;
    const note=matchesOriginal?profile(original):'';
    node('guide-personal').hidden=!note;
    node('guide-note').textContent=note;
    node('edit-setup').hidden=!canEdit||!matchesOriginal||name!==original;
    node('guide-content').hidden=source.hidden=!guide;
    node('unknown').hidden=!!guide;
    showDemo();
    if(guide){
      node('focus-area').textContent=guide.target;
      node('setup').textContent=guide.setup;
      node('motion').textContent=guide.move;
      node('caution').textContent=guide.avoid;
      source.href=guide.source[1];
      source.textContent=guide.source[0]+' 운동 자료 보기 (영문) ↗';
    }else{
      node('unknown').textContent=original?'‘'+original+'’에 맞는 안내를 찾지 못했습니다. 위에서 정확한 종목을 선택하세요.':
        '종목을 선택하면 세팅 방법, 자세와 호흡, 주의사항을 볼 수 있습니다.';
      source.removeAttribute('href');
    }
    dialog.scrollTop=0;
  }
  select.onchange=draw;
  node('edit-setup').onclick=()=>{
    dialog.close();
    const setup=gym.querySelector<HTMLDetailsElement>('[data-machine]')!;
    setup.open=true;
    setup.querySelector('input')?.focus({preventScroll:true});
    setup.scrollIntoView({block:'center'});
  };
  document.addEventListener('click',e=>{
    const trigger=e.target instanceof Element?e.target.closest<HTMLButtonElement>('[data-open-guide]'):null;
    if(!trigger)return;
    const input=trigger.closest('form')?.querySelector<HTMLInputElement>('input[name=name]');
    original=trigger.hasAttribute('data-live-help')?context().name:
      trigger.hasAttribute('data-form-help')?input?.value.trim()||'':trigger.dataset.openGuide||'';
    select.value=guideFor(original)?.name||'';
    dialog.showModal();
    draw();
    dialog.scrollTop=0;
  });
}
