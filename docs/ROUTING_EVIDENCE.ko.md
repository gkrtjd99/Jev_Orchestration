# 모델·effort별 근거와 라우팅 가설 (2026-11-26 조사)

Claude 4개 모델(Fable 5.2, Opus 5.5, Sonnet 5.5, Haiku 5.5)과 GPT 4개 모델(6.2 Astra, 6.2 Sol, 6.1 Terra, 6 Luna)의 effort별 공개
측정을 모으고, 거기서 나오는 라우팅 가설과 그것을 확인할 실험을 적습니다. 이 문서의 라우팅은 **가설**입니다. 이 저장소에서
잰 것은 5절에 따로 적었고, 6절 1단계(2026-11-27)의 결과는 [`ROUTING_STRUCTURE.ko.md`](ROUTING_STRUCTURE.ko.md)에 있습니다.

읽을 때 주의할 점:

- 숫자는 2026-11-26에 해당 페이지를 열어 읽은 값입니다. 벤더가 직접 잰 값은 "벤더", 제3자가 잰 값은 "독립"으로 표시합니다.
- 금액은 정가 환산입니다. 구독 요금제의 실제 청구와 다릅니다.
- 서로 다른 벤치마크의 점수는 비교할 수 없습니다. 같은 표 안에서만 비교합니다.
- effort 순서는 항상 low / medium / high / xhigh / max입니다.

## 1. 정가 (MTok당, 입력 / 출력)

| 등급 | Claude | GPT |
|---|---|---|
| 최상 | Fable 5.2 $8 / $40 | 6.2 Astra $8 / $40 |
| 중상 | Opus 5.5 $4 / $20 | 6.2 Sol $2 / $10 |
| 중저 | Sonnet 5.5 $2 / $10 | 6.1 Terra $1 / $5 |
| 최저 | Haiku 5.5 $0.10 / $0.50 | 6 Luna $0.10 / $0.50 |

가격 구간: GPT-6 계열은 입력이 272k를 넘는 요청 전체가 입력 2배, 출력 1.5배입니다. Haiku 5.5는 100k를 넘는 요청 전체가 5배입니다.
Fable, Opus, Sonnet에는 구간이 없습니다.

## 2. 일반 사용: Artificial Analysis 종합 지수 (독립, v5.0.2, 코딩 전용 아님)

| 모델 | low | medium | high | xhigh | max | 과제당 비용 |
|---|---|---|---|---|---|---|
| Haiku 5.5 | 19 | 25 | 30 | 35 | 37 | max $0.41 |
| Sonnet 5.5 | 26 | 31 | 41 | 50 | 55 | max $10.02 |
| Opus 5.5 | 35 | 48 | 52 | 58 | 59 | max $10.04 |
| Fable 5.2 | 54 | 56 | 62 | 62 | 65 | max $26.54 |
| 6 Luna | 10 | 18 | 21 | 23 | 28 | $0.005 / 0.04 / 0.07 / 0.10 / 0.15 |
| 6.1 Terra | 29 | 38 | 43 | 45 | 51 | $0.07 / 0.17 / 0.26 / 0.40 / 0.96 |
| 6.2 Sol | 41 | 52 | 55 | 56 | 57 | $0.18 / 0.41 / 0.56 / 0.65 / 1.01 |
| 6.2 Astra | 46 | 57 | 60 | 62 | 62 | $0.66 / 1.62 / 2.07 / 2.52 / 4.00 |

Claude의 effort별 과제당 비용은 max만 공개돼 있습니다. 대신 지수 실행에 쓴 출력 토큰이 있습니다(백만 단위).

| 모델 | low | medium | high | xhigh | max |
|---|---|---|---|---|---|
| Haiku 5.5 | 30 | 53 | 90 | 151 | 298 |
| Sonnet 5.5 | 21 | 29 | 55 | 111 | 335 |
| Opus 5.5 | 21 | 43 | 56 | 101 | 218 |
| Fable 5.2 | 35 | 41 | 85 | 144 | 275 |

읽는 법:

- 낮은 등급일수록 effort에 따라 점수가 크게 바뀝니다. low에서 xhigh까지 Haiku +16, Sonnet +24, Luna +13(max까지 +18),
  Terra +16(max까지 +22)입니다.
