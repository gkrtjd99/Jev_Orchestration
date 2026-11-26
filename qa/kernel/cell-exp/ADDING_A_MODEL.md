# 새 모델을 같은 조건으로 재는 순서

나중에 나온 모델을 이 실험의 조건 그대로 재고, 그 숫자를 앞선 숫자 옆에 놓는 방법입니다. 코드는 고치지 않습니다. 모델을 선언하는
곳은 [`cells.json`](cells.json)의 `models` 하나뿐이고, 가격은 [`prices.json`](prices.json)에 있습니다. 규칙의 근거는
[`PROTOCOL.md`](PROTOCOL.md)에 있습니다.

이 문서는 모델이 썼고 사람이 검토하지 않았습니다. 아래 순서는 가짜 CLI를 쓰는 테스트로만 확인했고, 실제 모델로 해 본 적은 없습니다.

## 먼저 알아 둘 것

- 이 순서는 **이미 지원하는 CLI(`claude`, `codex`)로 실행되는 모델**에만 맞습니다. 다른 CLI로 실행되는 모델은 실행 명령, 모델·effort
  확인, 사용량 읽기, 유출 감사를 그 CLI에 맞게 새로 써야 합니다. 그것은 코드 변경이고 `harnessVersion`을 올려야 하며, 이 문서의 범위가
  아닙니다.
- 벤치마크 버전(`version.json`의 `benchmarkVersion`)과 지문은 그대로 둡니다. 지문이 바뀌는 변경을 하면 새 숫자는 앞선 숫자와 같은 표에
  들어가지 않습니다.
- 고정 기록(`FROZEN.json`)이 있어도 모델, 가격 항목, 가설을 **더하는 것**은 허용됩니다. `freeze.mjs --check`는 그것을 "added since the
  freeze"로 알리고 실패하지 않습니다. 이미 있는 모델 항목을 **고치는 것**은 고정 위반으로 실패합니다.

## 순서

명령은 저장소 루트에서 실행합니다. `WORK`와 `RESULTS`는 [README.md](README.md)의 "폴더 둘"과 같습니다. 새 모델의 결과는 앞선 실행과
**같은 결과 폴더의 같은 원장**에 덧붙입니다. 그래야 한 표에 나옵니다.

1. **`cells.json`의 `models`에 항목 하나를 더합니다.** 키는 짧은 이름이고 칸 id(`<키>-<effort>`)에 쓰입니다.

   ```json
   "nova": { "id": "<CLI에 넘기는 모델 이름 전체>", "cli": "claude", "vendor": "anthropic", "tier": "light", "price": "<prices.json의 항목 이름>",
     "efforts": [{ "effort": "high", "stage": 4 }, { "effort": "xhigh", "stage": 4 }] }
   ```

   - `cli`는 `claude`나 `codex`입니다. `efforts`의 `effort`는 `low`, `medium`, `high`, `xhigh`, `max` 중 그 CLI와 모델이 받는 값입니다.
   - `stage`는 **아직 쓰지 않은 번호(4 이상)** 로 합니다. 1과 2는 처음 계획의 단계이고 3은 두 번째 반복용으로 예약되어 있습니다. 새
     번호를 쓰면 `--stage 4`가 새 칸만 실행하고, 앞선 단계의 계획과 횟수가 바뀌지 않습니다.
   - `efforts`의 첫 항목이 0단계(확인 실행)에 쓰입니다.
   - 이미 있는 모델의 항목에 effort를 더하지 않습니다(고정 위반). 같은 모델의 다른 effort를 재려면 새 키로 항목을 하나 더 만듭니다.
   - `tier`는 표에 붙는 이름일 뿐이고 계산에 쓰이지 않습니다.

