# FIT · 무식 갤러리 건강 관리

블로그 저장소의 독립 Astro 앱이다. 부모의 공통 색상, 테마 목록, Pretendard 설정과 브랜드 이미지를 빌드 시 사용한다. 운영 컨테이너는 블로그 원본을 마운트하지 않는다. 계정 가입과 공개 페이지는 없다.

## 데이터

- 호스트의 `/mnt/data1/web/blog/fit-data`를 컨테이너 `/data`로 연결한다. 소스 관리 범위 밖에 둔다. 데이터와 백업은 같은 디스크에 있으므로 별도 저장소 백업도 권장한다.
- 시각은 한국 시간 기준이다. 시작 기록의 00시는 시각 미상을 나타낸다. 감량 진행률은 가장 이른 체중과 최근 체중, 설정의 목표 체중을 사용한다.
- 기기별 그래프 선은 분리된다. 근육 비율과 골격근량은 별개다. 아침 측정에서 혈압과 맥박의 개별값과 항목별 평균을 보관하고, 그래프에는 평균을 쓴다. 혈당·혈압·맥박은 3일, 허리둘레와 인바디는 14일 주기로 최근 측정일에서 다음 날짜를 계산한다.
- 식단은 개인 식품, 식사 이력, 국내 공공 자료를 함께 검색한다. 바코드는 직접 등록한 식품과 식사 이력에서 조회한다. 식사 기록은 입력 당시 영양성분을 보존한다.
- 같은 기구의 중량 또는 횟수가 달라지면 각 세트를 별도로 기록한다. 동일한 세트는 세트 수로 묶을 수 있다.
- 설정에서 JSON으로 유효 기록을 내보낸다. 삭제 표시, 원본 수신 자료까지 보관하려면 SQLite 백업을 사용한다.
- 같은 입력창에서 응답이 끊기면 값을 바꾸지 않고 다시 저장할 수 있다. 일반 기록과 복약 입력은 저장 요청 ID와 본문 해시를 7일간 보관해 중복 처리를 방지한다. 창을 다시 열면 저장 내역부터 확인한다. 목표 수정은 열었을 때의 버전이 달라졌으면 다시 불러와야 한다.
- 보조 풀업은 보조 무게의 최솟값을 표시하고 총 볼륨에서 제외한다. 근력 운동 시간은 유산소 시간에 포함하지 않는다.

## 운동 루틴