- 높은 등급은 일찍 평평해집니다. Sol은 high부터 55, 56, 57, Astra는 60, 62, 62, Fable은 62, 62, 65입니다.
- xhigh에서 max로 가면 토큰이 약 2~3배 늘고 점수는 0~6점 오릅니다(Astra 0, Opus·Sol +1, Haiku +2, Fable +3, Sonnet·Luna +5,
  Terra +6). 5점 이상 오르는 것은 Sonnet, Luna, Terra입니다. Luna와 Terra는 과제당 비용이 약 1.5배, 2.4배이고, Sonnet은 출력
  토큰이 약 3배(1.11억 → 3.35억)로 네 Claude 모델 가운데 가장 많이 늘어납니다.
- Sonnet은 high에서 xhigh로 9점 오르지만 토큰이 2배입니다. Sonnet xhigh(50, 1.11억 토큰 × $10)와 Opus medium(48, 0.43억
  토큰 × $20)은 점수가 비슷하고 출력 비용은 Sonnet xhigh 쪽이 약 1.3배입니다.

## 3. 코딩 사용

### 3.1 Claude (벤더 측정, SWE-bench Pro 부분집합, 괄호는 과제당 비용)

| 모델 | low | medium | high | xhigh |
|---|---|---|---|---|
| Opus 5.5 | 87.4% ($0.11) | 92.8% ($0.21) | 95.3% ($0.29) | 96.7% ($0.74) |
| Sonnet 5.5 | - | high보다 약 7점 낮음 (비용 약 59%) | 87.6% ($0.11) | 측정 없음 |
| Fable 5.2 | 94.6% ($0.39) | 측정 없음 | 96.3% ($1.39) | 측정 없음 |
| Haiku 5.5 | 측정 없음 | 측정 없음 | 측정 없음 | 측정 없음 |

- Opus는 high에서 꺾입니다. medium에서 high는 +2.5점에 1.4배, high에서 xhigh는 +1.4점에 약 2.5배입니다.
- Sonnet high와 Opus low가 같은 점수, 같은 비용입니다. Sonnet medium은 내부 에이전트 코딩에서 62.7%, high는 77.8%였습니다.
- Opus xhigh(96.7%, $0.74)가 Fable high(96.3%, $1.39)와 같은 수준입니다. Fable은 Opus xhigh로 안 되는 일에만 근거가 있습니다.
- FrontierCode 2.0에서 Fable은 high 45.3%, xhigh 49.1%이고, Fable high가 Opus max(45.5%)와 같습니다.
- Haiku는 effort별 코딩 점수가 없습니다. 벤더 안내: low는 검색이나 확인을 건너뛰고 일찍 멈춤, 에이전트 코딩은 medium부터,
  긴 작업은 high, xhigh와 max는 Sonnet과 비교한 뒤에 쓸 것.

오케스트레이션 측정(벤더):

- Opus 오케스트레이터 + Sonnet 서브에이전트: 전부 Opus일 때보다 약 3분의 1 싸고 점수는 비슷합니다.
- Opus medium + Haiku 서브에이전트(기본 effort): 비용 32% 감소, 통과율 약 4%p 하락(95% 구간 1.3~7.1).
- 결함 탐색(한 컨텍스트보다 큰 일): Opus+Sonnet F1 0.831($139), Opus+Haiku 0.677($47), Fable 단독 high 0.909($563).
- Fable을 오케스트레이터로 쓰면 Opus보다 19% 비싸고 점수는 비슷합니다.
- 싸게 돌리고 실패한 것만 high로 다시 돌리면 약 97%에 $0.17~$0.24로, 전부 high(95.3%, $0.29)보다 낫습니다.
- 위임이 단일 모델을 이긴 경우는 (가) 비용 꼬리가 긴 일상 작업과 (나) 한 컨텍스트보다 큰 일뿐입니다. 한 줄로 이어진 작업이나
  한 컨텍스트에 들어가는 작업은 오케스트레이터 모델을 낮은 effort로 혼자 돌리는 쪽이 매번 이겼습니다.

