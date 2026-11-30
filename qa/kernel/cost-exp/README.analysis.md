# 분석 (README에 넣을 절의 초안)

세 세션이 **모두 끝난 뒤에** 한 번 실행합니다(규칙 10). 분석 도구는 읽기만 합니다. 네트워크를 쓰지 않고 세션을 시작하지 않습니다.

## 도구

| 파일 | 하는 일 |
|---|---|
| `analyze.mjs` | arm 하나의 분석. 채점(`../taskset-2/checkers/check.mjs`, dev 10개) + transcript + hook 상태 → arm 파일(JSON) |
| `compare.mjs` | arm 파일 세 개를 사전 등록한 규칙(12, 14, 15)대로 읽어 글로 출력 |
| `usage.mjs`, `prices.json` | transcript의 모델별 토큰과 정가 환산. `analyze.mjs`가 그대로 씁니다 |
| `freeze.mjs` | 고정 입력의 해시 기록과 확인 |
| `analysis.test.mjs`, `analyze-fixtures.mjs` | 오프라인 테스트와 합성 세션 자료 생성기 |

`make-verification.mjs`는 만들지 않았습니다. 이 실험은 평가 행을 만들거나 가져오지 않으므로(규칙 11) collector에 넘길 파일이 필요 없습니다.

## 실행 전 확인

```sh
cd qa/kernel/cost-exp
node --test analysis.test.mjs          # 21 pass
node freeze.mjs --check                # as frozen
node ../taskset-2/freeze.mjs --check   # as frozen
```

`freeze.mjs`는 첫 세션 전에 한 번 실행해 `FROZEN.json`을 씁니다(`node freeze.mjs`). `session-prefix.txt`나 `session-prompt.txt`가
아직 없으면 아무것도 쓰지 않고 멈춥니다. 기록하는 것: `prices.json`, `session-prefix.txt`, `session-prompt.txt`, 세션을 준비·확인하는
도구(`*.mjs`), 분석 도구, `../taskset-2/FROZEN.json`과 이 실험이 직접 읽는 세 파일, `../routing-exp/base-registry.json`.

`--check`는 고정 입력이 하나라도 다르면 실패합니다. `analyze.mjs`·`compare.mjs`만 달라진 경우는 알려 주기만 하고 실패하지 않습니다.
규칙 3이 "실제 파일을 **읽는 방법**"의 수리를 허용하기 때문이고, 수리했다면 `PROTOCOL.md` 8절에 적어야 합니다. 그것도 실패로 보려면
`node freeze.mjs --check --strict`를 씁니다.

실행 2에는 따로 기록이 있습니다(`FROZEN.run2.json`, `node freeze.mjs --run 2`, 확인은 `node freeze.mjs --run 2 --check`). 실행 1의
기록에 더해 `RUN2.md`(전체, 그리고 상태 줄·6절·8절을 뺀 사전 등록 부분), `base-registry-run2.json`, 제품의 버전과 tree 해시가 들어갑니다. `FROZEN.json`은 실행 1의 기록이라 다시 쓰지
않습니다(`node freeze.mjs`는 파일이 있으면 멈춤). 실행 1이 끝난 뒤 실행 2를 위해 바꾸거나 더한 도구 셋은 실행 1의 `--check`가
이름을 알려 주기만 하고 `--strict`에서만 실패합니다. 실행 2의 분석에서 arm N은 실행 1의 arm 파일을 씁니다(`README.arm.md`의
"실행 2" 8번).

## 분석 명령

`$WORK`는 세션을 돌린 작업 폴더입니다. arm마다 프로젝트 사본, transcript 폴더(Main의 `*.jsonl`이 바로 아래, 서브에이전트 파일이
`subagents/` 아래), hook 상태 폴더(R과 L만)가 필요합니다.

```sh
node analyze.mjs --arm N --project "$WORK/arm-n" --transcripts "$WORK/transcripts-n" --out "$WORK/arm-n.json"
node analyze.mjs --arm R --project "$WORK/arm-r" --transcripts "$WORK/transcripts-r" \
  --state-dir "$WORK/state-r" --out "$WORK/arm-r.json"
node analyze.mjs --arm L --project "$WORK/arm-l" --transcripts "$WORK/transcripts-l" \
  --state-dir "$WORK/state-l" --out "$WORK/arm-l.json"

node compare.mjs --n "$WORK/arm-n.json" --r "$WORK/arm-r.json" --l "$WORK/arm-l.json"          # 글
node compare.mjs --n "$WORK/arm-n.json" --r "$WORK/arm-r.json" --l "$WORK/arm-l.json" --json   # 같은 내용의 JSON
```