2. **`prices.json`에 가격 항목을 더합니다.** `models`에 숫자를, `basis`에 숫자마다의 출처 표시를 넣고, 구간 가격이 있으면 `tier`에
   기준과 배수를 넣습니다(같은 벤더의 기존 항목과 같은 모양). 항목의 필드는 빠뜨리지 않습니다. 가격 페이지에 없는 숫자는 추정하지 않고
   **`null`이라고 적습니다.** 필드가 빠졌거나 숫자도 `null`도 아니면 도구가 `cells.json`을 읽을 때 거부합니다. `null`의 뜻은 다음과
   같고, 어느 경우에도 0으로 계산하지 않습니다.
   - 기본 가격이 `null`인 종류(예: 캐시 읽기)의 토큰이 실행에서 실제로 쓰이면 그 실행의 비용은 `null`입니다. 쓰이지 않으면 영향이
     없습니다. 그 실행이 들어간 칸의 비용은 `n/a`가 됩니다.
   - 구간 배수(`tier.multiplier`)가 `null`인 종류는 기준을 넘은 요청에서 하한(배수 1)과 상한(그 항목의 가장 큰 배수)으로 나옵니다.

   `version`을 올리고 `checked`를 가격 페이지를 본 날짜로 고칩니다. 기존 모델의 숫자는 고치지 않습니다.

   **새 모델이 이미 있는 두 CLI 가운데 하나로 돌면 네트워크 선언은 건드리지 않습니다.** 실행은 바깥 샌드박스 안에서 돌고, 프록시는
   `cells.json`의 `cli.<claude|codex>.network.allow`에 있는 호스트만 통과시킵니다(`PROTOCOL.md` 4.2절 (5)). 새 모델이 같은 CLI에서 **다른
   호스트**를 부른다면(0단계의 `network.json`에서 `refused.vendor`에 이름이 나오고 실행이 `infrastructure-failure`(`network`)로 끝남)
   그 이름을 `allow`에 더해야 하는데, 그것은 `cli`를 고치는 일이라 **지문이 바뀝니다**: 앞선 숫자와 같은 표에 놓을 수 없고 새 벤치마크
   버전이 됩니다. 다른 벤더의 CLI를 새로 붙이는 것도 같습니다(그 CLI의 `network` 선언, 홈에서 읽고 쓸 수 있는 항목, 명령줄 만들기가 모두
   필요하고, 이 문서의 순서로는 할 수 없습니다).

3. **테스트.** `node --test qa/kernel/cell-exp/*.test.mjs`, 그리고 보통 터미널에서 `node qa/kernel/cell-exp/sandbox-selftest.mjs`
   (바깥 샌드박스의 규칙을 실제로 시험. 모델을 부르지 않음. `FAIL`이 있으면 멈춥니다).
   지문이 바뀌었다는 실패가 나오면 `models` 밖의 것을 건드린 것입니다. 되돌립니다. 테스트는 모델 수, 가격표의 날짜와 버전을 정해
   두지 않으므로 이 순서대로 모델과 가격을 더한 것만으로는 실패하지 않습니다. 처음 계획의 칸과 실행 수(1단계 80회, 2단계 60회)가
   그대로인지는 확인합니다.

4. **고정 확인.** `node qa/kernel/cell-exp/freeze.mjs --check`
   새 모델과 가격 항목이 "added since the freeze"로만 나와야 합니다.

5. **0단계: 새 모델만 확인 실행.**

   ```bash
   node qa/kernel/cell-exp/run-stage.mjs --stage 0 --only-model nova --work "$WORK" --copies "$COPIES" --dry-run
   node qa/kernel/cell-exp/run-stage.mjs --stage 0 --only-model nova --work "$WORK" --copies "$COPIES" --results "$RESULTS"
   node qa/kernel/cell-exp/report.mjs --results "$RESULTS"
   ```

   README의 "0단계에서 확인할 것"을 새 모델에 대해 봅니다. 특히 모델이 출력에서 확인되고 effort의 근거가 앞선 모델과 같은가(Claude는 `requested-not-observable`, Codex는 `observed`), 사용량과 비용을 읽을 수 있는가,
   유출 감사가 `clean`이고 근거가 앞선 실행과 같이 `outer-sandbox`인가(`pattern`이면 `audit.json`의 `outer.missing`을 읽습니다).
   `network.json`의 `refused`가 앞선 모델의 실행과 같은가. 0단계 실행은 결과 표에 들어가지 않습니다.