### 3.2 GPT (독립, Artificial Analysis 코딩 에이전트 지수 v2.1, Codex harness, 괄호는 과제당 비용)

| 모델 | low | medium | high | xhigh | max |
|---|---|---|---|---|---|
| 6.2 Sol | 37 ($0.33) | 45 ($0.57) | 47 ($0.76) | 50 ($0.90) | 49 ($1.22) |
| 6.2 Astra | 36 ($0.70) | 49 ($1.20) | 52 ($2.37) | 53 ($3.20) | 53 ($5.12) |
| 6.1 Terra | 측정 없음 | 측정 없음 | 측정 없음 | 측정 없음 | 49 ($1.53) |
| 6 Luna | 측정 없음 | 측정 없음 | 측정 없음 | 측정 없음 | 26 ($0.19) |

Terminal-Bench 4.1 (독립, 같은 기관 측정):

| 모델 | low | medium | high | xhigh | max |
|---|---|---|---|---|---|
| 6 Luna | 0.0% | 2.5% | 5.1% | 8.1% | 12.6% |
| 6.1 Terra | 15.2% | 31.8% | 42.9% | 46.5% | 56.6% |
| 6.2 Sol | 37.9% | 53.5% | 58.1% | 55.1% | 60.1% |
| 6.2 Astra | 51.0% | 59.1% | 62.1% | 66.2% | 64.6% |

DeepSWE v1.1 (벤더 측정, GPT-6 세대, 괄호는 과제당 비용):

| 모델 | low | medium | high | xhigh | max |
|---|---|---|---|---|---|
| 6 Luna | 2.4% ($0.006) | 44.5% ($0.05) | 59.3% ($0.08) | 61.3% ($0.11) | 66.6% ($0.22) |
| 6 Sol | 37.2% ($0.16) | 56.6% ($0.38) | 65.3% ($0.64) | 66.6% ($1.00) | 68.8% ($2.74) |
| 6.1 Sol | 64.4% ($0.17) | 73.0% ($0.42) | 75.2% ($0.65) | 71.9% ($0.79) | 71.9% ($1.57) |
| 6 Astra | 67.0% ($1.60) | 72.8% ($3.08) | 73.2% ($3.92) | 74.1% ($4.43) | 73.2% ($7.50) |

- Luna는 effort에 따라 사실상 다른 모델입니다. low는 2.4%, max는 66.6%입니다. 큰 상승은 xhigh가 아니라 max에서 나옵니다.
- Luna max가 Sol급으로 보이는 것은 DeepSWE뿐입니다. 독립 측정(Terminal-Bench 12.6~15.2%, FrontierCode 2.0 22.7%, 코딩 에이전트
  지수 26)에서는 Sol(60%, 43.8%, 49)에 한참 못 미칩니다. 명세가 분명한 수정에는 강하고, 터미널 작업과 병합 가능한 넓은 변경에는
  약하다고 읽는 것이 자료와 맞습니다.
- Luna max는 도구가 고장 났을 때 알리지 않고 추측하는 비율이 28.7%입니다(Sol 4.9%, 벤더 측정). 보고를 그대로 믿으면 안 됩니다.
- Terra는 effort에 가장 민감합니다. high부터 쓸 만하고 max에서 Sol max와 같은 점수(49)를 내지만 과제당 비용($1.53)과 시간
  (28분)은 Sol max($1.22, 17.5분)보다 큽니다. 2절 종합 지수의 과제당 비용으로 Terra xhigh($0.40)는 Sol medium($0.41)과
  같고, Terminal-Bench 4.1 점수는 Terra xhigh 46.5%, Sol medium 53.5%로 낮습니다. 비용과 점수는 서로 다른 측정에서 왔습니다.
- 6.2 Sol의 max는 지표마다 다릅니다. 코딩 에이전트 지수에서는 high~xhigh에서 끝나고 max가 xhigh보다 낮습니다(50 → 49).
  Terminal-Bench에서는 max가 xhigh보다 5점 높고(55.1% → 60.1%), 종합 지수에서는 1점 높습니다(56 → 57). DeepSWE에서 6.1 Sol은
  high가 최고점입니다.
