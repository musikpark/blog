// Run on your own PC, never as a server route. No credentials in arguments, files or output.
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { stdin,stdout } from 'node:process';

const target='fit.musik.gallery/sync/openscale';
const clean=value=>String(value??'').replace(/\/$/,'');
const validId=id=>/^(?:[a-f\d]{32}|[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})$/i.test(id);
function validate(app) {
  const destinations=app.destinations??[];
  const domains=[app.domain,...(app.self_hosted_domains??[]),...destinations.map(d=>d.uri)].filter(Boolean);
  if (app.type!=='self_hosted' || !domains.length || domains.some(d=>clean(d)!==target)
    || destinations.some(d=>d.type!=='public'||!d.uri) || !app.policies?.length
    || app.policies.some(p=>p.decision && p.decision!=='non_identity')
    || (app.read_service_tokens_from_header && app.read_service_tokens_from_header.toLowerCase()!=='authorization')) {
    throw new Error('대상 경로 또는 정책이 다릅니다. 기존 앱은 수정하지 않습니다.');
  }
}
async function run() {
  if(!stdin.isTTY || !stdout.isTTY) throw new Error('로컬 터미널에서 실행하세요.');
  let mute=false;
  const stream=new Writable({write(chunk,encoding,done){if(!mute)stdout.write(chunk);done()}});
  const rl=createInterface({input:stdin,output:stream,terminal:true,historySize:0});
  try{
    const url=(await rl.question('동기화 앱의 Cloudflare 편집 페이지 URL (또는 Account ID): ')).trim();
    const parsed=url.match(/^https:\/\/dash\.cloudflare\.com\/([0-9a-f]{32})\/.*\/([a-f0-9-]{32,36})\/edit\/?(?:[?#].*)?$/i);
    const account=parsed?.[1]??url;
    if(!/^[0-9a-f]{32}$/i.test(account))throw new Error('편집 URL을 인식하지 못했습니다. Account ID로 다시 실행하세요.');
    const id=parsed?.[2]??(await rl.question('동기화 앱의 Application ID (AUD와 다름): ')).trim();
    if(!validId(id)) throw new Error('Application ID를 확인하세요.');
    const endpoint='https://api.cloudflare.com/client/v4/accounts/'+account+'/access/apps/'+id;
    stdout.write('Access: Apps Edit 권한의 임시 Cloudflare API 토큰 (입력 숨김): ');
    mute=true;
    const token=(await rl.question('')).trim();
    mute=false;stdout.write('\n');
    if(!token || /\s/.test(token))throw new Error('API 토큰을 확인하세요.');
    async function api(method,body) {
      const r=await fetch(endpoint,{method,redirect:'error',signal:AbortSignal.timeout(15000),
        headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
        body:body?JSON.stringify(body):undefined});
      if(!r.ok)throw new Error('Cloudflare API 오류 HTTP '+r.status+'. 계정, 앱 ID와 권한을 확인하세요.');
      const data=await r.json();
      if(!data.success||data.result?.id!==id)throw new Error('Cloudflare API 응답을 확인하지 못했습니다.');
      validate(data.result);
      return data.result;
    }
    const app=await api('GET');
    if(app.read_service_tokens_from_header?.toLowerCase()==='authorization'){
      console.log('Authorization 설정이 이미 적용되어 있습니다.');return;
    }
    const answer=await rl.question(target+' 전용 앱에 Authorization 단일 헤더와 서비스 인증 실패 시 HTTP 401을 적용할까요? [y/N] ');
    if(answer.trim().toLowerCase()!=='y')return;
    const latest=await api('GET');
    if(latest.updated_at!==app.updated_at)throw new Error('설정이 변경되었습니다. 새로 확인해 주세요.');
    await api('PUT',{...latest,read_service_tokens_from_header:'Authorization',service_auth_401_redirect:true});
    const check=await api('GET');
    if(check.read_service_tokens_from_header?.toLowerCase()!=='authorization'||check.aud!==app.aud)
      throw new Error('적용 결과를 확인할 수 없습니다. 대시보드를 확인하세요.');
    console.log('단일 헤더 설정을 확인했습니다. 임시 API 토큰을 폐기하세요.');
  } finally {rl.close()}
}
run().catch(err=>{console.error(err.message);process.exitCode=1});