6. **본 실행.** `node qa/kernel/cell-exp/run-stage.mjs --stage 4 --work "$WORK" --copies "$COPIES" --results "$RESULTS"`
   칸마다 dev 과제 10개, 한 번씩입니다. 한도에 걸리면 풀린 뒤 같은 명령을 다시 실행합니다.

7. **`needs-review` 처리와 보고.** README의 운영자 순서 11, 12, 14와 같습니다.
   `node qa/kernel/cell-exp/report.mjs --results "$RESULTS" --markdown --out "$RESULTS/TABLES.md"`

8. **기록.** 아래 "적어 둘 것"을 `PROTOCOL.md` 10절에 적고, `cells.json`, `prices.json`, 원장, 표를 함께 커밋합니다.

## 고정된 채로 두는 것

새 모델을 재는 동안 아래를 바꾸지 않습니다. 하나라도 바꾸면 벤치마크 지문이 달라지고, 러너가 실행을 거부하거나 새 숫자가 다른 버전의
절로 갑니다.

- 과제 파일과 과제 목록, 과제 크기 구분, 0단계 과제
- prompt 틀(`prompt.txt`)
- 채점기와 프로젝트 템플릿(과제 세트 2의 고정 기록이 지키는 것)
- 자동 압축 기준(250,000 토큰)과 시간 제한(45분)
- 실행의 격리 조건(`cells.json`의 `cli`): 도구 목록, 바깥 샌드박스(`cli.outer`)와 그 안에서 읽을 수 있는 도구, **프록시가 통과시키는
  호스트 목록(`cli.<이름>.network`)**, 실행에 주는 환경 변수(`cli.outer.env`), CLI 홈에서 읽고 쓸 수 있는 항목(`cli.claude.denyReadKeeps`,
  `cli.claude.homeMustBeEmpty`, `cli.claude.homeWrites`, `cli.codex.homeKeeps`, `cli.codex.homeNotExpected`), **로그인 저장 파일과 로그인 확인 명령(`cli.claude.loginStore`,
  `cli.<이름>.loginCheck`)**, 권한 방식, 설정 원천, 읽기 금지 목록, 세션 기록 방식, Codex의 `-c` 덮어쓰기(웹 검색, 계정의 플러그인·앱, 원격 측정 끔). Codex 모델은
  앞선 실행과 같이 사용자 수준 설정이 없는 Codex 홈(`CODEX_HOME`)에서 실행합니다(README 운영자 순서 3)
- 과제 세트 2의 과제별 기록(`candidates/`)과 보고서 도구(`report.mjs`)
- 읽는 규칙의 기준값(비용 비 1.2 등)
- 유출 감사와 상태 규칙, 실패한 실행의 처리(인프라 실패 1회 재실행, 그 밖에는 다시 실행하지 않음)
- 이미 있는 모델과 가격 항목, 가설 H1~H7

실행 횟수도 같게 합니다. 칸마다 과제 10개를 한 번씩이고, 결과를 보고 나서 특정 과제를 다시 돌리지 않습니다.

## 적어 둘 것

`PROTOCOL.md` 10절에 한 항목으로 적습니다.

- 더한 모델의 키, 모델 이름 전체, CLI, effort, 단계 번호
- **CLI 버전.** 원장 줄마다 `cliVersion`이 자동으로 적히지만, 앞선 실행과 버전이 다르면 그 사실을 글로도 적습니다
- **가격의 출처와 확인한 날짜.** 가격 페이지 주소, 본 날짜, `prices.json`의 새 `version`. 페이지에 없어 `null`로 둔 숫자
- 실행한 날짜와 구독 종류(한도에 영향)
- 0단계에서 본 것 중 앞선 모델과 달랐던 것(이벤트 모양, 받아들여지지 않은 effort 등)과 그 때문에 한 일
- 결과에 들어가지 않은 실행의 수와 이유(`misconfigured`, `contaminated`, `needs-review`, `infrastructure-failure`)
- `node qa/kernel/cell-exp/freeze.mjs --check --strict`의 출력