- Astra는 medium에서 대부분 나오고 high 위로 평평합니다. Sol xhigh(50, $0.90)가 Astra high(52, $2.37)에 근접합니다.

## 4. 등급별 가성비 지점과 라우팅 가설

| slot | Claude | GPT | 성능이 나오는 곳 | 기본 effort (가설) | 쓰지 않는 effort |
|---|---|---|---|---|---|
| micro | Haiku 5.5 | 6 Luna | high부터, 최고 effort까지 계속 오름 | Haiku xhigh, Luna max | low, medium |
| light | Sonnet 5.5 | 6.1 Terra | high | xhigh (high와 비교해 확정) | low, medium |
| standard | Opus 5.5 | 6.2 Sol | medium~high | high, 깊거나 민감하면 xhigh | max |
| strategic | Fable 5.2 | 6.2 Astra | medium | high, 최고 난도만 xhigh | max |

어떤 일을 어디에 맡기나(가설):

| 일 | slot | 근거 |
|---|---|---|
| 작고 기계적인 조사(파일 찾기, 값 확인) | micro | 지금 제품 규칙. Luna·Haiku가 싸고 빠름 |
| 작고 명세가 분명한 구현(한두 파일, 테스트가 있는 수정) | micro, 검증 포함 | DeepSWE의 Luna max, 소유자 경험. **이 저장소 미측정** |
| 한정된 일상 구현, 조사, 문서 | light | Sonnet high = Opus low. Opus+Sonnet 서브에이전트가 3분의 1 쌈 |
| 리뷰, 넓은 구현, 깊은 추론이 필요한 한정 구현 | standard | Opus high 95.3%. Sol high~xhigh |
| 민감한 일 | standard 이상 | 지금 제품 규칙. 판정이 망설인 일은 `raiseOnUncertainty=true`일 때만 올림(기본 꺼짐). 기본 `keepNativeFrom=standard`에서는 standard 이상으로 판정된 첫 시도를 라우팅하지 않고 Main의 모델로 둠 |
| 계획, 처음 보는 문제, 넓고 깊은 구현 | strategic | Fable/Astra는 그 위 등급이 없는 일에만 |
| 터미널 조작이 많은 일, 여러 파일에 걸친 병합 | micro 금지 | Luna의 Terminal-Bench·FrontierCode 결과 |

운영 규칙(가설):

1. 모든 위임의 effort가 정해져 있어야 합니다. Claude 서브에이전트는 세션 effort를 물려받지 않고(기본 medium), Codex는 기본이
   low입니다. Jev 훅이 라우팅한 위임은 훅이 고른 프로필이 model·effort를 정하므로 Main은 적지 않습니다. 직접 적으면 그 위임은
   라우팅되지 않습니다(`EXPLICIT_NATIVE_SETTINGS_PRESERVED`). 기본 `keepNativeFrom=standard`에서는 standard 이상으로 판정된
   첫 시도를 라우팅하지 않습니다. 그 위임은 Main이 쓴 그대로 가고, effort도 Main이 적은 값이나 런타임 기본값입니다.
2. Main(오케스트레이터)은 standard 등급으로 충분합니다. 최상 등급 오케스트레이터는 19% 비싸고 점수가 같았습니다.
3. 한 컨텍스트에 들어가는 한 줄짜리 작업은 위임하지 않는 편이 쌉니다. 위임은 일상 작업의 묶음과 컨텍스트보다 큰 일에 씁니다.
4. 실패하면 같은 모델에서 effort를 한 단계 올려 한 번 다시 하고, 그래도 실패하면 한 slot 올립니다.
5. 자동 압축은 250k에서 걸리게 두고 272k를 넘기지 않습니다(GPT 가격 구간). Haiku는 100k를 넘으면 5배이므로 그런 과제의 비용을
   따로 적습니다.
6. micro의 보고는 검증 없이 완료로 치지 않습니다.

## 5. 이 저장소에서 잰 것