- 운동법은 루틴 미리보기의 종목명, 진행 중인 종목 옆 운동법, 대체 종목과 직접 기록 입력창에서 확인한다. `src/lib/guides.mjs`에 세팅, 자세와 호흡, 주의사항, 참고 링크를 둔다. 기본 근력 12종과 대체 5종, 유산소 4종을 제공한다. 일반 설명은 기구별 안내판과 직원의 현장 시범을 보완한다.
- `src/lib/demos.mjs`에서 종목과 `src/motions`의 무음 MP4를 연결한다. 운동법을 열 때 선택한 종목만 불러온다. 휴대폰에서 재생 막대를 움직이면 해당 장면에서 멈춘다.
- 운동 시범 출처는 [OpenReps](https://github.com/murillowelsi/openreps) 15개 및 [Open Exercises Dataset](https://github.com/laurentwu/open-exercises-dataset) by Laurent Wu 5개다. 두 자료는 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)이며 원본 WebP의 파일명 기준으로 흰 배경에 합성하고 재생 속도를 조절해 MP4로 변환했다. 누운 사이클은 FIT에서 직접 제작했다.
- 등록한 별칭, 띄어쓰기 및 기구 번호는 같은 설명으로 연결한다. 이름이 불분명한 경우 수동으로 종목을 고르며 운동 기록과 세트 입력값은 변경하지 않는다. 기구 메모는 실제로 기록한 이름을 기준으로 표시한다. 가이드와 메모는 외부 서비스로 보내지 않는다. 참고 링크는 직접 누를 때만 열린다.

- 운동 화면에 월·수·금 전신 A/B 교대, 화·목·토 유산소, 일요일 휴식을 제안한다. 실제 근력 세트를 기록하고 종료한 루틴을 기준으로 다음 순서를 정한다. 유산소 시간은 시작일부터 7일씩 계산하며 8주 이후 마지막 단계를 유지한다.
- 근력은 매번 적응(각 1세트), 점진(첫 3종목만 최대 2세트), 전체(편집한 세트 수)를 선택할 수 있다. 최근 21일 중 자세와 호흡을 확인하고 모든 종목의 목표 세트와 최소 반복을 달성한 일수를 센다. 2일 이상이면 점진, 5일 이상이고 그중 다중 세트 목표 달성일이 3일 이상이면 전체를 제안한다. 최근 근력운동에서 통증이나 피로도 4 이상을 기록했으면 적응을 표시한다. 이 기준은 화면 기본값을 정하는 규칙이다.
- 루틴과 기구 설정은 gym_plan에 저장하고, 진행 중인 운동과 종료 당시 목표 및 컨디션은 gym_sessions에 저장한다. 동시에 한 운동만 진행한다. 세트와 유산소는 기존 entries에 즉시 저장하며 gym.session과 gym.slot으로 연결한다. 완료한 기록을 다시 집계하므로 수동 기록과 중복 생성하지 않는다. JSON 내보내기에 training 항목도 포함한다.
- 휴식과 운동 시간은 서버 시각 기준이며 일시정지 시 두 타이머가 함께 멈춘다. 종료 시 총 시간을 직접 보정할 수 있다. 자정을 넘기면 해당 루틴 시작일로 기록한다. 연결이 끊기면 다시 열어 저장 여부를 확인한다. 미완료 세트와 유산소 입력값은 탭의 sessionStorage에서 마지막 변경 후 6시간 이내에 같은 운동의 해당 종목 기록이 일치할 때 복원한다. 저장·교체한 종목의 초안과 종료한 운동의 초안은 지운다.
- 증량은 이전 21일 중 서로 다른 최근 두 운동일에 동일 중량으로 현재의 목표 세트와 반복 상한, 여유 반복을 충족한 경우에만 제안한다. 종료 시 자세·호흡을 확인해야 하고, 관절 불편, 근육통, 피로 4 이상, 종료 후 수정한 기록은 증량 조건에서 제외한다. 최소 증량 폭이 현재 무게의 10%를 넘으면 증량을 제안하지 않는다. 실제 입력값은 이전 중량을 유지한다.

## 서버 연결

1. Cloudflare Zero Trust의 기존 `musik.gallery` Access 앱에 `fit.musik.gallery` 전체를 추가하고 기존 `Only Me` 정책을 적용한다. Bypass나 공개 경로는 두지 않는다.
2. Compose는 `~/.musik-admin/access.env`의 CF_ACCESS_TEAM, CF_ACCESS_EMAIL, CF_ACCESS_AUD를 사용한다. 기존 앱의 CF_ACCESS_AUD를 컨테이너 안에서 FIT_ACCESS_AUD로 전달한다. 웹 접속에는 별도 환경 파일이 필요 없다.
3. 아래 명령으로 fit 서비스만 재생성하고, 기존 Cloudflare Tunnel에 호스트를 `http://musik-fit:4383`으로 연결한다. 원래 Host와 HTTPS 전달 정보가 유지되어야 한다. 캐시를 강제하지 않는다.
4. 로그아웃 상태에서 Access 인증이 요구되는지, 본인 계정으로 기록이 표시되는지 확인한다. 컨테이너의 healthy는 서명 없는 요청 거부를 검사한다. 로그인 성공 여부와 별개다.

```sh
cd /mnt/data1/web/blog/source
docker compose --env-file ~/.musik-admin/access.env -f compose.yaml -f compose.fit.yaml up -d --no-deps fit
docker exec musik-admin-fit-1 node tools/backup.mjs
```

## openScale sync

1. Zero Trust → Access controls → Service credentials → Service Tokens에서 `FIT openScale` 전용 토큰을 만든다. Client Secret은 발급 시 한 번만 보이므로 안전하게 보관한다.
2. Access controls → Applications → Create new application → Self-hosted and private를 선택한다. Public hostname에 `fit.musik.gallery`, Path에 `sync/openscale`을 입력한다. 이 경로만 대상으로 새 앱을 만든다. 정책은 Service Auth → Include → Service Token → FIT openScale 하나만 허용한다. 기존 앱과 터널은 유지한다. 가능하면 인증 실패 시 401 응답을 켠다.
3. 앱에 `read_service_tokens_from_header`를 `Authorization`으로 설정한다. Cloudflare 공식 CLI 또는 API를 사용한다. PC용 보조 도구는 아래를 참고한다.
   - Networking → Tunnels → 해당 터널 → Routes에서 `fit.musik.gallery` 경로만 편집한다. Additional application settings → Access에서 Protect with Access와 기존 웹 앱의 AUD를 유지하고 Application Audience (AUD) tag에 `FIT openScale` 앱의 AUD를 두 번째 값으로 추가한다. 두 값이 각각 표시되면 저장한다.
   - Access 인증 기록이 Allowed인데 빈 HTTP 403이 오면 같은 시각의 터널 로그에서 `Invalid token in jwt` 오류를 확인한다. 이 경우 터널의 허용 목록에 동기화 앱의 AUD가 있는지 확인한다.
4. [FIT 설정](https://fit.musik.gallery/settings/#openscale)에 **동기화 전용 앱**의 Application Audience (AUD) Tag와 토큰의 Client ID를 저장한다. **Client Secret이나 관리용 API 토큰을 입력하지 않는다.** 자동 연결은 휴대폰에 openScale 프로필이 하나일 때만 사용한다. Webhook은 모든 프로필을 전송한다.
5. 스마트폰 openScale sync에서 Webhook을 켜고 URL은 `https://fit.musik.gallery/sync/openscale/`로 지정한다. Authorization에는 아래 JSON의 두 값을 교체해 한 줄로 입력한다. Bearer 접두사를 붙이지 않는다.

```json
{"cf-access-client-id":"CLIENT_ID","cf-access-client-secret":"CLIENT_SECRET"}
```

6. 연결 테스트 후 FIT 설정 화면에서 테스트 시각이 갱신되었는지 확인한다. 그 다음 전체 동기화를 한 번 실행하고 신체 기록을 확인한다. 테스트는 측정 데이터를 만들지 않는다. 첫 유효 측정부터 한 프로필에 고정한다. 연결 해제는 기존 측정 기록을 유지한다. 토큰 폐기는 Cloudflare에서 한다.

### 체성분과 아침 측정

새 openScale 기록은 체중·체성분만 반영한다. 혈당·혈압·맥박은 건강 화면에서, 허리둘레는 아침 측정 또는 인바디 기록에서 입력한다. 같은 날 동기화된 항목과 직접 입력한 값이 겹치면 추세와 요약은 직접 입력한 항목을 우선한다. 기록 내역과 내보내기에는 원본을 유지한다. 수신한 추가 필드는 sync_log에 남는다.

이전 버전에서 전환할 때만 FIT 컨테이너에서 `node tools/backup.mjs` 실행 후 `node tools/backfill-body.mjs`를 한 번 실행한다. 활성 상태인 기존 신체 기록의 빈 필드만 보충한다. 완료 표시는 fit_migrations에 남는다.

### PC에서 단일 헤더 설정

Cloudflare에서 계정을 한 개로 제한한 단기 API 토큰을 만든다. 권한은 Account → Access: Apps → Edit로 제한한다. 서비스 토큰의 Client Secret과 용도가 다르다. PC의 PowerShell에서 아래 명령을 실행한다.

```powershell
node "$HOME\Desktop\blog\source\fit\tools\cloudflare-header.mjs"
```

동기화 앱 편집 페이지 URL 또는 Account ID와 Application ID를 입력한다. 숨김 입력 프롬프트에만 관리용 API 토큰을 붙여넣는다. 보조 도구는 Cloudflare API에서 해당 앱을 읽고 경로가 FIT 동기화 전용인지 확인한 뒤 사용자 동의를 받아 단일 헤더와 인증 실패 시 401 응답을 설정한다. 적용 후 임시 API 토큰을 폐기한다. 서비스 토큰은 유지한다.

- https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/
- https://developers.cloudflare.com/cloudflare-one/access-controls/policies/app-paths/
- https://github.com/oliexdev/openScale-sync

사용자 ID와 측정 ID로 체중과 체성분의 중복 수신을 처리한다. 기기별 사용자 정의 항목은 실제 키와 단위가 일치해야 한다. 원본은 sync_log에 남는다. 일괄 삭제 이벤트는 통지만 보관하고 자동 삭제하지 않는다. 단일 삭제는 시각과 사용자로 한 건이 확인될 때만 삭제 표시한다. 동기화 항목 수정은 원본 앱에서 수행한다.

## 개발 및 빌드

출시 전에는 빌드 후 `npm run test:smoke`로 운영 빌드를 점검한다. 이 검사는 로컬 4397 포트에서 임시 DB와 테스트 전용 인증 키를 사용한다. 버전은 `package.json`과 `package-lock.json`에 맞춰 기록하며 설정의 기록 관리에서 확인할 수 있다.

Node 24에서 `source/fit`을 작업 경로로 쓴다. 기존 부모 프로젝트의 공통 파일이 필요하다. `npm ci`, `npm test`, `npm run build` 순서로 검증한다. 폰트는 빌드 시 받는다. 서버 배포 시 Linux에서 설치한 node_modules와 dist를 사용한다. 로컬 테스트에만 FIT_LOCAL=1과 별도 FIT_DATA를 설정한 뒤 `npm run dev`로 127.0.0.1:4383에 접속한다. 종료 명령은 `npx astro dev stop`이다. 운영 빌드에는 로컬 로그인 예외가 없다.

## 식품 DB와 사진 인식

- 식품의 영양 기준 단위와 섭취 단위를 분리한다. 개수로 기록하면 pieces와 pieceSize를 함께 저장하고 amount에는 환산된 g 또는 mL를 기록한다. 기존 중량 기록은 그대로 유지된다. 한 개당 양은 내 식품과 최근 기록에 보존된다.
- 달걀프라이 2개 항목(RDA-J0040000009m, D109-417000000-0001)에만 [USDA SR 01128의 큰 달걀 프라이 기준 무게](https://fdc.nal.usda.gov/food-details/173423/nutrients) 46g을 초기값으로 쓴다. 한국 성분표의 영양값을 그대로 사용하며 mL 단위 자료는 무게로 간주하지 않는다.
- 식약처 음식 코드는 K-FIND의 식품기원 구분을 표시한다. 같은 이름과 기원이 겹치면 코드도 함께 보여 준다.

- [농촌진흥청 국가표준식품성분 DB 10.4](https://www.nics.go.kr/food/kfi/fct/fctIntro/list?menuId=PS03361)의 3,366건을 가식부 100g 기준으로 검색한다. 공공누리 제1유형으로 제공되는 Excel을 openpyxl이 있는 개발 환경에서 `python tools/ingredients.py rda.xlsx ingredients.json`으로 변환한다. 생성 파일을 /data/ingredients.json에 두고 FIT를 재시작한다. 미량과 결측 표시는 0으로 추정하지 않는다.
- 검색 결과의 담기는 기준량으로 추가한다. 먹은 양을 조정한 뒤 식사 저장을 누르면 입력 중인 식품까지 함께 기록한다. 집계일과 아침·점심·저녁·간식 구분으로 묶으며 각 음식은 개별 수정할 수 있다. 지금으로 복사는 현재 시각과 자동 집계일을 사용하며 저장 전 확인과 분량 조정이 가능하다.
- 식단의 하루는 기본적으로 한국 시간 06:00부터 다음 날 05:59까지다. 섭취 일시(time)는 그대로 보존하고 홈, 식단, 분석, 지난 식사와 내보내기에서 집계일(mealDay)을 계산한다. 설정의 시작 시각(mealStart)을 바꾸면 기존 식단도 다시 집계한다. 섭취일(same)이나 전날(previous)로 직접 지정한 기록은 해당 선택(mealOverride)을 유지한다. 지금 버튼은 현재 시각과 자동 집계로 돌아간다.
- 지난 식사는 선택일 직전 90일 중 같은 끼니의 최근 5회까지 보여 준다. 자주 먹은 음식은 선택일을 포함한 90일 동안 두 끼 이상에 기록한 식품 중 상위 8개를 마지막 섭취량으로 불러온다. 한 끼에서 여러 번 담은 음식은 빈도에 한 번만 반영한다. 두 기능 모두 기존 영양값과 개수, 중량을 가져오며 메모는 제외한다.
- 담은 목록에서 방금 뺀 음식은 다음 추가 또는 삭제 전까지 되돌릴 수 있다. 변경한 식사 내용을 저장하지 않고 닫을 때 확인한다. 브라우저 저장소에 초안을 남기지 않는다.

- [전국통합식품영양성분정보 표준데이터](https://www.data.go.kr/data/15100064/standard.do)의 공개 JSON에서 음식 18,385건과 가공식품 31,615건을 가져왔다. 개인 식품은 fit.db의 my_foods, 검색 자료는 /data/foods.db에 저장한다. 해외 식품은 직접 추가한다. 전국 바코드 자료는 포함하지 않는다.
- 데이터 갱신은 공개 JSON의 영문 필드명 배열을 `node tools/foods.mjs foods-new.db part1.json part2.json`처럼 변환한다. 검증 후 /data/foods.db로 교체하고 FIT를 재시작한다. 기존 식사와 개인 식품은 독립적으로 유지된다.
- 한글·영문 OCR은 최초 인식 시 같은 호스트에서 엔진과 언어 파일을 가져온다. 사진과 인식 원문은 전송하지 않는다. 확인한 항목만 영양정보로 입력한다. 두 열 이상인 포장지는 사용할 열만 선택하고 빈 항목과 단위를 확인한다.
- OCR 배포 파일은 public/label-v1에 있다. 재생성 시 별도 작업 폴더에 `npm install --ignore-scripts tesseract.js@6.0.1 tesseract.js-core@6.1.2 @tesseract.js-data/kor@1.0.0 @tesseract.js-data/eng@1.0.0`으로 설치하고 FIT 루트에서 `node tools/prepare-ocr.mjs <작업폴더>/node_modules`를 실행한 뒤 빌드한다.
- 레시피는 재료별 사용량을 반영한 합계와 조리 후 총량을 하나의 식품으로 등록한다. 각 영양소는 모든 재료에 값이 있을 때만 합산한다.