## 새 숫자가 앞선 숫자 옆에 놓이는 방법

- `report.mjs`는 원장의 줄을 **벤치마크 버전별로** 묶습니다. 새 모델의 줄이 같은 `benchmarkVersion`과 같은 지문을 가지면 앞선 칸과
  **같은 표의 새 행**으로 나옵니다. 버전이나 지문이 다르면 같은 표에 넣기를 거부하고 다른 절로 냅니다.
- 표의 각 행에는 `CLI version`과 `run dates` 열이 있습니다. 새 행은 앞선 행과 CLI 버전과 날짜가 다르게 나옵니다. **같은 표에 있다고 같은
  날, 같은 CLI로 잰 것은 아닙니다.** CLI가 바뀌면 시스템 prompt, 도구, 압축 방식이 달라질 수 있고, 그 차이는 모델의 차이와 구분되지
  않습니다. 표를 인용할 때 두 열을 함께 옮깁니다.
- 비용은 줄마다 적힌 `priceVersion`의 가격으로 계산된 값입니다. 가격표가 바뀌어도 앞선 줄의 비용은 다시 계산되지 않습니다. 절 머리에
  쓰인 가격표 버전이 둘 이상이면 그렇게 읽습니다.
- **가설 H1~H7에는 들어가지 않습니다.** 가설의 비교 쌍은 실행 전에 적어 둔 것입니다. 새 모델에 대한 비교를 판정하려면 실행하기 **전에**
  `cells.json`의 `hypotheses`에 새 id(H8 등)로 쌍과 규칙을 더하고 10절에 날짜와 함께 적습니다. 결과를 본 뒤에 더한 비교는 사전 등록이
  아니므로 탐색이라고 적습니다. 보고서는 고정 기록에 없는 가설을 "고정 뒤에 더함"으로 표시합니다. 그 표시는 더한 시점이 실행
  전인지 후인지를 가리지 못하므로 10절의 날짜가 근거입니다. 비용 비를 읽는 규칙(`higherEffortWorthIt`, `cheaperAndNotWorse`,
  `notWorseAndCostBelow`)의 쌍은 **같은 CLI의 두 칸**이어야 합니다. 다른 CLI의 칸을 넣으면 도구가 `cells.json`을 거부합니다. 두 CLI의
  비용은 harness가 달라 판정에 쓰지 않기 때문입니다.
- 3단계(두 번째 반복)는 가설의 쌍에만 적용됩니다. 가설에 넣지 않은 새 칸은 한 번씩만 실행됩니다.
- 과제 10개, 한 번씩이라는 표본 크기는 그대로입니다. 통과 수 1 차이는 차이로 읽지 않습니다(`PROTOCOL.md` 6절).

## 오염에 대한 주의

dev 과제 글, 검사, 템플릿, 참조 해법이 있는 과제 세트 2는 **공개 저장소**에 있습니다. 이 저장소가 공개된 뒤에 학습한 모델은 과제와
검사를 학습 자료로 봤을 수 있습니다. 실행 중의 유출 감사는 그 실행이 답에 닿았는지만 보고, 학습으로 미리 본 것은 잡지 못합니다.

- 새 모델의 학습 자료 기준일이 이 저장소에 과제 세트 2가 올라간 날보다 뒤라면, 그 모델의 통과 수는 앞선 모델보다 유리할 수 있다고
  결과 옆에 적습니다. 기준일을 모르면 모른다고 적습니다.
- 이 차이는 숫자로 보정하지 않습니다. 보정할 근거가 없습니다.
- 이 문제를 피하는 길은 저장소 밖에 두는 다음 과제 세트입니다(README의 `--private-tasks`). 그 세트의 결과는 다른 벤치마크 버전이므로
  이 표와 섞이지 않습니다.