- 기본 모델(Fable medium)은 과제 세트 2의 후보 18개를 2회씩 모두 통과했습니다(36/36). Sonnet medium은 34/36, 비용은 약 3분의 1.
- 첫 라우팅 실험: 제품이 12건 모두 Opus high/xhigh로 보냈고 기본 모델보다 1.33~1.44배 비쌌습니다. 통과 수는 같았습니다.
- 비용 실험 1회차: judge 인증 실패로 라우팅 0건. 같은 모델 세 번의 합계가 1.14배까지 달랐고, 한 과제가 합계의 약 40%였습니다.
- (2026-11-26 기준) Haiku와 GPT 모델 넷은 그때까지 이 저장소에서 돌리지 않았습니다. 2026-11-27에 6절의 1단계를 돌렸고 그
  결과는 [`ROUTING_STRUCTURE.ko.md`](ROUTING_STRUCTURE.ko.md)에 있습니다.

## 6. 확인할 가설과 실험

과제는 과제 세트 2의 dev 과제 10개만 씁니다. held-out 8개는 쓰지 않습니다. 라우터와 judge를 거치지 않고 모델과 effort를 직접
고정해 과제 하나를 새 프로젝트 사본에서 풉니다. 채점은 기존 채점기입니다. 압축 기준은 모두 250k입니다.

| 가설 | 비교하는 칸 | 채택 기준 |
|---|---|---|
| H1. light는 xhigh가 high보다 값을 한다 | Sonnet high 대 xhigh, Terra high 대 xhigh | xhigh의 통과가 더 많거나, 같고 비용이 1.2배 미만 |
| H2. micro는 최고 effort에서 작은 구현을 light만큼 통과한다 | Haiku xhigh, Luna max 대 Sonnet xhigh, Terra xhigh (작은 과제) | 통과 수가 낮지 않고 비용이 1/1.2 이하 |
| H3. Luna는 xhigh보다 max가 낫다 | Luna xhigh 대 max | max의 통과가 더 많음 |
| H4. standard는 high로 충분하다 | Opus medium 대 high, Sol medium 대 high | medium의 통과가 낮지 않으면 medium, 아니면 high |
| H5. Codex의 light는 Terra보다 Sol medium이 낫다 | Terra xhigh 대 Sol medium | Sol medium의 통과가 낮지 않고 비용이 1.2배 미만 |
| H6. strategic은 이 과제들에 필요 없다 | Fable high, Astra high 대 Opus high, Sol high | 통과 수가 같으면 필요 없음(비용만 기록) |
| H7. 250k 자동 압축(272k 가격 구간 아래 유지)이 큰 과제의 비용을 줄인다 | h15의 비용을 1회차(기본 압축)와 비교 | 참고만. 1회 실행이라 판정하지 않음 |

실행 순서:

1. **0단계(8회)**: 모델마다 과제 1개. 권한, effort 적용 여부, 사용량 기록 방식 확인. Codex 사용량을 읽을 수 없으면 멈춥니다.
2. **1단계(80회)**: Haiku xhigh, Sonnet xhigh, Opus high, Fable high, Luna max, Terra xhigh, Sol high, Astra high.
3. **2단계(60회)**: Sonnet high, Opus medium, Haiku high, Luna xhigh, Terra high, Sol medium.
4. **3단계(최대 40회)**: 비용 비가 1/1.2~1.2 사이이거나 통과 수가 1 차이인 칸만 반복.
5. 정책을 고정한 뒤 **라우팅 확인 1회**: judge 인증을 확인하고, Main을 controller 모드로 두어 Main의 토큰과 합계 비용을 잽니다.
6. 마지막에 held-out 8개로 한 번만 확인합니다.

과제 크기별로 나눠 적습니다. 1회차 기본 모델 비용 기준으로 작은 과제(h07, h09, h11), 중간 과제(h01, h03, h05, h13, h18), 큰
과제(h15, h16)입니다. 과제 10개에서 1개 차이는 구분하지 않습니다.

## 7. 한계