`--project`가 없는 폴더이거나 템플릿의 파일이 하나도 없는 폴더면 `analyze.mjs`는 arm 파일을 쓰지 않고 exit 1로 멈춥니다(경로를
잘못 적은 것이 "0/10 통과"로 읽히지 않게). 템플릿 파일 일부만 없으면 분석하고 경고를 남깁니다.

`--registry <파일>`(선택)은 그 arm의 `registry.json`(`$WORK/cost-exp-arm-<R|L>/registry.json`)입니다. route의 backend(`sonnet` 같은
별칭)가 기록상 어떤 모델 id인지(`resolvesTo`)를 거기서 읽습니다. 주지 않으면 사전 등록된 선언(`../routing-exp/make-arm-config.mjs`의
`DECLARED_IDS`)을 씁니다. `make-arm-config.mjs`에 `--declare`를 썼다면 반드시 줍니다. 쓴 값은 arm 파일의 `routeModelIds`에 남습니다.

arm 파일과 `compare.mjs`의 출력에는 경로, 세션·agent·tool-use id, prompt 글이 들어가지 않습니다. 결과 폴더에 그대로 넣을 수 있습니다.

## arm 파일에서 읽는 것

- `tasks[]`: 과제별로 위임 여부, `check.done`·`check.passed`·실패한 검사 이름, 서브에이전트의 agent type·모델·effort(host 기록),
  토큰(`input`, `output`, `cacheRead`, `cacheWrite5m`, `cacheWrite1h`, `cacheWriteUnsplit`), API turn, 도구 호출, 시간, 정가 USD,
  라우팅된 프로필과 적용 여부. arm L에는 `ranAsLightProfile`(light 슬롯 프로필로 실제 실행됐는지)과 아니면 그 이유가 있습니다.
- `main`: Main 세션의 모델별 토큰과 USD, turn 수, `Agent` 호출 수, host 거부 수, 시작 글 확인(`prompt`).
- `totals.usd`: `subagents`, `main`, `total`. `totals.judge`: judge 요청 수·토큰·지연(금액 없음).
- `warnings`와 과제별 `notes`: 읽지 못했거나 기대와 다른 것.

알아 둘 규칙:

- 위임되지 않은 과제는 프로젝트 파일이 맞아도 통과하지 못한 것으로 셉니다(`counted`).
- 한 과제에 서브에이전트가 여러 번 실행됐으면 첫 실행만 과제 행에 적습니다. 나머지는 `totals.unlinkedSubagents`에 토큰과 USD로
  따로 적고, **arm 합계(`totals.usd.total`)에는 넣습니다**(그 arm이 실제로 쓴 토큰이므로). 이런 실행이 있으면 경고가 나옵니다.
- 가격이 없는 모델, 사용량 기록이 없는 서브에이전트가 하나라도 있으면 그 과제의 USD와 그것이 들어가는 합계는 `null`입니다.
  추측해서 채우지 않습니다. **API turn 일부에만 사용량이 없을 때도 같습니다**: 그 서브에이전트(또는 Main)의 USD는 `null`이고
  잰 부분의 값은 `usdLowerBound`에 따로 남으며, `totals.usd`의 해당 항목과 `total`이 `null`이 되고 경고가 나옵니다
  (`totals.turnsWithoutUsage`에 개수). `compare.mjs`는 그 arm의 비와 판정을 `not computable`로 적고 맨 위에 `WARNING`을 찍습니다.
- `Agent` 호출 하나의 prompt에 과제 글이 둘 이상 들어 있으면 그 과제들은 같은 서브에이전트에 이어집니다. 그 서브에이전트는
  합계에 **한 번만** 들어가고(`totals.sharedSubagentRuns`), 과제별 USD는 `null`입니다(한 과제의 비용으로 나눌 수 없음).
  그 과제가 들어간 부분 비교(규칙 14, 15)는 `not computable`이 됩니다.
- cache write에 수명 구분(5분·1시간)이 없으면 5분 가격으로 계산하고 그 토큰 수를 `unsplitCacheWriteTokens`와 경고에 적습니다.
- 위임 글과 과제 글은 먼저 그대로 비교하고, 안 맞으면 공백을 정규화해서, 그래도 안 맞으면 전각·ASCII 변형까지 정규화(NFKC)해서
  비교합니다. 정규화가 필요했던 과제는 `delegation.linkedBy`(`whitespace` 또는 `nfkc`)와 경고로 남습니다.