- Haiku, Luna, Terra의 effort별 코딩 측정은 벤더 차트나 단일 기관 측정뿐이고, Haiku는 그것도 없습니다.
- 벤더 측정은 벤더가 고른 과제와 설정입니다. Luna의 DeepSWE 결과는 독립 측정에서 재현되지 않았습니다.
- 종합 지수는 코딩이 아닙니다. 코딩 측정이 있는 곳에서는 코딩 측정을 우선했습니다.
- 과제 세트 2는 상위 모델에 쉬워서(기본 모델 만점) 상위 등급 사이의 품질 차이는 보이지 않을 수 있습니다. 그 경우 비용만 얻습니다.
- 모델과 가격은 바뀝니다. 이 문서의 숫자는 조사한 날의 값입니다.

## 8. 추가 조사 (2026-11-27): 두 런타임의 위임 하니스

모델 여럿이 조사했고 답마다 다른 모델이 출처를 다시 열어 대조했습니다. 사람은 검토하지 않았습니다. "확인하지 못함"은 찾지 못했다는
뜻이지 없다는 뜻이 아닙니다.

### 8.1 Codex의 Ultra

- **effort 값입니다.** 모델 이름도 요금제도 아닙니다. `model_reasoning_effort`의 값이 low, medium, high, xhigh, max, ultra입니다.
- **max와 하는 일이 다릅니다.** 공식 문서의 설명으로 max는 모델 하나에 한 작업을 더 오래 생각하게 하고, Ultra는 최대 추론에 더해
  Codex가 요청 없이도 하위 에이전트에게 일을 나눠 병렬로 시킵니다. 다른 effort에서는 위임을 따로 요청해야 합니다.
- **지원 모델.** Luna는 지원하지 않습니다(문서: "up to Max, but not Ultra"). Terra, Sol, Astra의 지원은 설치된 CLI 0.172.0에 든
  모델 목록에서만 읽었고 문서 문장으로는 확인하지 못했습니다. 문서는 "자격이 있는 계정과 지원 모델에서만"이라고 적고, 자격
  조건은 확인하지 못했습니다.
- **고르는 법.** 대화형은 `/model` → 모델 선택 → "More reasoning…". 설정 파일은 `model_reasoning_effort = "ultra"`. CLI에 전용
  플래그는 없습니다. `-c`로 한 번만 지정할 수 있을 것으로 보이지만 돌려 보지 않았습니다.
- **비용.** 따로 정해진 값이 없고, 모델과 작업·하위 에이전트가 쓴 토큰으로 계산됩니다. 문서는 하위 에이전트 작업이 토큰을 더
  쓴다고만 적습니다. 배수는 확인하지 못했습니다.
- **측정.** Ultra로 잰 독립 벤치마크는 찾지 못했습니다. Terminal-Bench 순위표의 Codex 항목 열하나 가운데 열이 max, 하나가
  xhigh이고, Artificial Analysis의 Codex 페이지에서 읽힌 것은 Astra max뿐입니다.
- **모르는 것.** `codex exec`(비대화형)와 API 키 인증에서 Ultra의 위임이 동작하는지. 동작하지 않는다는 사용자 보고가 하나 있고
  관리자 답은 없습니다. 하위 에이전트가 어느 모델과 effort로 도는지, 기본 동시 실행 수.
- 이 조사에서 읽힌 Terminal-Bench의 max 값(Astra 62.1, Sol 61.5, Terra 53.3, Luna 15.2)은 3.2절의 값과 일부 다릅니다. 읽은 날짜나
  판이 다른 것으로 보이며 맞춰 보지 않았습니다.

### 8.2 Claude Code의 ultracode(Workflow)

- **켜는 법.** `/effort ultracode`, 설정의 `"ultracode": true`, `--effort ultracode`, 또는 요청 글에 `ultracode`를 적으면 그 작업
  한 번. v2.1.284부터 `/effort ultracode`와 설정 키는 effort를 바꾸지 않고, `--effort ultracode`만 xhigh를 함께 켭니다.
- **역할.** 스크립트가 반복·분기·중간 결과를 쥐고 하위 에이전트가 읽기·쓰기·명령을 합니다. Main의 문맥에는 최종 결과만 남습니다.
- **Main이 직접 일하는 것을 막는 장치는 찾지 못했습니다.** 위임은 모델에게 주는 지시입니다("대화나 사소한 수정만 혼자").
- **에이전트마다 모델과 effort를 줄 수 있습니다.** `agent(prompt, {model, effort})`. 생략하면 Main의 모델과 effort를 물려받고,
  생략이 기본 권장입니다. 그래서 아무것도 적지 않으면 하위 에이전트가 모두 Main과 같은 모델로 돕니다.
- **한도.** 동시 16개(기본), 실행 한 번에 1,000개.
- **훅.** 스크립트 안의 `agent()`가 Agent 도구의 PreToolUse 훅을 거치는지는 확인하지 못했습니다. 이 저장소의 훅은 안쪽 에이전트의
  모델을 바꾸지 않습니다. 아래는 이 조사 뒤의 코드 기준입니다. 기본(`JEV_WORKFLOW_POLICY=warn`)은 Workflow 호출을 기록하고
  알리기만 합니다. 2026-11-30에 더한 `route`(Claude `active` 모드, `JEV_ALLOW_EGRESS=true`일 때)에서는 실행 전에 스크립트를 읽어
  `agent()` 호출을 검사합니다. 배정이 없는 호출(옵션 없음, `agentType`·`model` 없음, 내장 `agentType` 등)과 설치되지 않은 Jev
  프로필 이름은 거부합니다. custom `agentType`, 계산식 `agentType`, `agentType` 없는 명시 `model`, `/* jev:native */`는
  통과합니다. 실행된 에이전트가 배정대로 돌았는지는 `SubagentStart` 기록의 `agentType`으로 대조할 수 있지만, 코드가 자동으로
  대조하지는 않습니다([`SETUP.ko.md`](SETUP.ko.md)).
- **기록.** 에이전트별 토큰은 `/workflows`에, 모델별 합계는 SDK의 `modelUsage`에 있습니다. 에이전트별 비용 기록은 찾지 못했습니다.
- **측정.** 공식 문서는 같은 작업을 대화로 할 때보다 토큰을 "의미 있게 더" 쓸 수 있다고만 적습니다. 단일 세션과 견준 정량
  측정은 찾지 못했습니다.

### 8.3 두 하니스가 뜻하는 것

- 두 런타임 모두 "나눠 맡기기"가 하니스에 들어 있지만, **하위 에이전트를 어느 등급으로 돌릴지는 하니스가 정해 주지 않습니다.**
  Claude는 적지 않으면 Main과 같은 모델이고, Codex는 확인하지 못했습니다.
- **위임했을 때의 통과율과 합계 비용을 잰 공개 측정은 어느 쪽에도 없습니다.** 6절 5번의 라우팅 확인이 그 측정입니다.

## 출처

- Anthropic 가격: <https://platform.claude.com/docs/en/about-claude/pricing.md>
- Anthropic 비용·지능 최적화 안내(코딩 측정, 오케스트레이션 측정): <https://platform.claude.com/docs/en/about-claude/models/optimizing-for-cost-and-intelligence>
- Anthropic Fable 5.2 소개: <https://www.anthropic.com/claude-fable-and-mythos-5-2>
- OpenAI 가격: <https://developers.openai.com/api/docs/pricing>
- OpenAI GPT-6 Sol·Luna 출시 글: <https://openai.com/index/introducing-gpt-6-sol-and-luna/>
- OpenAI GPT-6.1 Terra 출시 글: <https://openai.com/index/introducing-gpt-6-1-terra/>
- OpenAI GPT-6.1 Sol 출시 글: <https://openai.com/index/introducing-gpt-6-1-sol/>
- Artificial Analysis 모델 페이지: <https://artificialanalysis.ai/models/gpt-6-2-sol>, <https://artificialanalysis.ai/models/gpt-6-2-astra>, <https://artificialanalysis.ai/models/claude-haiku-5-5>
- Artificial Analysis 코딩 에이전트 비교: <https://artificialanalysis.ai/agents/coding-agents/comparisons/claude-code-vs-codex>
- Codex 설정·모델·하위 에이전트·요금 문서(2026-11-27 읽음): <https://learn.chatgpt.com/docs/config-file/config-reference>, <https://learn.chatgpt.com/docs/models>
- Claude Code 문서의 workflows, model-config, sub-agents, hooks 쪽과 변경 기록(2026-11-27 읽음): <https://code.claude.com/docs>