- 세션의 첫 메시지에 `../taskset-2/main-prompt-dev.txt`가 들어 있는지, `session-prompt.txt`가 있으면 그것도 들어 있는지 확인하고,
  그보다 더 들어 있는 글자 수(host가 덧붙인 글)를 `main.prompt`에 적습니다.
- arm N의 기록에 거부된 호출이나 `general-purpose`가 아닌 agent type이 있으면 `totals.noRoutingCheck.clean`이 `false`이고
  `compare.mjs`가 맨 위에 `WARNING`을 찍습니다(규칙 13). 과제의 첫 실행만이 아니라 세션의 **모든** `Agent` 호출(과제 글이 없는
  호출 포함)과 **모든** 서브에이전트 기록을 봅니다. `--state-dir`을 준 arm N에 route 이벤트가 있어도 `false`입니다. 흔적은 없지만
  agent type을 읽을 수 없는 실행(meta 파일이나 transcript 없음)이 하나라도 있으면 `clean`은 `true`가 아니라 `null`("확인하지
  못함")이고, 이때도 `WARNING`이 나옵니다.
- arm L의 `ranAsLightProfile`은 route가 light 프로필이고, 서브에이전트가 그 agent type으로 실행됐고, **기록된 모델이 route의
  backend의 모델일 때만** `true`입니다(`route.modelAsRouted`). agent type은 light 프로필인데 기록된 모델이 다르면(예: 기본 모델)
  `false`와 이유, 경고가 남고 light만의 비교에서 빠집니다. 모델 기록이 없으면 `null`입니다. `route.modelEqualsBackend`는 두 문자열을
  그대로 비교한 값이라 backend가 별칭이면 늘 `false`입니다. 판정에는 쓰지 않습니다.
- USD는 소수 넷째 자리로 반올림합니다. 과제별 USD는 그 과제 토큰의 값이고, arm 합계는 토큰을 모두 더한 뒤 계산한 값이라
  과제별 숫자의 합과 마지막 자리가 다를 수 있습니다.

## `compare.mjs`의 출력을 읽는 법

1. **통과 수**와 통과하지 못한 과제의 실패한 검사 이름. 비용은 통과 수와 함께만 읽습니다.
2. **arm별 정가 비용**: 합계, 서브에이전트, Main.
3. **규칙 12**: arm 쌍마다 합계 비용의 비(큰 쪽 ÷ 작은 쪽)와 판정. 1.2 미만이면 `not distinguishable`, 1.2 이상이면 `difference`.
   어느 한쪽의 합계가 `null`이면 `not computable`입니다. 판정은 0.0001달러 단위의 정수로 계산합니다.
4. **규칙 14**: 통과 수 차이와 품질 읽기(차이 0은 `same pass count`, 1은 `not distinguishable`, 2 이상은 `difference`), 그리고
   두 arm이 모두 통과한 과제만의 비용 비. 통과 수가 다를 때 `(required: the pass counts differ)`가 붙습니다.
5. **규칙 15**: L에서 light로 실행된 과제와 아닌 과제(이유 포함), arm 전체 숫자와 light로 실행된 과제만의 숫자를 나란히.
   light로 실행된 과제가 5개 미만이면 `arm L says nothing about the cost of the light profile` 문장이 나옵니다.
6. 라우팅된 것끼리의 비교(첫 실험의 규칙 5: R이나 L에서 route가 보류됐거나 적용되지 않은 과제를 세 arm 모두에서 뺌).
7. 과제별 표(결과, 실행된 프로필·모델·effort, USD, turn·도구 호출·시간)와 과제별 토큰.
8. 모델별 토큰. 서로 다른 모델의 토큰은 더하지 않습니다.
9. Main의 `Agent` 호출 수와 host 거부 수, 시작 글에 더 들어 있던 글자 수.
10. 라우팅과 judge. 11. 시간(참고값).

과제 일부만의 비용(4, 5, 6번)은 **서브에이전트 비용만**의 합입니다. Main의 비용은 과제별로 나눌 수 없어서 arm 합계에만 들어갑니다.
과제 하나의 비용 차이는 arm의 우열로 쓰지 않습니다(규칙 12).
