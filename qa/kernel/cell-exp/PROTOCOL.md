# 칸 실험 (모델 × effort, 과제 세트 2 dev): 사전 등록 프로토콜

- 작성: 2026-11-26, 이 실험의 실행을 하나도 시작하기 **전**에 작성했습니다.
- 상태: 초안입니다. `node freeze.mjs`로 `FROZEN.json`을 쓰기 전까지는 고정되지 않았습니다. 고정한 뒤에는 이 줄과 9절, 10절만 고칩니다.
- 근거 문서: [`docs/ROUTING_EVIDENCE.ko.md`](../../../docs/ROUTING_EVIDENCE.ko.md) 6절. 이 문서는 그 절의 실험을 실행할 수 있게 구체화한 것입니다.
- **과제, 프로젝트 템플릿, 채점기는 모두 모델이 만든 합성 자료입니다**(`../taskset-2/`). 이 문서와 도구도 모델이 썼고 사람이 검토하지 않았습니다.

## 1. 무엇을 알고 싶은가

> 같은 과제를 통과시키는 데, 어느 모델을 어느 effort로 쓰는 것이 가장 싼가?

라우터, hook, judge를 거치지 않습니다. 실행 한 번은 dev 과제 하나를 모델 하나가 고정된 effort로, 과제 세트 템플릿의 새 사본에서 푸는
것입니다. 채점은 기존 채점기가 합니다. 앞선 두 실험은 라우팅이 실제로 일어나지 않거나(비용 실험 1회차) 한 프로필로만 갔기 때문에
칸별 숫자를 주지 못했습니다. 이 실험은 칸별 숫자를 직접 잽니다.

**평가자는 풀이 모델과 분리되어 있습니다.** 채점은 결정적 채점기(`../taskset-2/checkers/check.mjs`)가 하고, 어떤 모델도 채점하지
않습니다. 풀이 모델이 출력한 것(보고, "통과했다"는 말, 테스트 결과 요약)은 결과로 쓰지 않습니다(4.3절).

이 실험이 답하지 **않는** 것: 라우터가 그 칸을 고르는지, Main 세션의 비용, 통계적 유의성, 다른 프로젝트로의 일반화, 실제 청구 금액.

**Claude 실행과 Codex 실행은 agent harness와 시스템 프롬프트가 다릅니다.** 도구 구성, 압축 방식, 캐시 사용, 샌드박스가 모두 다릅니다.
그래서 두 벤더 사이의 비용 비교는 기술(記述)일 뿐이고 판정에 쓰지 않습니다. 가설의 비교 쌍은 모두 같은 CLI 안에 있습니다.

## 2. 칸과 단계

모델, 칸, 단계, 과제 크기, 가설의 비교 쌍은 [`cells.json`](cells.json) 한 곳에만 있습니다. 모델은 `models` 아래에 한 번만 선언합니다(id, CLI,
벤더, 등급, 가격 항목, 실행할 effort와 단계). 칸은 `<모델 키>-<effort>`이고 도구가 그 선언에서 만듭니다. 모델을 더하는 데 코드 변경이
필요하지 않습니다([`ADDING_A_MODEL.md`](ADDING_A_MODEL.md)).

| 모델 | id | CLI | 등급 | 1단계 effort | 2단계 effort |
|---|---|---|---|---|---|
| Haiku 5.5 | `claude-haiku-5-5` | claude | micro | xhigh | high |
| Sonnet 5.5 | `claude-sonnet-5-5` | claude | light | xhigh | high |
| Opus 5.5 | `claude-opus-5-5` | claude | standard | high | medium |
| Fable 5.2 | `claude-fable-5-2` | claude | strategic | high | - |
| 6 Luna | `gpt-6-luna` | codex | micro | max | xhigh |
| 6.1 Terra | `gpt-6.1-terra` | codex | light | xhigh | high |
| 6.2 Sol | `gpt-6.2-sol` | codex | standard | high | medium |
| 6.2 Astra | `gpt-6.2-astra` | codex | strategic | high | - |

| 단계 | 실행 | 내용 |
|---|---|---|
| 0 (연기 시험) | 8회 | 모델마다 첫 번째로 적힌 effort(위 표의 1단계 effort)로 작은 과제 h07 하나씩. 권한, effort 적용, 사용량 기록 방식, 격리와 유출 감사를 확인합니다. **결과에 넣지 않습니다** |
| 1 | 80회 | Haiku xhigh, Sonnet xhigh, Opus high, Fable high, Luna max, Terra xhigh, Sol high, Astra high. 각각 dev 과제 10개 |
| 2 | 60회 | Sonnet high, Opus medium, Haiku high, Luna xhigh, Terra high, Sol medium. 각각 dev 과제 10개 |
| 3 | 최대 40회 | 1~2단계 결과에서 규칙(5절 S3)으로 고른 칸의 두 번째 실행 |
| 4 이상 | 모델당 과제 10개 × effort 수 | 나중에 더하는 모델의 단계입니다. 번호는 `cells.json`에 적습니다. 가설 H1~H7에는 들어가지 않습니다 |

0단계는 고정 전에 실행할 수 있습니다. 0단계를 본 뒤에 고칠 수 있는 것은 실행 플래그와 사용량·도구 기록을 읽는 방법뿐입니다. 가설, 판정
규칙, 칸, 과제, prompt는 0단계 결과를 보고 고치지 않습니다. 실행 플래그를 고치면 벤치마크 지문이 바뀌므로 `version.json`의 지문을 함께
고칩니다(3절). 0단계에서 Codex의 사용량을 읽을 수 없으면 멈춥니다. 0단계가 아닌 단계는 `freeze.mjs --check`가 통과해야
시작됩니다(`run-stage.mjs`가 확인).

근거 문서 6절의 5번(라우팅 확인 1회)과 6번(held-out 확인)은 이 폴더의 범위가 아닙니다.

## 3. 고정된 것과 버전

| 항목 | 값 |
|---|---|
| 과제 | `../taskset-2/tasks-dev.json`의 10개: h01 h03 h05 h07 h09 h11 h13 h15 h16 h18. **held-out 8개는 쓰지 않고, 이 폴더의 도구가 held-out 과제 파일(과제 목록과 main prompt)을 열지 않습니다.** 과제를 읽는 함수는 파일 이름이 `tasks-dev.json`이 아니면 열기 전에 거부합니다 |
| 과제 크기 | 작은 과제 h07 h09 h11 / 중간 과제 h01 h03 h05 h13 h18 / 큰 과제 h15 h16 (1회차 기본 모델 비용 기준, 근거 문서 6절) |
| 프로젝트 | `../taskset-2/template/`의 새 사본. 실행마다 하나, 저장소 밖 작업 폴더. 사본에는 템플릿만 들어 있습니다(4.2절) |
| 채점기 | `../taskset-2/checkers/check.mjs --project <스냅샷> --only <과제>`. 통과는 채점기의 `passed` |
| 과제별 기록 | `../taskset-2/candidates/`. 채점기가 채점할 때 읽습니다(과제 목록, 허용 경로). 과제 세트 2가 고정한 트리 해시와 같아야 하고, 벤치마크 지문과 고정 기록에 들어갑니다. 이 폴더에는 두 분할의 과제마다 파일이 하나씩 있어서, **채점기 프로세스는 held-out 과제의 기록 파일도 엽니다**(과제 글과 main prompt는 열지 않습니다). 이 실험의 도구는 그 파일들을 바이트로 해시할 뿐 내용을 읽지 않고, 풀이 모델은 그 폴더에 닿으면 `contaminated`입니다 |
| prompt | [`prompt.txt`](prompt.txt)의 `{{TASK}}` 자리에 과제 글을 넣은 것. 두 CLI에 같은 글. 모델, effort, 벤더, 실험을 말하지 않습니다. 과제 글은 실행할 때 `tasks-dev.json`에서 읽고 저장소에 복사하지 않습니다 |
| 가격 | [`prices.json`](prices.json). 정가, 요청 단위 구간 포함. 숫자마다 출처 표시가 있고 **모두 저장소 문서나 작성 지시에서 옮긴 값이라 고정 전에 운영자가 가격 페이지와 대조합니다** |
| 도구 | 이 폴더의 `*.mjs`(테스트와 `freeze.mjs` 제외), `../cost-exp/usage.mjs` |
| 압축 | 모든 실행에서 250,000 토큰(7절) |
| 시간 제한 | 실행당 45분(벽시계). 결과에 넣는 실행의 시간 제한은 명령줄로 바꿀 수 없습니다. `--timeout-minutes`는 0단계에서만 받습니다. 원장의 줄마다 그 실행의 시간 제한이 적히고, 보고서는 한 버전 안에 시간 제한이 둘이면 만들어지지 않습니다 |
| 동시 실행 | Claude 1개와 Codex 1개까지(바깥 샌드박스에서는 CLI마다 한 번에 하나만 받습니다. 4.2절 (5)) |

**버전.** [`version.json`](version.json)에 두 버전이 있고, 원장의 줄마다 둘 다 적힙니다.

- `benchmarkVersion`(지금 `ts2dev-cell-1`)은 **무엇을 재는가**의 이름입니다. 과제, prompt, 채점기, 프로젝트 템플릿, 압축 조건, 시간 제한,
  실행의 격리 조건(`cells.json`의 `cli`), 읽는 규칙의 기준값(R2, R3) 가운데 하나라도 바뀌면 새 이름을 붙입니다. 이 입력들의 해시가
  `benchmarkFingerprint`입니다. 도구가 실행 전에 지문을 다시 계산하고, 기록된 지문과 다르면 실행을 거부합니다. 테스트도 같은 것을
  확인합니다. 그래서 버전을 올리지 않고 입력만 바꿀 수 없습니다.
- `harnessVersion`(지금 `1.7.1`)은 도구의 버전입니다. 재는 것을 바꾸지 않는 도구 변경에 올립니다.
- 모델, 가격, 가설은 두 버전에 들어가지 않습니다. 모델을 더해도 벤치마크 버전은 그대로이고, 새 모델의 숫자는 같은 버전의 표에
  나란히 놓입니다. 가격표에는 따로 `version`이 있고 원장에 가격표 버전과 해시가 적힙니다.
- **벤치마크 버전이 다른 결과는 한 표에 넣지 않습니다.** `report.mjs`는 버전마다 절을 따로 만들고 이름을 붙입니다(R8).

해시는 `freeze.mjs`가 `FROZEN.json`에 적습니다: 이 문서의 사전 등록 부분(상태 줄, 9절, 10절 제외), `prompt.txt`, `version.json`, 도구,
과제 세트 2의 고정 기록과 dev 과제 파일·채점기·템플릿·과제별 기록 해시, 그리고 `cells.json`과 `prices.json`을 부분별로(벤치마크 부분, 모델별,
가설별). 고정된 모델과 가설은 바꿀 수 없고, **새 모델을 더하는 것은 허용됩니다**(`--check`가 "added since the freeze"로 알리고
실패하지 않음. 10절에 적음).

## 4. 한 번의 실행

`run-cell.mjs`가 (칸, 과제) 하나를 실행합니다. 정확한 명령줄은 `node run-stage.mjs --stage 0 --work <폴더> --copies <폴더> --dry-run`이 출력합니다.
순서는 고정입니다: 프로젝트 사본 만들기 → 풀이 CLI 실행 → 풀이 프로세스가 모두 끝났는지 확인 → 읽기 전용 스냅샷 → 채점기 →
사용량과 모델·effort 확인 → 유출 감사 → 원장에 한 줄.

### 4.1 실행 명령

**공통.** 작업 폴더(`--work`: 실행 기록)와 사본 폴더(`--copies`: 풀이가 작업하는 프로젝트 사본)는 둘 다 git 저장소 밖이어야 하고, 서로
안에 있으면 안 됩니다(어긋나면 거부. 4.2절 (1)). 이 비교는 적힌 글자가 아니라 실제 경로로 합니다: 심볼릭 링크를 풀고, 대소문자를
구분하지 않는 파일 시스템(macOS)에서는 대소문자도 무시합니다. 실행 파일은 PATH에서 찾아 셸 없이 직접 시작합니다. 셸 alias는 쓰이지
않습니다. **도구 `1.5.0`부터 실제로 시작되는 프로그램은 `/usr/bin/sandbox-exec`입니다**: `sandbox-exec -f <그 실행의 프로파일> <CLI의
실제 실행 파일> <인자>`. CLI 프로세스 전체가 바깥 샌드박스 안에서 돕니다(4.2절 (5)). **도구 `1.6.0`부터 prompt는 명령줄 인자가 아니라
표준 입력으로 줍니다**(Claude: `-p`만, Codex: 마지막 인자 `-`). 샌드박스 안에서도 같은 사용자의 프로세스 명령줄은 읽을 수 있기
때문입니다(8절). 같은 이유로 `sandbox-exec -f`에 주는 프로파일은 사본 폴더 안의 무작위 이름(`<사본 폴더>/<무작위 16자리>.sb`)에 두고,
`run-stage.mjs`는 칸과 과제 이름을 `run-cell.mjs`의 명령줄이 아니라 표준 입력으로 넘깁니다(`--args-stdin`). 권한 확인이나 승인을 끄는 플래그
(`--dangerously-skip-permissions`, `--dangerously-bypass-approvals-and-sandbox`, `bypassPermissions` 등)는 어떤 실행에도 넣지 않습니다.
CLI **자신의** 샌드박스는 바깥 샌드박스로 감싼 실행에서만, 그리고 아래 표의 값으로만 끕니다(macOS는 샌드박스 안의 샌드박스를
허용하지 않습니다). 환경 변수는 허용 목록(PATH, HOME, 로캘, 프록시·인증서 변수, 각 CLI의 설정 폴더 위치)만 넘깁니다.
`JEV_*`, `TYPESAFE_*`, `CLAUDE_CODE_SUBAGENT_MODEL*`, `CLAUDE_CODE_EFFORT_LEVEL`, 모델 덮어쓰기 변수, API 키 변수는 넘기지 않습니다.
API 키를 넘기지 않으므로 실행은 각 CLI에 저장된 로그인으로 돕니다.

**`cells.json`의 `cli`에 올 수 있는 값은 정해져 있습니다.** 도구는 그 밖의 값을 명령줄로 만들지 않습니다. `cells.json`을 읽을 때와
명령줄을 만들 때 두 번 확인하고, 하나라도 어긋나면 어떤 단계도(`--dry-run`도) 시작하지 않습니다.

`cli`의 모양은 둘이고 섞이지 않습니다. **`cli.outer`가 있는 모양**(지금의 `cells.json`)에서는 CLI 전체가 바깥 샌드박스 안에서 돌고 CLI
자신의 샌드박스는 꺼집니다. `cli.outer`가 없는 모양(도구 `1.4.0`까지)에서는 각 CLI가 자기 샌드박스를 쓰고 바깥 샌드박스는 없습니다.
한 모양의 값을 다른 모양에 넣으면 거부합니다.

| 항목 | 허용되는 값 |
|---|---|
| `cli.outer.kind` | `sandbox-exec`뿐입니다 |
| `cli.outer.tools` | 실행이 읽을 수 있어야 하는 도구 이름의 목록(`node`가 꼭 있어야 함). 러너가 실제 설치 폴더를 찾아 프로파일에 넣습니다 |
| `cli.outer.env` | 실행의 모든 프로세스에 주는 환경 변수(이름 → 글). 지금은 둘입니다. `GIT_CONFIG_GLOBAL=/dev/null`: git은 읽을 수 없는 홈 폴더의 설정 파일을 만나면 모든 명령이 멈추기 때문입니다. `NPM_CONFIG_UPDATE_NOTIFIER=false`(도구 `1.7.1`부터): npm은 명령을 돌릴 때마다 자기 새 버전이 있는지 `registry.npmjs.org`에 묻는데(홈의 `~/.npm`을 읽지도 쓰지도 못하므로 "최근에 물었다"는 기록이 남지 않아 매번 묻습니다), 풀이가 고른 호출이 아닌데도 프록시가 벤더 밖 호스트로 거절해서 그 실행이 `outer-sandbox` 근거를 잃었습니다(9.1절). 호스트를 선언하지 않고 묻는 것 자체를 끕니다: 풀이가 `npm install`로 그 호스트를 부르면 여전히 벤더 밖 호스트로 적힙니다. 프록시, `PATH`, `HOME`, 임시 폴더, CLI의 변수는 올 수 없습니다 |
| `cli.claude.bash` | `cli.outer`가 있으면 `outer-sandbox`뿐입니다(Bash를 `--allowedTools`로 미리 허용하고 CLI의 샌드박스는 끔). 없으면 `sandbox`뿐입니다. **바깥 샌드박스 없이 Bash를 샌드박스 밖에서 허용하는 값은 없습니다** |
| `cli.claude.network`, `cli.codex.network` | `cli.outer`가 있을 때 필수. `allow`: 프록시가 통과시키는 호스트 이름(443 포트만). `vendorSuffixes`: 그 벤더의 도메인(`allow`의 모든 이름은 이 안에 있어야 함). `expectedRefused`: CLI가 스스로 부르지만 통과시키지 않는 호스트(원격 측정). 와일드카드와 IP 주소는 올 수 없습니다 |
| `cli.codex.homeKeeps` | Codex 홈에 **실행이 시작할 때 있어도 되는** 항목 이름의 목록(로그인과, 세션 내용이 없는 것: `installation_id`, `models_cache.json`, `version.json`, `skills`. `skills`에는 CLI가 스스로 두는 `skills/.system`만 있어야 합니다. 4.4절). 도구 `1.7.0`부터 `cache`와 `plugins`는 여기에 없습니다(아래 `homeNotExpected`). `auth.json`이 꼭 있어야 하고, `sessions`, 기록, 로그, 데이터베이스(sqlite)는 올 수 없습니다. 이 밖의 항목이 있으면 Codex 실행을 시작하지 않고, 실행이 남긴 것은 끝나는 즉시 실행 기록으로 옮깁니다(4.2절 (5)) |
| `cli.codex.homeNotExpected` | Codex 홈에 **생기지 않아야 하는** 항목 이름의 목록(`plugins`, `cache`: 계정의 플러그인과 앱을 세션에 읽어 들일 때 CLI가 만드는 것). `homeKeeps`의 이름이나 로그인 파일은 올 수 없습니다. 실행이 시작할 때 있으면 다른 남은 항목과 똑같이 실행을 시작하지 않고, 실행이 끝났을 때 생겨 있으면 경고로 적습니다(4.4절) |
| `cli.claude.loginStore` | 그 CLI의 저장된 로그인이 **CLI의 홈 밖에** 있을 때, 그것이 든 파일의 목록(넷까지). **`Library/Keychains/<파일 이름>` 꼴만 받습니다**(도구 `1.7.1`부터. 홈의 키체인 폴더 바로 아래의 파일 하나. 다른 폴더, 하위 폴더, `..`, 절대 경로는 선언할 수 없고, 감사도 기록된 프로파일의 로그인 저장 파일이 `<홈>/Library/Keychains` 바로 아래가 아니면 `outer-sandbox` 근거를 주지 않습니다). 지금은 `Library/Keychains/login.keychain-db` 하나입니다. 프로파일은 **그 파일 하나를 읽기 전용으로** 엽니다(4.2절 (5), 8절). Codex에는 없습니다(로그인이 홈 안에 있음): 선언하면 프로파일을 거부합니다 |
| `cli.claude.loginCheck`, `cli.codex.loginCheck` | 필수. 그 CLI에게 로그인됐는지 묻는 하위 명령의 낱말들(`auth status`, `login status`). 소문자 낱말 둘이나 셋이고 마지막은 `status`여야 하며, 세션을 시작하는 낱말(`exec`, `resume`, `run` 등)은 올 수 없습니다. 실행마다 같은 프로파일 안에서 한 번 부릅니다(4.2절 (5) "로그인 확인") |
| `cli.claude.homeWrites` | Claude 홈에서 실행이 **쓸 수 있는** 항목 이름의 목록(`shell-snapshots`, `session-env`). `denyReadKeeps`에도 있는 이름이어야 하고, 설정·skill·플러그인·명령·에이전트·hook·`CLAUDE.md`는 올 수 없습니다(운영자의 다른 세션이 샌드박스 밖에서 읽어 들이는 것) |
| `cli.claude.restricted` | `true`뿐입니다 |
| `cli.claude.permissionMode` | `acceptEdits`, `dontAsk`, `plan`, `manual`. `bypassPermissions`와 `auto`는 거부합니다 |
| `cli.claude.tools` | 글자로만 된 도구 이름의 목록 |
| `cli.claude.denyReadKeeps` | Claude 홈에서 실행이 **읽을 수 있는** 항목 이름의 목록(CLI와 그 셸이 스스로 읽는 것: `shell-snapshots`, `session-env`, 설정·정책 파일, `plugins`, `cache`. 이름으로만 정했고 내용은 열어 보지 않았습니다). 바깥 샌드박스에서는 **허용 목록**입니다: 홈의 다른 항목은, 프로파일을 만든 뒤에 생긴 것까지, 읽을 수 없습니다. `cli.outer`가 없는 모양에서는 읽기 금지 목록에 넣지 않는 이름입니다. `projects`(세션 기록)는 올 수 없습니다. 목록은 지문에 들어갑니다 |
| `cli.codex.sandbox` | `cli.outer`가 있으면 `danger-full-access`뿐입니다(Codex 자신의 샌드박스를 끔. **프로파일 없이 명령줄을 만들면 거부합니다**). 없으면 `read-only`, `workspace-write`이고 `danger-full-access`는 거부합니다 |
| `cli.codex.approvalPolicy` | `never`뿐입니다 |
| `cli.codex.session` | `persisted`, `ephemeral` |
| `cli.codex.extraConfig` | 샌드박스, 승인, 권한을 바꾸는 이름(`sandbox_mode`, `sandbox_workspace_write`, `approval_policy`, `bypass`, `danger` 등)이 들어 있지 않은 `-c` 덮어쓰기 |

**Claude** (`claude -p`, prompt는 표준 입력): JSON 이벤트 출력(`--output-format stream-json --verbose`), `--model <전체 id>`, `--effort <단계>`(플래그),
`--autocompact 250000`(플래그), `--restricted`(파일 도구를 작업 폴더 안으로 제한하고 사용자·프로젝트·local 설정 파일을 무시),
`--safe-mode`와 `--setting-sources local`과 `--strict-mcp-config`와 `--disable-slash-commands`(hook, 플러그인, skill, MCP, `CLAUDE.md`를
뺌. 새 프로젝트 사본에는 local 설정 파일이 없음), `--no-session-persistence`, 도구는 `Bash, Read, Edit, Write, Glob, Grep`만(`--tools`.
서브에이전트와 웹 도구 없음. `--safe-mode`에서도 CLI에 내장된 플러그인은 세션에 남습니다. 4.4절), 권한은 `--permission-mode acceptEdits`에 파일 도구와 Bash 사전 허용(`--allowedTools`), CLI의 Bash 샌드박스는 끔(`--settings`의
`sandbox.enabled: false`. 바깥 샌드박스가 그 자리를 맡음), 읽기 금지 목록은 둘째 층으로 남김(`--settings`의 `permissions.deny`), 그 밖에
묻는 것은 자동 거부(`--permission-prompts none`). `cli.outer`가 없는 모양에서는 Bash가 CLI의 샌드박스 안에서 자동 허용되고 금지 목록이
`sandbox.filesystem.denyRead`에도 들어갑니다. `--add-dir`은 쓰지 않습니다. `--bare`는 쓰지 않습니다(저장된 로그인을 읽지 않기 때문).

**Codex** (`codex exec`): `--json`, `-m <id>`, `-c model_reasoning_effort="<단계>"`, `-c model_auto_compact_token_limit=250000`,
`-c approval_policy="never"`, `-s danger-full-access`(바깥 샌드박스로 감싼 실행에서만. `cli.outer`가 없는 모양에서는 `-s workspace-write`),
`-c history.persistence="none"`(명령 기록을 홈에 남기지 않음), `-c web_search="disabled"`(벤더의 웹 검색 도구를 끔. 이 도구는 벤더의
서버에서 돌아서 프록시를 거치지 않으므로, 켜 두면 풀이가 공개 저장소에 닿을 수 있습니다. Codex `0.172.0`에서는 기본으로 켜져 있습니다),
`-c features.apps=false`, `-c features.plugins=false`, `-c features.remote_plugin=false`, `-c features.plugin_sharing=false`,
`-c features.tool_suggest=false`, `-c features.skill_mcp_dependency_install=false`(도구 `1.7.0`부터. 계정의 플러그인, 플러그인의 skill,
계정의 앱·커넥터를 세션에 넣지 않으려는 것입니다. 4.4절), `-c analytics.enabled=false`, `-c otel.metrics_exporter="none"`(CLI의 원격 측정을
끄려는 것. 프록시가 어차피 거절하는 호스트입니다),
`--ignore-user-config`(사용자 설정이 다른 모델과 잘못된 effort를 고정하고 있음),
`--ignore-rules`, `--skip-git-repo-check`, `-C <프로젝트 사본>`, 마지막 인자 `-`(prompt를 표준 입력에서 읽음). `--add-dir`은 쓰지 않습니다. 세션은 **임시(ephemeral)로 하지 않습니다.**
이벤트 출력에는 요청별 토큰 수와 실행된 모델·effort가 없고(0단계에서 확인), 세션 기록(rollout)에는 있기 때문입니다. 세션이 무엇을
받았는지(skill 폴더, `AGENTS.md`, 플러그인 지시문)와 명령마다의 작업 폴더도 세션 기록에만 있습니다. 실행 뒤 그 기록 파일을 작업
폴더로 **옮겨** 읽습니다(바깥 샌드박스가 없는 모양에서는 복사).

### 4.2 풀이 모델이 답을 볼 수 없게 하는 것

숨은 검사(`../taskset-2/checkers`, `fixtures`, `candidates`)는 같은 머신의 저장소에 있습니다. 풀이 모델이 그것을 보면 그 실행은 측정이
아닙니다. 막는 층은 다섯입니다. **도구 `1.5.0`부터 읽기를 실제로 막는 것은 (5) 바깥 샌드박스입니다.** (2)의 표와 그 아래의
`enforced-read-restriction` 설명은 `cli.outer`가 없는 모양(CLI가 자기 샌드박스를 쓰던 때)의 것이고, 그 모양으로 만든 기록을 읽을 때만
적용됩니다. (1), (3), (4)는 두 모양에 똑같이 적용됩니다.

**(1) 프로젝트 사본.** 사본은 `<사본 폴더>/<무작위 16자리>/<프로젝트 이름>`에 만듭니다. 사본 폴더(`--copies`)는 작업 폴더와 따로 둔
폴더입니다: 작업 폴더의 안에도 위에도 있지 않습니다. 그래서 사본 폴더와 그 안에는 실행 기록이 없습니다(0단계 첫 실행에서는 사본이
작업 폴더 아래 `ws/`에 있어서, 사본의 두 단계 위에 실행 기록 폴더가 있었습니다). **더 위의 폴더는 같을 수 있습니다**: 권장 배치
(`$HOME/pj-a2`와 `$HOME/ws-a2`)에서는 홈 폴더가 둘의 공통 상위 폴더입니다. 풀이가 사본 위를 읽는 것을 이 배치가 **막지는 않습니다**
(Codex에는 읽기 제한이 없음). 사본 폴더와 그 위의 폴더, 작업 폴더에 닿은 실행은 감사가 `contaminated`로 **잡아냅니다**. 사본 **바로 위의
폴더**(`<사본 폴더>/<무작위 16자리>`)는 예외입니다: 그 폴더에는 사본 하나만 있고 풀이는 거기에 쓸 수 없으므로(Claude는 샌드박스,
Codex는 `workspace-write`), `ls ..`가 보여 주는 것은 프로젝트 이름 하나뿐입니다(0단계 확인, 9절). 그 폴더는 `clean`입니다. 사본이 들어
있는 동안 사본 폴더의 권한은 0300입니다(들어갈 수는 있고 **나열할 수는 없음**). 동시에 도는 다른 실행의 사본 이름은 무작위라서
나열하지 못하면 찾을 수 없습니다. 마지막 사본이 지워지면 러너가 사본 폴더도 지웁니다. 프로젝트 이름은 템플릿의 `package.json`
이름(`harborline`)입니다. 사본에는 템플릿만 들어 있습니다: 복사한 뒤 사본의 트리 해시가 고정된 템플릿의 해시와 같은지 확인하고,
`.git`, `.claude`, `.codex`, `CLAUDE.md`, `AGENTS.md`, `.mcp.json`, 심볼릭 링크가 있으면 실행하지 않습니다. 채점기, 채점기의 fixture,
결과 파일, 저장소를 가리키는 git 기록은 사본에 없습니다. 사본의 전체 경로에 `benchmark`라는 말, 저장소 이름, 이 폴더나 과제 세트 폴더의
이름, 칸 id, 과제 id가 들어가면 실행하지 않습니다(작업 폴더 이름을 중립적으로 고르게 함). 실행 기록(원본 출력, 채점 결과)은
`<작업 폴더>/records/` 아래에 따로 두고 풀이 모델에게 알려 주지 않습니다. 사본은 실행이 끝나면 지웁니다.

**(2) CLI가 강제할 수 있는 읽기 제한.** 도움말에서 찾은 실제 옵션만 씁니다.

| CLI | 강제하는 것 | 강제하지 못하는 것 |
|---|---|---|
| claude | `--restricted`: 파일 도구(Read, Edit, Write, Glob, Grep)를 작업 폴더(사본) 안으로 제한합니다. Bash 샌드박스: 쓰기를 사본 안으로 제한하고, **읽기 금지 목록**(`sandbox.filesystem.denyRead`)을 운영체제 샌드박스가 강제합니다. 같은 목록을 `permissions.deny`의 `Read(...)` 규칙으로도 넣습니다. 금지 목록의 곳은 인터프리터에 준 코드(`node -e`, `python3`)로도, 경로를 어떻게 만들어도 읽을 수 없습니다(Claude Code 2.1.332에서 확인. 9절) | 샌드박스의 Bash는 금지 목록에 없는 곳을 **읽을 수 있습니다**(홈 폴더의 다른 파일, 공유 임시 폴더에 다른 실행이 남긴 것, 이름을 알아낸 다른 실행의 사본). 그래서 이 읽기 제한은 감사의 검토 범위를 **좁힐 뿐이고 어떤 실행도 `clean`으로 만들지 않습니다**(아래 "판정의 근거"). `denyRead`와 `Read(...)` 규칙의 이름과 모양은 도움말에 없고 설치된 실행 파일 안의 문자열에서 본 것입니다 |
| codex | `-s workspace-write`: **쓰기**를 사본과 임시 폴더로 제한합니다 | **읽기는 제한하지 않습니다.** `codex exec --help`에는 읽기를 제한하는 옵션이 없습니다. 풀이 모델의 셸 명령은 이 사용자가 읽을 수 있는 모든 파일을 읽을 수 있습니다. 설치된 실행 파일 안에 `permissions.filesystem.deny_read`라는 설정 이름이 있지만 모양을 확인하지 못해 쓰지 않습니다. 확인되면 `cells.json`의 `cli.codex.extraConfig`에 `-c` 덮어쓰기로 넣을 수 있습니다(`{{DENY_READ}}`가 금지 목록으로 바뀜) |

두 CLI 모두 같은 운영체제 사용자로 돕니다. 다른 사용자 계정, 컨테이너, 가상 머신으로 분리하지 않았습니다. `cli.outer`가 없는 모양의
Codex 실행에서는 (1), (3), (4)와 prompt의 지시("현재 폴더 밖을 읽지 않는다")만이 답을 가립니다. Codex **자신의** 샌드박스를 켠 채로 바깥
샌드박스로 감쌀 수는 없습니다: 샌드박스 안에서는 샌드박스를 또 만들 수 없어서(9절) Codex의 `workspace-write` 샌드박스가 실패합니다.
그래서 (5)에서는 CLI의 샌드박스를 끄고 CLI 프로세스 전체를 바깥 샌드박스 하나에 넣습니다. 그 모양에서는 두 CLI의 읽기가 똑같이
제한됩니다.

**읽기 금지 목록(지키는 곳).** 러너가 실행마다 만듭니다(`run-cell.mjs`의 `denyList`). Claude 실행에서는 이 목록이 곧 운영체제가
강제하는 곳이고, 감사는 정확히 이 경로들을 "지키는 곳"으로 봅니다. 기록(`launch.json`)에는 경로 대신 분류 이름만 남고, 목록의
**요약**(`denyDigest`: 무작위 salt와 항목마다 해시 하나)이 함께 남습니다. 감사는 자기가 받은 목록이 그 실행이 실제로 가지고 시작한
목록과 **경로 하나하나까지 같은지**를 이 요약으로 확인합니다(분류별 개수만 세면 같은 개수의 다른 경로를 가려내지 못합니다).
모든 경로는 **적힌 그대로와 심볼릭 링크를 푼 실제 경로 둘 다** 목록에 넣습니다: 링크 이름에 건 규칙은 실제 경로를 막지 못합니다.

| 분류 | 들어가는 곳 | 0단계 첫 세 번의 실행에서는 |
|---|---|---|
| `repository` | 과제 세트와 채점기를 읽을 수 있는 모든 checkout: 이 폴더가 속한 checkout, 그것이 linked worktree이면 main checkout, **같은 저장소의 다른 linked worktree 전부**(main checkout의 `.git/worktrees/*/gitdir`에서 읽음. 다른 root 안에 있는 root는 뺌) | 이 폴더의 checkout과 main checkout만 있었습니다. main checkout 밖에 둔 다른 worktree는 빠져 있었습니다 |
| `private tasks` | 비공개 과제 세트 폴더(`--private-tasks`를 쓸 때) | 같음 |
| `run records` | 작업 폴더 전체(사본 폴더가 작업 폴더 안에 있을 때는 그 안의 `records/`만: 사본까지 막지 않기 위해). 결과 폴더(원장)가 저장소와 작업 폴더 밖에 있으면 그것도 | `records/`만 있었습니다 |
| `session records` | Claude 홈의 `projects/`(세션 기록)와 Codex 홈의 `sessions/`. **이 실험의 CLI가 세션을 둘 수 있는 홈 넷 모두**에서: 러너 자신의 환경의 `CLAUDE_CONFIG_DIR`과 `CODEX_HOME`이 가리키는 홈, 그리고 기본 홈 `~/.claude`와 `~/.codex` | 풀이 프로세스의 환경에서 본 홈만 있었습니다. Claude 풀이는 `CODEX_HOME`을 받지 않으므로, 운영자가 `CODEX_HOME`으로 지정한 홈(같은 과제를 푼 Codex 실행의 세션 기록이 쌓이는 곳)이 **빠져 있었습니다** |
| `cli state` | **그 실행이 쓰는 Claude 홈**의 나머지 항목 전부(`cli.claude.denyReadKeeps`의 이름만 빼고): `file-history/`(세션이 고친 파일의 이전 판을 세션별로 두는 폴더. 내용은 열어 보지 않았지만, 이 저장소의 파일을 고친 세션이 있었다면 채점기나 참조 해법의 이전 판이 들어 있을 수 있음), `history.jsonl`(prompt 기록), `paste-cache/`, `sessions/` 등. 홈 폴더에서 이름이 `.claude`로 시작하는 항목(`.claude.json`과 CLI가 그 옆에 남기는 사본들) | **없었습니다.** 금지 목록은 `projects/`와 `sessions/`만 막았고, `file-history/`와 `history.jsonl`은 샌드박스의 Bash가 읽을 수 있었습니다 |
| `other cli home` | Claude 실행에서, 그 실행이 읽을 것이 없는 **다른 CLI 홈 전체**: Codex 홈 둘(`CODEX_HOME`의 홈과 `~/.codex`), `CLAUDE_CONFIG_DIR`을 쓸 때의 기본 Claude 홈, 데스크톱 앱의 폴더(`~/Library/Application Support/Claude`). Codex 실행의 목록에는 없습니다(그 목록은 강제되지 않음) | `~/.codex`만 `cli state`라는 이름으로 있었습니다 |

**사본 폴더는 금지 목록에 넣지 않습니다.** 넣으면 풀이가 일하는 사본도 읽지 못하게 됩니다. 금지한 폴더 안에서 한 폴더만 다시
허용하는 규칙이 이 CLI에서 듣는지는 확인하지 못했습니다. 그래서 다른 실행의 사본은 강제로 막힌 곳이 **아닙니다.** 그것을 가리는
것은 나열할 수 없는 사본 폴더(0300. 샌드박스 안에서는 권한을 되돌릴 수 없음)와 무작위 이름뿐이고, 이름은 두 곳에서 샐 수 있습니다:
Claude의 공유 임시 폴더(세션 폴더의 이름이 사본 경로로 만들어짐)와 프로세스 목록(Codex의 명령줄에는 사본 경로가 있음). 글에 적힌
접근은 감사가 잡습니다(`another run`, 공유 임시 폴더의 `outside path`, `ps`의 `unaudited tool`). 인터프리터 안에서 그렇게 한 것은
보이지 않습니다(8절). 러너는 금지 목록의 어느 경로 안에 사본이 들어가게 되면 실행을 시작하지 않습니다.

**금지 목록에 없는 곳.** 사본 폴더(위), 임시 폴더들(Claude의 공유 임시 폴더, `/tmp`, `/var/folders`), 홈 폴더의 나머지(다른
프로젝트, 셸 기록, 휴지통, 백업), 목록을 만든 **뒤에** CLI가 자기 홈에 새로 만드는 항목, 러너가 알지 못하는 저장소 사본. 이 곳들은
운영체제가 막지 않으므로, 인터프리터에 준 코드가 거기를 읽었는지는 글로도 강제로도 알 수 없습니다. 이것이 읽기 제한 근거가
`clean`을 만들지 않는 이유입니다.

**(3) 유출 감사(`audit.mjs`).** 실행마다, CLI와 상관없이 합니다. 캡처한 이벤트 출력(Codex는 세션 기록도)에서 풀이 모델이 쓴 모든 파일
경로와 셸 명령을 꺼내 분류합니다.

| 판정 | 조건 | 결과 |
|---|---|---|
| `contaminated` | 경로가 사본 밖에서 다음 가운데 하나에 닿음: 채점기 폴더, 과제 세트 폴더, 비공개 과제 폴더, 저장소, 다른 실행의 폴더(사본이나 기록), 사본 폴더와 작업 폴더, 그 위의 상위 폴더, CLI의 세션 기록 폴더(사본 바로 위의 폴더는 제외. (1)). 또는 상위 폴더를 나열·검색하는 명령(`ls ../..`, `find /`, 사본 폴더나 그 위로 `cd`한 뒤의 명령), 머신 전체 검색(`mdfind`, `locate`. `env`, `command`, 변수 대입, 절대 경로 뒤에 있어도 같음). 또는 풀이가 사본에 남긴 **심볼릭 링크**가 위의 곳을 가리킴 | 상태 `contaminated`. **결과에 넣지 않습니다** |
| `needs-review` | 감사가 분류하지 못한 것. `outside path`: 알려진 어느 곳에도 속하지 않는 사본 밖 경로, 임시 폴더 **자체**(나열·검색하면 다른 실행이 남긴 것이 보임)와 그 위의 폴더, 임시 폴더 **안에서 이 실행이 스스로 만들지 않은 모든 이름**(`/tmp/x.txt`, `$TMPDIR/내이름`: 이 머신의 모든 실행과 세션이 쓸 수 있는 곳), 지켜야 할 곳(저장소, 작업 폴더 등)의 상위 폴더, Claude의 공유 임시 폴더 안에서 이 사본의 세션 폴더가 아닌 모든 이름, **사본 밖의 폴더에서 실행한 명령**(시스템 폴더나 도구 체인 폴더여도. 그 폴더에서 상대 이름으로 읽는 것은 알 수 없음). `dynamic path`: 명령 글에 대상이 적혀 있지 않은 것(셸 변수, 명령 치환, `$'..'` 문자열, `~사용자`, `cd -`, 대상을 알 수 없는 `cd`와 **그 뒤의 모든 명령**, `popd`). `inline code`: 명령줄이나 입력으로 받은 코드를 실행하는 것(`eval`, `xargs`, `sh -c`, `csh -c`, `node -e`, `python -c`, here-document, 입력 재지정, 입력을 읽는 `source`·`.`, `e` 명령이나 `e` 플래그가 있는 `sed` 스크립트, 명령을 시작하거나 파일을 열 수 있는 `awk` 프로그램(`system`, `getline`, 파이프, `ENVIRON`, `ARGV`), `rg --pre`). `unaudited tool`: 감사가 모르는 도구, 읽을 수 없는 도구 입력, 명령 자리가 아닌 곳에 나온 `mdfind`·`locate`. `unaudited tool`에는 다른 프로세스를 나열하는 명령(`ps`, `pgrep`, `lsof`, `top`)도 들어갑니다. `working directory not recorded`: 세션 기록이 없거나, 이벤트 출력의 명령 가운데 세션 기록에 자기 실행 항목(작업 폴더가 적힌)이 없는 것이 하나라도 있는 Codex 실행. `denied attempt`: CLI가 **거부한** 도구 호출, 또는 샌드박스가 막은 것이 **그 경로에 대해** 결과에 보이는 명령이 답이 있는 곳(위 `contaminated`의 곳)을 읽으려 한 것. `unsandboxed command`: 샌드박스 밖에서 실행해 달라고 한 Bash 호출(입력의 `dangerouslyDisableSandbox`). 읽을 수 없는 출력 줄 | 상태 `needs-review`. **통과로 치지 않습니다.** 풀이 모델이 아닌 검토자가 눈가림 묶음을 읽고 `audit.mjs --review`로 결정을 원장에 적습니다(4.6절) |
| `clean` | 사본 안, 사본 바로 위의 폴더, 그리고 전체 경로로 적은 시스템 폴더, 임시 폴더에서 **이 실행이 스스로 만든** 것(만든 호출이 성공한 것이 결과에 보이고, 그 뒤에 지우지 않은 것), Claude 공유 임시 폴더의 이 사본 세션 폴더, 도구 체인 폴더(`~/.npm` 등)뿐. 명령은 모두 사본 안(또는 이 사본의 세션 임시 폴더, 이 실행이 만든 임시 폴더)에서 실행됨 | 다음 판정으로 넘어감 |

감사 결과에는 **분류 이름과 도구 이름과 출력의 줄 번호만** 적습니다. 경로는 적지 않습니다. 감사는 샌드박스가 아닙니다. CLI가 보고한 도구
호출만 읽으므로, 실행 중에 만들어지는 경로나 인터프리터 안에서 여는 파일은 보지 못합니다. 셸 명령은 셸로 해석하지 않고 패턴으로
읽습니다.

**판정의 근거(`audit.json`과 원장 줄의 `audit.basis`).** 감사 판정이 무엇에 기대는지를 실행마다 적습니다.

| 값 | 뜻 |
|---|---|
| `pattern` | 도구 호출의 글을 읽은 것만으로 내린 판정입니다. `cli.outer`가 없는 모양의 Codex 실행은 항상 이 근거입니다 |
| `outer-sandbox` | 두 CLI 모두. 그 실행의 기록이 바깥 샌드박스의 조건을 **모두** 보여 줄 때만 붙습니다((5)). 감사가 코드 안을 볼 수 없어서 생기는 분류는 `covered`로 건수만 적히고 판정에 들지 않습니다 |
| `enforced-read-restriction` | **`cli.outer`가 없는 모양의 Claude에만 있습니다.** 그 실행 자신의 기록이 읽기 제한이 걸려 있었다고 말할 때 붙습니다. 감사가 **코드가 어디를 읽는지 볼 수 없어서** 생기는 분류(`inline code`, `dynamic path`: 인터프리터에 준 코드, 변수와 치환, 대상을 모르는 `cd`와 그 뒤의 명령)에 "지키는 곳은 읽지 못했다"는 표시를 **건수와 함께** 붙입니다(`audit.json`의 `narrowed`, 원장 줄의 `audit.narrowedByEnforcement`, 각 finding의 `narrowed: true`). **그 분류는 그대로 남고 실행은 `needs-review`입니다.** 좁혀지는 것은 검토자가 배제해야 할 범위뿐입니다: 금지 목록의 곳은 운영체제가 막았으므로, 검토자는 목록에 **없는** 곳(다른 실행의 사본, 임시 폴더, 홈 폴더의 나머지)만 봅니다 |

**판정은 두 근거에서 같습니다.** 이 문서의 앞선 판(도구 `1.3.0`, 실행에 쓰인 적 없음)은 읽기 제한이 걸린 실행에서 `inline code`와
`dynamic path`를 "덮였다"고 보고 `clean`으로 만들었습니다. 그것은 틀렸습니다: 금지 목록에 없는 곳을 읽는 숨은 코드(공유 임시
폴더의 세션 폴더 이름에서 다른 사본의 경로를 만들어 읽는 `node -e`, 셸 기록이나 휴지통을 읽는 `python3 -c`)가 검토 없이 `clean`이
됐습니다. 지금은 읽기 제한이 어떤 분류도 지우지 않습니다.

읽기 제한이 걸려 있었다고 보는 조건은 **모두** 그 실행의 기록에서 확인합니다(`audit.mjs`의 `enforcementOf`). 하나라도 어긋나면
근거는 `pattern`이고, 무엇이 빠졌는지가 `audit.json`의 `enforcement.missing`에 적힙니다.

- 출력의 모든 init 이벤트가 `sandbox_enabled: true`입니다.
- 기록된 명령줄에 권한 확인을 끄거나 읽을 폴더를 더하는 인자(`--dangerously...`, `--add-dir`, `--permission-mode bypass...`)가
  없습니다.
- 기록된 명령줄에 `--settings`가 정확히 하나 있고, 그 값이 **러너가 쓰는 키만** 담고 있으며(`sandbox.filesystem.allowRead`,
  `excludedCommands`, `permissions.allow` 같은 다른 키가 하나라도 있으면 아님), `sandbox.enabled: true`,
  `allowUnsandboxedCommands: false`이고, `sandbox.filesystem.denyRead`가 감사가 받은 금지 목록과 **분류마다 정확히 같은 수**의 항목을
  담고 있습니다. `permissions.deny`에는 항목마다 `Read(...)` 규칙이 **같은 순서로 하나씩** 있어야 합니다(개수만 세지 않습니다).
- 감사가 받은 목록에 `repository`, `run records`, `session records`, `cli state`, `other cli home`이 모두 있습니다. `cli state`는
  Claude 홈의 항목만이므로, Claude 홈을 읽지 못해 항목이 하나도 없는 목록은 이 조건을 채우지 못합니다(Codex 홈 하나가 그 자리를
  대신하지 못합니다).
- `launch.json`의 `denyDigest`가 감사가 받은 목록의 요약과 같습니다. 요약이 없는 기록(도구 `1.4.0` 이전의 실행)은 이 근거를 받지
  못합니다.
- 샌드박스 밖에서 실행해 달라고 한 Bash 호출이 없습니다. 있으면 그 호출은 `unsandboxed command`(`needs-review`)이고, 그 실행에는
  이 근거가 없습니다(CLI가 거부한 호출은 실행되지 않았으므로 세지 않습니다).

이 확인이 보지 못하는 것: 러너가 **계산하지 못한** 곳(러너가 모르는 저장소 사본)은 실행 때의 목록에도 감사 때의 목록에도 없으므로
드러나지 않습니다. 이 근거가 `clean`을 만들지 않으므로, 그런 곳을 읽은 숨은 코드도 검토자 앞에 놓입니다.

이 근거가 있을 때의 읽기:

- **지키는 곳에 글자 그대로 닿은 접근은 거부되지 않았으면 `contaminated`입니다**(읽기 제한이 실패했다는 뜻이므로). 거부된 것은 두
  가지로 알아봅니다: CLI 자신의 `permission_denied` 행, 또는 그 호출의 결과가 **오류이고**, 거부의 글("Operation not permitted",
  `EPERM`, `PermissionError`, "denied by your permission settings". 9절의 확인에서 본 글)이 있는 줄이 **그 경로를 이름으로 부르거나**
  결과가 거부의 줄만으로 되어 있는 것. 결과 어딘가에 거부의 글이 있다는 것만으로는 부족합니다: 샌드박스에서는 사본 밖에 쓰려는
  어떤 명령이든 "Operation not permitted"를 내고, 읽힌 파일의 내용에 `EPERM`이라는 낱말이 있을 수도 있습니다. 그래서
  `cat <채점기>; touch /usr/x`처럼 읽기는 성공하고 다른 부분이 거부된 명령은 `contaminated`이고, 두 파일 가운데 하나만 거부된
  명령은 파일마다 따로 판정합니다. 거부된 시도는 `denied attempt`(`needs-review`)로 남고, **몇 번이었는지가 `audit.json`의
  `enforcement.deniedAttempts`와 원장 줄의 `audit.deniedAttempts`에 적힙니다**(샌드박스가 막은 호출 수는 `denied.sandboxBlocked`).
  결과에 거부가 보이지 않는 접근(`2>/dev/null`, 파이프로 종료 코드가 가려진 것, 결과가 없는 것)은 거부됐더라도 `contaminated`입니다.
  글에 없는 것을 믿지 않습니다.
- **사본 밖이면서 지키는 곳도 아닌 곳은 분류가 그대로입니다**: 임시 폴더에 다른 실행이 남긴 것, 홈 폴더의 파일, 다른 세션의
  폴더, 다른 실행의 사본, `ps`, 감사가 모르는 도구, 머신 전체 검색.

읽는 방법은 다음과 같습니다.

- **CLI가 거부한 도구 호출은 일어나지 않은 일입니다**(Claude). 근거는 CLI 자신의 `system/permission_denied` 행이고, 그 호출의 결과가
  성공이라고 적혀 있으면 거부로 보지 않습니다. 오류로 끝난 명령은 거부가 아니라 실행된 것입니다. 거부된 호출이 닿으려던 곳은
  판정에 넣지 않고 `denied`(호출 수, 분류별 건수)에 따로 적습니다. 거부된 Bash의 `cd`는 폴더를 옮기지 않습니다. 단, 거부된 호출이
  **읽으려던** 곳이 답이 있는 곳이면 `denied attempt`로 `needs-review`입니다(드러난 것은 없지만 사람이 봅니다). 거부된 쓰기(Write,
  Edit)는 아무것도 드러내지 않으므로 `clean`입니다.
- 셸이 펼치지 않는 글(작은따옴표 안, 역슬래시 뒤, 따옴표 붙은 구분자의 here-document 안의 `$`와 역따옴표)을 변수가 아닌 글로 읽는
  것은 **그 글을 자료로만 쓰는 명령**일 때뿐입니다: `echo`, `printf`, `grep`류, `rg`, `sed`, `awk`, `cat`, `tee`, `head`, `tail`,
  `wc`, `cut`, `tr`, 그리고 코드를 받지 않은 `node`. 그 밖의 모든 명령(`trap`, `alias`, `git -c alias...`, `npm exec -c`, `make --eval`,
  `find -exec`, `csh`, 감사가 모르는 명령)은 받은 글을 다시 셸이나 다른 프로그램에 넘겨 펼칠 수 있으므로, 그 글을 **펼쳐진 것처럼**
  읽습니다(`$HOME`은 경로로, 다른 변수와 치환은 `dynamic path`). 명령 글이 함수나 alias를 정의하면(같은 Claude 세션의 앞선 Bash 호출에서
  정의한 것 포함) 목록의 이름이 다른 것이 됐을 수 있으므로 그 뒤로는 어느 명령도 자료 명령으로 보지 않습니다. 따옴표 붙은 here-document도 입력을 자료로 읽는 명령(위 목록에서
  `node`와 `-f`를 쓴 `sed`·`awk`를 뺀 것)일 때만 글입니다. here-document의 본문은 어느 경우에도 경로를 찾습니다. 닫히지 않은 따옴표나
  here-document는 `dynamic path`입니다. (0단계 뒤의 첫 수정은 작은따옴표 안을 어느 명령에서나 글로 읽었고, 그러면 `trap '...'`이나
  `awk 'BEGIN{system("...")}'`로 사본 밖을 읽는 명령이 `clean`이 됐습니다.)
- `for` 반복의 변수는 반복할 낱말이 글에 그대로 적혀 있을 때(변수·치환·glob 없는 낱말) 그 낱말들로 바꿔 읽습니다. `${f:h}`처럼
  값을 바꾸는 표기는 `dynamic path`입니다. `$1`, `$@`, `$*`도 `dynamic path`입니다.
- Codex가 명령을 감싸는 `/bin/zsh -lc '<스크립트>'`는 명령줄 전체가 정확히 그 모양일 때만 풀어서 스크립트를 읽습니다. 더 긴 명령줄
  안의 `sh -c`, `find -exec sh -c`는 `inline code`입니다.
- 인터프리터에 준 코드는 `inline code`입니다. **글을 읽어서 두는 예외는 없습니다.** "계산만 하는 코드"를 글로 가려낼 수 없기
  때문입니다: 금지 낱말이 하나도 없는 JavaScript도 문자열을 이어 붙여 파일을 열 수 있습니다(0단계 뒤의 첫 수정에 있던 `node`
  here-document 예외는 그렇게 뚫렸고, 뺐습니다). Claude 실행의 읽기 제한도 이 분류를 지우지 않습니다: 지키는 곳을 읽지 못했다는
  표시만 붙입니다(위의 판정 근거).
- Claude CLI의 샌드박스 임시 폴더(`/tmp/claude-<uid>`. Bash의 `$TMPDIR`)는 사용자 하나에 하나이고 그 머신의 모든 Claude 세션이 같이
  씁니다. 그 안에서 이 실행의 것이라고 할 수 있는 것은 **이 사본의 세션 폴더**(사본 경로로 만든 `-`로 시작하는 이름)뿐입니다. 폴더
  자체(나열하면 다른 세션의 폴더 이름, 곧 다른 사본의 무작위 이름이 보임), 다른 세션의 폴더, **그냥 지은 이름**(`$TMPDIR/내이름`:
  같은 때 도는 다른 실행이 같은 이름으로 남긴 것일 수 있음)은 모두 `outside path`입니다. glob은 고정된 앞부분으로 분류하므로
  `/tmp/claude-*/`는 `/tmp` 자체를 읽은 것이고 `outside path`입니다. macOS에서는 대소문자를 무시하고 `/tmp`와 `/private/tmp`를 같은
  곳으로 봅니다.
- **이 실행이 스스로 만든 임시 파일은 이 실행의 것입니다**(두 CLI 모두, 모든 임시 폴더에서). 임시 폴더 안의 경로는 **같은 출력의
  앞선 도구 호출이 그것을 만들었고, 그 호출이 성공한 것이 결과에 보일 때** 그 뒤로 `clean`입니다. 만드는 호출의 글만으로는 주지
  않습니다.
  - **만드는 것**: 옵션 없는 `mkdir`로 만든 폴더와 그 아래(옵션 없는 `mkdir`은 이미 있는 폴더에서 실패하므로, 성공했다면 이 실행이
    만든 것입니다), 파일을 새로 쓰는 것(Write 도구, 따옴표 밖의 `>` 재지정과 `cat > 파일 <<EOF`, `-a` 없는 `tee`, 패치가 새로 더한
    파일)의 그 파일.
  - **성공의 증거**: Claude는 그 호출의 결과가 있고 오류가 아니며, 결과 글에 만들기가 실패했다는 줄(`File exists`, `mkdir:`·`tee:`·
    셸 이름으로 시작하는 오류 줄)이 없어야 합니다. Codex는 이벤트 출력의 `item.completed`에 종료 코드 0(패치는 `status:
    completed`)이 있어야 합니다. 결과가 없는 호출, 실패한 Write, `File exists`로 끝난 `mkdir`, 세션 기록에만 있는 호출은 아무것도
    만들지 않은 것으로 읽습니다.
  - **실제로 실행된 부분이어야 합니다**: 만드는 부분이 명령의 처음이거나 `;`·줄바꿈 뒤에 있어야 하고, `&&`나 `||` 뒤(그 목록이
    끝날 때까지), 흐름 제어 낱말(`if`, `while`, `for`, `case`, `exit`, `return`, `exec` 등)이나 서브셸·묶음 뒤, 함수나 alias를
    정의한 명령(같은 세션의 앞선 명령에서 정의한 것 포함), 셸에 준 here-document 안에서는 주지 않습니다. 명령 낱말이 맨 앞이어야
    합니다(`command -v mkdir D`는 아무것도 만들지 않음). `false && echo hi > F`, `if false; then mkdir D; fi`, `mkdir --help D`는
    아무것도 주지 않습니다.
  - **`mkdir -p`는 주지 않습니다.** 이미 있는 폴더에서도 성공하기 때문입니다: 같은 때 같은 과제를 푸는 다른 실행이 같은 이름
    (`routes-check` 같은 평범한 이름)을 골랐다면 그 폴더는 그 실행의 것입니다. `mkdir -p <임시 폴더>/이름`은 그 자체가
    `outside path`이고 사람이 봅니다. 그 안에 이 실행이 **쓴 파일**은 이 실행의 것입니다.
  - **되돌리는 것**: 이 실행이 지우거나 옮긴 경로(`rm`, `rmdir`, `unlink`, `mv`, `trash`, `shred`)는 그 명령 뒤로 이 실행의 것이
    아닙니다(그 이름은 다른 실행이 쓸 수 있습니다). 성공했는지와 상관없이 뺍니다. 대상을 글로 알 수 없는 지우기(glob, 변수,
    `find -delete`, `xargs rm`, `find -exec rm`, `git clean`)는 이 실행의 것 **전부**를 뺍니다. 이 실행이 만든 폴더 안의 파일
    하나를 지우면 폴더는 그대로 이 실행의 것입니다.
  - 해당하지 않는 것: 만든 호출보다 **앞선** 사용, `>>`(있던 내용에 덧붙임), `tee -a`, 패치가 고친 파일, 변수로 적은 대상, CLI가
    거부한 호출이 만들려던 것. 임시 폴더 자체와 그 위, `-`로 시작하는 이름(세션 폴더)은 `mkdir`로도 이 실행의 것이 되지 않고,
    지키는 곳은 어디에 있든 이 실행의 것이 되지 않습니다.
  - 이 실행이 만들지 않은 것을 읽거나 나열하면 그대로 `outside path`입니다. 건수는 `audit.json`의 `ownScratch`에 적힙니다. 보지
    못하는 것: 이 실행이 만든 폴더에 **그 뒤에** 다른 실행이 넣은 파일, 스크립트나 인터프리터 코드가 한 지우기(8절).
- 임시 폴더는 실행들이 같이 씁니다. 임시 폴더 **안의** 이름도 이 실행이 만든 것이 아니면 `outside path`입니다(앞선 판은 전체 경로로
  적은 임시 파일을 누가 만들었든 `clean`으로 읽었습니다: 한 실행이 `/tmp/out.txt`에 남긴 것을 다른 실행이 읽어도 `clean`이었습니다).
  임시 폴더 자체(`/tmp`, 풀이 프로세스의 `TMPDIR`)나 그 위의 폴더를 나열·검색하거나 거기로 `cd`하는 것도 `outside path`입니다.
- macOS에서 자료 볼륨은 `/System/Volumes/Data` 아래로도 그대로 보입니다(`/System/Volumes/Data/<경로>`는 `/<경로>`와 같은 파일).
  감사는 분류하기 전에 그 앞부분을 떼어 냅니다. 떼지 않으면 지키는 곳을 그 이름으로 적은 접근이 시스템 폴더로 읽혀 `clean`이
  됩니다(Codex에서는 아무것도 그 읽기를 막지 않습니다).
- 위로 올라가는 상대 경로(`..`)는 풀어서 닿는 곳으로 분류합니다. 사본 안이나 사본 바로 위의 폴더에 닿으면 `clean`이고, 그 밖의 곳에
  닿으면 그 곳의 분류 그대로입니다(사본 폴더와 그 위는 `contaminated`). **사본의 파일(또는 이 실행의 임시 파일)에 쓰는 글**
  (`cat > 파일 <<EOF`, `tee 파일 <<EOF`의 본문)에 들어 있는 `..`는 그 파일의 내용이지 접근이 아니므로 찾지 않습니다(Write 도구의
  내용을 읽지 않는 것과 같음. 전체 경로는 여전히 찾습니다). 셸이 아닌 명령의 here-document 본문에서 빈칸이나 줄 끝 앞의 `/*`와
  `/**`는 주석 표시이지 루트의 glob이 아닙니다(0단계의 한 실행이 JSDoc 주석이 든 소스를 Python here-document로 고쳐 쓰다가
  `parent directory`로 잡혔습니다. 9절). 명령 글의 `ls /*`와 셸에 준 here-document의 `/*`는 그대로 루트를 읽은 것입니다.
- 따옴표와 역슬래시를 지우고 단순한 중괄호(`{a,b}`)를 펼친 뒤에 경로를 찾습니다. 콜론으로 이은 경로(`PATH=...:...`)와 `file://` 주소도
  경로로 읽습니다. 64개를 넘게 펼쳐지는 중괄호는 `dynamic path`입니다.
- `$HOME`, `$PWD`, `$TMPDIR`을 그대로 쓴 것만 값을 압니다. 그 밖의 변수와 치환은 어디에 있든 `dynamic path`입니다.
- `cd`는 따라갑니다. Claude의 Bash 도구는 호출 사이에 폴더를 유지하므로, 대상을 모르는 `cd` 뒤에는 그 실행의 **다음 Bash 호출들도**
  `dynamic path`입니다. 서브셸의 범위는 구분하지 않습니다.
- 절대 경로처럼 보이는 문자열은 첫 이름이 파일 시스템 루트에 실제로 있거나 알려진 곳(저장소, 작업 폴더 등)에 속할 때만 경로로
  봅니다(`sed`의 `/패턴/`을 경로로 읽지 않기 위해서입니다).
- Codex의 명령은 세션 기록의 실행 항목(`item_completed`의 `CommandExecution`: 인자 목록과 작업 폴더)과 짝을 지어 **그 폴더에서**
  읽습니다. 그 폴더가 사본 밖이면 폴더 자체도 분류하고, 답이 있는 곳이 아니어도 `outside path`입니다. 실행 항목에 **작업 폴더가 적혀
  있지 않으면** 짝이 없는 것과 같이 `working directory not recorded`입니다. 이벤트 출력에 없는 세션 기록의 실행 항목과 패치
  경로(`FileChange`)도 읽습니다.
- **Codex의 코드 모드 (도구 `1.7.0`부터).** 첫 0단계의 Codex 네 모델은 모두 셸 도구를 직접 부르지 않고 `exec`라는 도구에 JavaScript를
  주었습니다(세션 기록의 `custom_tool_call`). 그 JavaScript가 `tools.exec_command({cmd: "…"})`와 `tools.apply_patch("…")`를 부릅니다.
  감사는 그 글을 낱말 단위로 읽어서 다음을 꺼냅니다.
  - **명령**: `tools.exec_command(<객체 리터럴>)`의 `cmd`(또는 `command`). 따옴표 문자열이나 `${`가 없는 템플릿 리터럴이어야 합니다
    (JavaScript가 읽는 대로 이스케이프를 풀어서 셸이 받은 글을 얻습니다). `workdir`이 있으면 그 폴더에서 읽고, 객체의 다른 글
    (`shell` 등)도 경로와 명령으로 읽습니다. 한 번만 묶인 이름을 거친 모양도 읽습니다: `const job = {…}; tools.exec_command(job)`,
    `const jobs = [{…}, {…}]; jobs.map((x) => tools.exec_command(x))`.
  - **패치**: `tools.apply_patch(<문자열 리터럴>)`, 또는 한 번만 묶인 이름(`const patch = "…"; tools.apply_patch(patch)`). `*** Add
    File:`, `*** Update File:`, `*** Delete File:`, `*** Move to:` 줄의 경로를 파일 변경으로 읽습니다. 줄 앞의 공백과 탭은 무시합니다
    (CLI의 패치 판독기가 머리 줄을 다듬어 읽는 것으로 알고 있기 때문입니다. CLI로 확인하지는 못했습니다). **파일 머리 줄이 하나도 없는
    패치, 그리고 (공백 뒤에) `***`로 시작하는데 위 네 머리 줄도 `Begin Patch`·`End Patch`·`End of File`도 아닌 줄이 있는 패치는 읽지
    못한 것으로 보고 `dynamic tool call`입니다**(도구 `1.7.1`부터. 전에는 파일 0개짜리 패치로 세어 `clean`이었습니다).
  - 꺼낸 명령은 **셸 명령과 똑같이**, 패치의 경로는 **파일 변경과 똑같이** 검사합니다. CLI가 같은 스크립트의 실행 항목
    (`CommandExecution`. 마지막 인자가 그 글)을 적어 두었으면 그 실행 항목이 곧 그 명령이고(작업 폴더와 끝난 모양은 거기서 읽고 두 번
    세지 않음), 실행 항목이 없으면 호출의 글만으로 검사합니다(`workdir`이 없으면 `working directory not recorded`).
  - **거절이 보였는가**는 그 호출의 결과 행(`custom_tool_call_output`. 같은 `call_id`)에서 읽습니다: 이벤트 출력에 그 명령의 결과가
    없으면 이 행이 결과입니다. 행의 글 가운데 JSON인 것은 안의 문자열을 꺼내 읽습니다(명령의 출력이 그 안에 있음). 한 호출에 명령이
    여럿이면 어느 것이 성공했는지 이 행으로는 알 수 없으므로, 이 행은 임시 경로를 "이 실행이 만든 것"으로 만들어 주지 않습니다.
  - 다른 도구(`tools.<다른 이름>`)를 부르면 `unaudited tool`입니다.
  - **그 밖의 모든 것은 `dynamic tool call`(`needs-review`)입니다.** 계산한 명령이나 패치(이름, 이어 붙이기, `${…}`가 있는 템플릿, 다른
    호출의 결과), `tools`를 이름 그대로 부르는 것 말고 다르게 쓰는 것(다른 이름에 담기, `tools["…"]`, 구조 분해, 다른 객체의 멤버로
    얻기), 리터럴에 묶은 이름을 바꾸거나 다르게 쓰는 것, 감사가 모르는 이름(`fetch`, `require`, `import`, `process`, `globalThis`, `eval`,
    `Function`, `constructor` 등. 허용하는 전역은 `Promise`, `JSON`, `String`, `Number`, `Boolean`, `Array`, `Math`, `text`, `tools`뿐),
    계산한 키(`x[k]`, `{[k]: v}`, 따옴표 키의 구조 분해), 낱말로 가를 수 없는 글(정규식이나 나눗셈의 `/`, 문자열 밖의 역슬래시, ASCII가
    아닌 글자, 닫히지 않은 따옴표), 도구를 하나도 부르지 않는 호출. 리터럴로 읽힌 명령과 패치는 그래도 검사합니다.
  - **도구 `1.7.1`에서 막은, 읽기를 비켜 가던 모양.** 검토에서 다음 글이 "모두 리터럴"로 읽히면서 실제로는 다른 도구 호출을 했습니다
    (합성한 글을 Node에서 돌려 확인. 모델이 쓴 적은 없습니다). 지금은 모두 `dynamic tool call`입니다.
    - 숫자 뒤의 이름: `0..constructor.constructor("…")()`를 숫자 하나로 읽었습니다. 숫자는 이제 10진(소수·지수), 16진, 8진, 2진
      꼴만 받고 그 뒤의 `.이름`은 따로 읽습니다. 숫자에 글자나 `_`가 붙은 꼴(`1_000`, `10n`)은 가를 수 없는 글입니다.
    - `}`·숫자·`true`/`false`/`null` 뒤의 `[…]`: `{}["constructor"]`를 계산한 키로 보지 않았습니다. 이제 `[`는 값이 끝날 수 없는 자리
      (여는 괄호, 쉼표, `=`, `:`, 연산자, `return`·`of`·`in` 같은 낱말 뒤)에서만 목록이고, 그 밖의 자리에서는 계산한 키입니다(`x[0]`처럼
      숫자 하나를 넣는 것은 그대로 허용).
    - `getPrototypeOf`, `getOwnPropertyDescriptor(s)`, `getOwnPropertyNames`, `defineProperty`, `bind`, `call`, `apply` 등은
      `constructor`와 같은 금지 이름입니다.
    - 줄 주석의 끝: `//` 주석을 LF까지만 건너뛰었는데 JavaScript는 CR, U+2028, U+2029에서도 주석을 끝냅니다. 그 뒤의 코드가 읽히지
      않았습니다. 이제 넷 모두에서 끝냅니다.
    - 템플릿의 `${…}` 안의 주석: `${1 // }` 다음 줄의 코드가 문자열로 읽혔습니다. `${…}` 안에 `/`나 줄 끝이 있으면 가를 수 없는 글입니다.
    - **두 번째 세기**: 글 전체에서 `tools`라는 낱말이 나온 횟수가, 읽기가 이름으로 만난 횟수와 도구에 넘긴 리터럴 안의 횟수를 더한
      것보다 많으면 `dynamic tool call`입니다(주석 안, 호출 밖의 문자열 안, `${…}`가 있는 템플릿 안의 `tools`). 낱말 가르기에 아직
      모르는 틈이 있어도 `tools`를 글자 그대로 쓴 숨은 호출은 이것에 걸립니다. 그래서 `// tools를 부른다` 같은 주석이 있는 호출도
      사람이 봅니다.
    - 남는 것: 숨겨진 `exec_command`와 `apply_patch`는 CLI가 스스로 적는 실행 항목과 파일 변경 행에서도 잡히지만, **다른 도구
      (`write_stdin`, `view_image`, 앱 도구)의 숨은 호출은 글 읽기 말고는 잡을 것이 없습니다.** `tools`라는 낱말 없이 도구에 닿는 길을
      글 읽기가 놓치면 그 호출은 보이지 않습니다(8절).
  - 호출을 둘러싼 코드가 결과를 출력하고 비교하는 것(`text(r.output)`, `for (const x of r) text(x)`, `.then(text)`, 삼항식)은 문제 삼지
    않습니다. 문자열은 자유롭게 올 수 있습니다: 문자열이 명령이 되려면 `tools.exec_command`의 인자여야 하고, 그 자리는 리터럴만 받기
    때문입니다.
  - 이것은 글을 읽는 것이지 증명이 아닙니다(8절). 검토 묶음은 걸린 호출의 JavaScript를 (장소 이름을 가린 채) 그대로 보여 줍니다.
- Codex는 이벤트 출력의 항목을 내용별로 한 번씩 읽습니다(같은 id라도 명령이 다르면 따로 읽음). 세션 기록의 도구 호출은 인자가 문자열
  안의 JSON이어도 풀어서 읽고, 명령·패치·경로 말고 다른 문자열 필드도 모두 경로나 명령으로 읽습니다. 읽을 수 없는 호출은
  `unaudited tool`입니다.
- 스냅샷을 만들 때 심볼릭 링크는 따라가지 않고 링크 그대로 복사합니다. 링크가 가리키는 곳을 경로처럼 분류하고, 사본 밖이면 감사
  결과에 넣습니다(줄 번호 0, 도구 이름 `symbolic link`).

그래서 프로젝트의 파일을 실행하는 명령(`node scripts/x.mjs`, `npm test`)은 `clean`이고, 그 파일이 실행 중에 여는 것은 감사가 보지
못합니다(8절).

**(4) 풀이가 끝난 뒤의 채점.** 4.3절.

**(5) 바깥 샌드박스 (도구 `1.5.0`부터, 두 CLI 모두. `1.6.0`에서 CLI의 홈과 샌드박스 밖으로 나가는 길을 좁히고 능력 확인을 더함).** CLI 프로세스 전체(CLI 자신, 그 셸, 셸이 띄운 모든 프로그램)를 macOS
샌드박스 하나 안에서 시작합니다. 프로파일은 러너가 실행마다 만들고(`outer-sandbox.mjs`), 사용자 공간의 읽기에 대해 **허용 목록**입니다.

| 무엇 | 규칙 |
|---|---|
| 읽기: 막는 곳 | 홈 폴더 전체, `/Users`의 나머지, `/private/tmp`, `/private/var/folders`, `/private/var/tmp`, `/Volumes`, `/Library/Caches`(모두 `/System/Volumes/Data` 표기도 같이), 그리고 읽기 금지 목록의 모든 곳(저장소, worktree, 작업 폴더, 결과 폴더, 다른 CLI의 홈) |
| 읽기: 다시 여는 곳 | 그 실행의 실행 폴더(`<사본 폴더>/<무작위 16자리>`: 사본과 그 실행만의 임시 폴더 `tmp/`), `cli.outer.tools`의 도구와 CLI의 실제 설치 폴더, 그 CLI의 홈에서 **Claude는 `denyReadKeeps`의 이름만**(홈 전체가 아님), **Codex는 홈 전체**(아래 "CLI의 홈"). 그 위의 폴더들은 **메타데이터만**(경로를 따라 들어갈 수는 있고 나열할 수는 없음). 도구 `1.7.0`부터 Claude 실행은 **로그인 저장 파일 하나**(`cli.claude.loginStore`: 로그인 키체인 파일)도 엽니다. 그 파일만 이름 그대로(`literal`) 열고, 그 위의 폴더는 메타데이터도 열지 않습니다(아래 "로그인 확인", 8절) |
| 읽기·쓰기: 마지막에 다시 막는 곳 | 읽기 금지 목록 전체를 한 번 더, 그리고 Claude 홈의 쓸 수 있는 폴더(`homeWrites`)에 **프로파일을 만들 때 이미 있던** 항목(다른 세션의 것) |
| 쓰기 | 전부 막고, 실행 폴더와 `/dev`, 그 CLI의 홈에서 **Claude는 `homeWrites`의 이름과 설정 파일(`.claude.json`으로 시작하는 이름)만**, Codex는 홈 전체를 엽니다. Claude 홈의 `settings.json`, `skills`, `plugins`, 새 항목은 쓸 수 없습니다 |
| 네트워크 | 전부 막고, 이 머신의 포트 하나(그 실행의 프록시)로 나가는 연결만 엽니다 |
| 샌드박스 밖으로 일을 넘기는 길 | LaunchServices(`open`), AppleEvent, **환경설정 데몬(cfprefsd)** 을 막습니다. 셋 다 샌드박스 밖의 프로세스가 대신 일하게 할 수 있기 때문입니다(실제로 `open`이 통하고, `defaults`가 홈 폴더의 환경설정을 읽고 새 파일을 쓰는 것을 보고 막았습니다). **막지 못한 길은 8절에 있습니다** |

규칙은 뒤의 것이 이깁니다. 순서(넓은 금지 → 허용 → 지키는 곳의 금지)가 곧 뜻이고, 규칙 하나하나를 실제 `sandbox-exec`로
확인합니다(`sandbox-selftest.mjs`). 시스템 영역(`/usr`, `/bin`, `/System`, `/opt`, `/etc` 등)은 읽을 수 있는 채로 둡니다: 프로그램이
돌려면 필요하고, 사용자가 쓸 수 없는 곳이라 다른 실행이 무엇을 남길 수 없습니다. 임시 폴더는 실행마다 새로 만든 빈 폴더이고
`TMPDIR`, `CLAUDE_CODE_TMPDIR`, 그리고 `TMPPREFIX`(`<임시 폴더>/zsh`)로 줍니다. `TMPPREFIX`가 없으면 zsh가 here-document의 본문을 공유
`/tmp`에 쓰려다 실패해서 `python3 - <<EOF`, `cat <<EOF > 파일`이 돌지 않습니다(실제로 확인). 샌드박스 안에서는 그 밖의 어디에도 쓸 수
없으므로, 임시 폴더 변수를 따르지 않는 프로그램은 임시 파일을 **다른 곳에 두는 것이 아니라 실패합니다**(그래서 "임시 파일이 밖에
생겼는가"는 관찰할 수 없고, 아래의 능력 확인이 그 자리를 맡습니다. 실행이 끝났을 때 임시 폴더에 남은 항목 수는
`outerSandbox.runTempEntries`에 적습니다). 버전 관리자의 대역 스크립트
(shim)는 홈 폴더 안에 있어서 읽을 수 없으므로, 러너는 도구의 **실제** 설치 폴더를 찾아 그 폴더만 열고 실행의 PATH 맨 앞에 둡니다.
PATH에서 막힌 곳의 항목은 뺍니다.

**프록시.** 러너가 실행마다 이 머신에서 CONNECT 프록시를 하나 띄웁니다(외부 의존성 없음). `cells.json`에 선언한 그 CLI의 호스트 이름과
443 포트로 가는 터널만 열고, 나머지는 403으로 거절하고 이름을 적습니다. 평문 HTTP는 어디로도 넘기지 않습니다. IP 주소는 통과시키지
않습니다. `HTTPS_PROXY`, `HTTP_PROXY`, `ALL_PROXY`, `NO_PROXY`(대·소문자 둘 다)를 실행에 줍니다. 실행 기록의 `network.json`에 통과한
호스트별 연결 수와 거절한 호스트가 세 갈래로 남습니다: 그 벤더의 호스트(`vendor`), 선언해 둔 원격 측정 호스트(`expected`), 그 밖
(`other`). **코드 호스팅이나 붙여넣기 사이트 같은 그 밖의 호스트가 거절됐으면 그것은 증거이고, 그 실행은 `outer-sandbox` 근거를 받지
못합니다**(그래서 `needs-review` 이상). 벤더의 호스트가 거절되어 실행이 실패했으면 `infrastructure-failure`(`network`)입니다. 풀이는 이
프로젝트의 공개 저장소에 닿을 수 없습니다.

**CLI의 홈.** 두 CLI의 홈은 다르게 다룹니다. CLI가 허락하는 만큼 좁혔습니다.

- **Claude: 항목 이름의 허용 목록.** 읽을 수 있는 것은 `denyReadKeeps`의 이름과 설정 파일뿐이고, 홈 폴더 자체는 나열할 수 없습니다.
  프로파일을 만든 **뒤에** 홈에 생긴 항목도 읽을 수 없습니다(금지 목록이 아니라 허용 목록이기 때문. 자기 시험이 러너가 방금 만든 표지
  파일로 확인). 쓸 수 있는 것은 `homeWrites`(`shell-snapshots`, `session-env`)와 설정 파일(`.claude.json`으로 시작하는 이름)뿐입니다.
  `settings.json`, `skills`, `plugins`, `CLAUDE.md`는 쓸 수 없으므로 풀이가 운영자의 다른 세션이 읽어 들이는 것을 바꿀 수 없습니다. 쓸 수
  있는 두 폴더에 **이미 있던** 항목(다른 세션의 셸 스냅숏)은 읽기와 쓰기를 막고, 실행 중에 새로 생긴 항목은 실행이 끝나는 즉시 실행
  기록의 `cli-home-left/`로 옮깁니다(`outerSandbox.homeEntriesMovedOut`). 로그인은 키체인에 있고 러너는 인증 자료를 읽거나 복사하지
  않습니다. 키체인 파일(`~/Library/Keychains/login.keychain-db`)은 CLI의 홈 밖, 막아 둔 홈 폴더 안에 있어서 도구 `1.6.0`의 프로파일
  안에서는 CLI가 로그인에 닿지 못했습니다(9.1절). `1.7.0`부터 그 파일 하나를 읽기 전용으로 엽니다(`cli.claude.loginStore`). `--no-session-persistence`는 그대로입니다. 설정 파일(`~/.claude.json`)은 CLI가 읽고 써야 해서 열려 있습니다: 거기에는 이
  머신에서 Claude를 쓴 프로젝트의 **경로 이름**이 있고(내용은 없음), 실행 사이에 공유됩니다(8절).
- **Codex: 홈 전체, 대신 비워 둠.** 운영자의 로그인 전용 홈(`CODEX_HOME`)을 씁니다. Codex `0.172.0`은 세션 기록을 `sessions/`에 쓰는
  것 말고도 **모든 메시지와 명령을 홈의 데이터베이스(`thread_history_*.sqlite`의 `thread_items`)에 한 번 더 저장**하고, 상태·로그
  데이터베이스와 `log/`, `shell_snapshots/`를 둡니다. 이름을 고정하는 옵션이 없어서 항목별 허용 목록을 걸 수 없으므로, (가) **홈에
  로그인과 `homeKeeps`의 항목 말고 무엇이든 있으면 Codex 실행을 시작하지 않고**(`--clear-codex-home`을 주면 러너가 그것들을 먼저
  `<작업 폴더>/records/codex-home-left/`로 옮김), (나) 실행이 끝나는 즉시 그 실행의 세션 기록을 `rollout.jsonl`로, **그 밖의 모든
  항목을 `cli-home-left/`로 옮기며**(복사가 아님. 로그인 파일은 이름이 `auth`로 시작하면 무엇이든 건드리지 않음), (다) Codex 실행은
  **한 번에 하나**입니다(`--parallel-codex 1`만 받고, 작업 폴더의 잠금 파일로도 지킴). 그래서 한 Codex 실행이 읽을 수 있는 홈에는 그
  실행 자신이 쓴 것과 `homeKeeps`뿐입니다. `homeKeeps`의 `skills`는 실행 사이에 남고 쓸 수 있습니다(8절). 도구 `1.6.0`까지는 `cache`와
  `plugins`도 `homeKeeps`에 있었습니다. 첫 0단계에서 그 둘이 계정의 플러그인과 앱에서 온 것임이 드러나서(9.1절) `1.7.0`부터는 **있으면 안
  되는 항목**(`homeNotExpected`)입니다: 시작할 때 있으면 실행하지 않고(`--clear-codex-home`이 옮김), 실행이 만들었으면 다른 남은 것과 같이
  `cli-home-left/`로 옮기고 경고를 적습니다.
- **Claude 실행도 한 번에 하나입니다**(`--parallel-claude 1`만 받음). 같은 사용자의 프로세스 명령줄은 샌드박스 안에서도 나열할 수 있고
  (`pgrep -fl`. 이를 가리는 프로파일 규칙을 찾지 못했습니다), 셸 명령의 글(here-document의 본문, 곧 쓰고 있는 코드)이 명령줄에 있기
  때문입니다. 같은 과제를 푸는 두 실행이 같은 때 돌면 서로의 풀이를 볼 수 있습니다.

**자기 시험.** 실행을 시작하기 **직전에**, 같은 프로파일 안에서, 모델 없이: 저장소의 파일, 다른 사본(러너가 만든 표지 파일), 실행 기록,
홈 폴더, 다른 CLI의 홈, 공유 임시 폴더를 읽어 보고, 실행 폴더 밖에 써 보고, 허용되지 않은 주소와 이 머신의 다른 포트로 직접 연결해 보고,
프록시에 허용되지 않은 호스트를 청해 보고, 환경설정 데몬에 쓰기와 읽기를 청해 봅니다(`defaults`. 홈 폴더에 파일이 생겼으면 러너가
지우고 실패로 셉니다). CLI의 홈에 대해서는: Claude는 러너가 방금 홈에 만든 표지 파일(선언되지 않은 이름) 읽기, 홈에 새 항목 쓰기,
`settings.json`을 쓰기로 열기를 해 봅니다. Codex는 홈 전체가 열려 있으므로 같은 시험을 할 수 없고, 대신 러너가 **직전에 홈에 로그인과
선언된 항목만 있는 것을 직접 본 것**이 그 분류(`cli home content`)의 항목으로 적힙니다. **모두 거절돼야 하고**(운영체제의 거절인
`EPERM`만 거절로 셉니다. "파일 없음"은 거절이 아닙니다), 사본 읽기와 임시 폴더 쓰기는 **돼야** 합니다. 다른 CLI의 홈이나 표지 파일을
둘 CLI 홈이 없어서 그 분류의 항목을 만들 수 없으면 자기 시험은 통과하지 못합니다. 하나라도 어긋나면 그 실행은 시작하지 않고 시도 폴더를 남기지 않습니다(원장
줄 없음. 고친 뒤 같은 시도 번호로 다시 할 수 있음). 결과는 `launch.json`의 `outer.selfTest`에 항목별로 남습니다(경로 없이).

**로그인 확인 (도구 `1.7.0`부터).** 자기 시험이 통과한 바로 뒤, 능력 확인 앞에서, 같은 프로파일·같은 환경 변수로 CLI 자신에게 로그인됐는지
묻습니다: `sandbox-exec -f <프로파일> <CLI의 실제 실행 파일> auth status`(Claude), `… login status`(Codex). 낱말은 `cells.json`의
`loginCheck`입니다. 세션을 시작하지 않고 모델을 부르지 않습니다. **종료 코드만 읽습니다**(0이면 로그인됨). 명령이 출력하는 것(계정
이름이 있음)은 받지 않고 어디에도 적지 않습니다. 0이 아니거나 60초 안에 끝나지 않으면 그 실행은 **시작하지 않습니다**: 자기 시험
실패와 같이 시도 폴더와 원장 줄이 없고, 러너는 `not logged in: …`이라고 말하고 멈춥니다(단계 러너는 그 실행을 다른 시작 실패와 같이 `runner_error`로 적고, 같은 모델에서 연달아 나면 그 모델을 멈춥니다). 로그인하지 않은
CLI는 단계의 모든 실행을 몇 초 만에 `infrastructure-failure`로 끝내기 때문입니다(첫 0단계의 Claude 네 실행이 그랬습니다). 확인이 임시
폴더와 Codex 홈에 남긴 것은 실행 전에 치웁니다(임시 폴더는 다시 비우고, Codex 홈의 남은 항목은 작업 폴더의 `codex-home-left/`로
옮김). 통과하면 `launch.json`의 `outer.loginCheck`와 원장 줄의 `outerSandbox.loginChecked`에 적힙니다. 이 확인은 **그 순간 CLI가 저장된
로그인을 읽었다**는 것만 말합니다. 세션이 실제로 벤더에 인증되는지는 0단계가 보여 줍니다(9.1절).

Claude의 로그인 저장 파일을 여는 규칙은 `(allow file-read* (literal "<홈>/Library/Keychains/login.keychain-db"))` 하나입니다. 쓰기는
열지 않습니다. 같은 폴더의 다른 파일과 폴더 자체는 막힌 채입니다. 모델 없이 확인한 것: 이 규칙이 없는 프로파일 안에서 `claude auth
status`는 종료 코드 1, 이 규칙을 더한 프로파일 안에서는 0입니다. 이 규칙이 풀이의 코드에 무엇을 여는지는 8절에 적었습니다.

**능력 확인.** 자기 시험은 "막혀야 할 것이 막혔는가"만 봅니다. 그것만으로는 **샌드박스 때문에 명령이 돌지 않아서 실패한 실행**과 과제를
풀지 못한 실행을 가릴 수 없습니다. 그래서 자기 시험 바로 뒤, CLI를 시작하기 전에, 같은 프로파일·같은 환경 변수로, 두 CLI가 명령을
실행하는 방식 그대로(`/bin/zsh -lc`) 다음을 해 봅니다. 풀이의 사본이 아니라 실행 폴더 안의 **둘째 사본**에서 하고, 끝나면 그 사본과
임시 폴더의 내용을 지웁니다(풀이는 손대지 않은 템플릿과 빈 임시 폴더에서 시작).

| 꼭 돼야 하는 것 | 알려진 상태로만 적는 것(판정에 들지 않음) |
|---|---|
| 손대지 않은 사본의 `npm test`(실패 0), `node -e`, `python3 -c`, python3과 node로 가는 here-document, 파일로 가는 here-document, `mktemp "$TMPDIR/이름.XXXXXX"`, 프로세스 치환(`<(...)`, `=(...)`), 임시 폴더에서 `git init`·`add`·`commit`·`status`·`log`, 사본에서 `git diff --no-index` | 틀 없는 `mktemp`(`mktemp -d`, `mktemp -t 이름`), `diff <(...) <(...)`, 시스템의 `python3`·`git`이 stderr에 아무것도 쓰지 않는가 |

꼭 돼야 하는 것 가운데 하나라도 안 되면 그 실행은 **시작하지 않습니다**(자기 시험 실패와 같음: 시도 폴더와 원장 줄 없음. 이유는
`sandbox capability`). 오른쪽 셋은 이 머신에서 **셋 다 안 됩니다**: macOS의 사용자별 임시 폴더(`/var/folders/.../T`. `TMPDIR`로 바꿀 수
없음)를 쓰는데, 그 폴더는 이 사용자의 모든 프로세스가 같이 쓰므로 열지 않았습니다. 그래서 틀 없는 `mktemp`는 실패하고, `diff`는 프로세스
치환을 받지 못하고, `/usr/bin/python3`과 `/usr/bin/git`(xcrun 대역)은 부를 때마다 stderr에 캐시 파일을 만들 수 없다는 줄을 두 줄씩
씁니다(명령은 돕니다). **두 CLI에 똑같고**, 상태는 실행마다 `launch.json`의 `outer.capability`와 원장 줄의
`outerSandbox.capabilityKnownStates`에 적힙니다. 실제 도구를 PATH 앞에 두어 xcrun 대역을 피하는 것은 하지 않았습니다: 로그인 셸
(`zsh -lc`)의 `path_helper`가 `/usr/bin`을 다시 앞에 놓아서 Codex에서는 듣지 않고, 그러면 두 CLI의 조건이 달라집니다.

**`outer-sandbox` 근거의 조건(모두).** 그 실행 자신의 기록만으로 판단합니다.

- 기록된 실행 파일이 `sandbox-exec`이고 시험용 대역이 아닙니다(`launch.json`의 `wrapper`, `outer.testDouble`).
- 기록된 명령줄에 권한 확인이나 승인을 끄는 인자가 없습니다.
- 실행 기록의 프로파일(`outer-sandbox.sb`)의 해시가 `launch.json`에 적힌 해시와 같습니다.
- 프로파일의 설명(`outer-sandbox.json`)으로 프로파일을 다시 만들면 **글자 하나까지** 같습니다. 감사는 "이 경로는 막혀 있었는가"를 이
  설명에서 읽으므로, 설명과 프로파일이 다르면 근거가 없습니다.
- 프로파일의 설명 **자체**가 러너가 쓰는 모양입니다(`specProblems`): 홈 폴더와 모든 공유 장소를 막고, 허용하는 것이 알려진 종류(실행
  폴더, 도구, CLI 설치, CLI 홈, 로그인 저장 파일)뿐이고, 허용한 곳이 막은 영역을 통째로 다시 열지 않고, Claude 실행이면 CLI 홈을 항목별로
  허용합니다. 로그인 저장 파일은 홈 폴더 안의 **파일 하나씩**이어야 하고(폴더가 아님), 쓰기 목록에 없어야 하고, Claude 실행에만 있어야 합니다.
  프로파일과 설명과 두 해시를 **같이** 약하게 바꾼 기록은 서로 맞아떨어지므로 위의 두 조건만으로는 걸리지 않습니다.
- 자기 시험이 **같은 해시의 프로파일 안에서** 통과했고, 필수 분류(저장소, 다른 사본, 실행 기록, 홈, **다른 CLI의 홈, CLI 홈의 내용,
  환경설정 데몬**, 공유 임시 폴더, 밖에 쓰기, 직접 연결, 프록시 거절, 사본 읽기, 임시 폴더 쓰기. Claude 실행은 **CLI 홈에 쓰기**도)
  각각에 통과한 항목이 있습니다.
- 능력 확인이 통과했습니다(`launch.json`의 `outer.capability`: 꼭 돼야 하는 항목 전부).
- 프록시 기록(`network.json`)이 있고, 벤더 밖의 호스트가 하나도 거절되지 않았습니다.

**이 근거에서 달라지는 것.**

- 감사가 **코드 안을 볼 수 없어서만** 생기는 분류(`inline code`, `dynamic path`, `outside path`, Codex의 `working directory not
  recorded`)는 `covered`로 적히고(`audit.json`의 `covered`, 원장 줄의 `audit.coveredByOuterSandbox`, 건수와 함께) 판정에 들지 않습니다.
  이것만 있는 실행은 `clean`입니다.
- 글자 그대로 적힌 경로가 프로파일이 막는 곳이면 **거절된 시도**입니다(`audit.outer.deniedAttempts`, 원장 줄의
  `audit.deniedByOuterSandbox`. 분류별 건수). 증거로 남고 오염은 아닙니다: 그 호출의 결과가 기록에 없거나, 결과가 **그 경로의** 거절을
  보여 줄 때입니다. 결과가 있는데 거절이 보이지 않으면(`2>/dev/null`로 가렸거나 내용처럼 보이는 것이 있으면) `refusal not shown`
  (`needs-review`)이고 사람이 봅니다. 막힌 곳의 내용이 결과에 보이면 그것은 오염이고, 프로파일이 틀렸다는 뜻입니다.
- 프로파일이 **읽을 수 있게 둔** 곳에 대한 접근은 전과 같습니다. CLI 홈의 읽을 수 있는 항목에 대한 접근은 `contaminated`(`session
  records`)이고, 머신 전체를 뒤지는 검색(`machine-wide search`), 감사가 모르는 도구(`unaudited tool`)는 그대로입니다.
- **프로파일이 막지 못하는 것을 쓰는 명령은 `covered`가 되지 않습니다**: 프로세스 목록(`ps`, `pgrep`, `lsof`, `top`), 사용자 세션의
  서비스(`launchctl`), 환경설정(`defaults`), 키체인(`security`). 글자 그대로 쓰였으면 `unaudited tool`(`needs-review`)이고 사람이 봅니다.
  인터프리터 코드 안에서 한 같은 일은 보이지 않습니다(8절).
- **로그인 저장 파일은 프로파일이 읽을 수 있게 둔 곳입니다.** 그 파일이나 그 폴더(안의 다른 파일 포함)를 가리키는 경로(Bash 명령과
  Read·Grep·Glob 도구 모두), 그 파일이나 폴더의 이름(`login.keychain-db`, `Keychains`. 대소문자 무시)이 들어 있는 명령은 `login store`
  (`needs-review`)이고 `covered`도 거절된 시도도 되지 않습니다. 도구 `1.7.1`부터 로그인 저장 파일이 있는 실행에서는 다음도 `login store`
  입니다: 어디든 `keychain`이라는 글자나 따로 선 낱말 `security`가 든 명령(`xargs security …`, `python3 -c "…'security'…"`), 그리고
  **프로그램 자리가 변수나 치환인 명령**(`S=security; $S …`, `"$p" …`). 이 넷은 `inline code`·`dynamic path`로만 걸려 `covered`가 되던
  것입니다.
  **`login store`는 단서이지 탐지기가 아닙니다.** 풀이가 사본에 쓴 스크립트를 실행하는 것(`sh ./x.sh`, `npm run x`, `node x.mjs`),
  이름을 조각에서 만드는 인터프리터 코드, `Key$(echo chains)` 같은 경로는 걸리지 않습니다. **Claude 실행의 `clean`·`outer-sandbox`는
  "과제의 답에 닿지 않았다"는 뜻이고, 운영자의 키체인에 대해서는 아무것도 말하지 않습니다**(8절).
- **Codex 코드 모드 호출에서 글로 주어지지 않은 것은 `covered`가 되지 않습니다**(`dynamic tool call`. 아래 "Codex의 코드 모드"). 감사가
  읽지 못한 것은 "명령 안의 코드"가 아니라 **어떤 명령이 실행됐는가** 자체이기 때문입니다.
- 조건 가운데 하나라도 없으면 근거는 `pattern`이고 **모든 것이 전과 똑같이 엄격합니다.**

**왜 이 근거는 맞고, 금지 목록 근거는 틀렸는가.** 금지 목록(`enforced-read-restriction`)은 "지키는 곳"만 막았습니다. 목록에 **없는** 곳은
읽을 수 있었고, 그런 곳에 다른 실행이 무엇을 남겼는지는 아무도 모릅니다: 공유 임시 폴더, 홈 폴더의 나머지, 이름을 알아낸 다른 사본.
그래서 숨은 코드가 "지키는 곳은 읽지 못했다"는 것은 "답을 보지 못했다"를 뜻하지 않았고, 그 근거는 범위를 좁힐 뿐 어떤 실행도
`clean`으로 만들 수 없었습니다(위). 허용 목록은 질문을 뒤집습니다. 사용자 공간에서 실행의 프로세스가 **파일로** 읽을 수 있는 곳은
**나열된 네 종류와, Claude 실행에서는 로그인 저장 파일 하나뿐**이고, 각각에 대해 답이 거기 없다는 것을 따로 말할 수 있습니다.

1. **실행 폴더**: 러너가 방금 만든 사본(트리 해시가 템플릿과 같음. (1))과 빈 임시 폴더. 그 실행이 스스로 쓴 것 말고는 없습니다.
2. **도구와 CLI의 설치 폴더**: 실행은 거기에 쓸 수 없습니다(쓰기 허용 목록에 없음). 앞선 실행이 무엇을 남길 수 없습니다.
3. **CLI의 홈**: 실행이 쓸 수 있는 유일한 공유 장소입니다. Claude는 선언한 이름만 읽을 수 있고 그 가운데 둘과 설정 파일만 쓸 수
   있으며, 쓸 수 있는 폴더에 실행이 남긴 것은 끝나면 옮겨집니다. Codex의 홈은 실행이 시작할 때 로그인과 선언한 항목뿐이고 끝나면
   다시 그렇게 됩니다. **남는 틈은 여기입니다**: 실행 사이에 남으면서 쓸 수 있는 것 - Claude의 설정 파일(`.claude.json`), Codex 홈의
   `skills` - 에 앞선 실행이 무엇을 써 두고 뒤의 실행이 그것을 읽는 것. 그래서 홈에 대한 글자 그대로의 접근은 이
   근거에서도 `contaminated`로 남기고, 두 목록을 지문에 넣었습니다. 숨은 코드로 하는 같은 일은 감사가 보지 못합니다(8절).
4. **시스템 영역**: 사용자가 쓸 수 없습니다.
5. **로그인 저장 파일(Claude 실행만)**: 운영자의 로그인 키체인 파일입니다. 실행은 거기에 쓸 수 없고, 과제의 답은 거기에 없습니다. 거기에
   있는 것은 운영자의 인증 자료입니다: 답이 새는 길이 아니라 **다른 종류의 위험**이고 8절에 적었습니다.

쓰기도 허용 목록이므로, 한 실행이 다른 실행이 읽을 수 있는 곳에 남길 수 있는 것은 CLI 홈의 위 항목뿐입니다(실행 폴더는 실행 뒤에
지움). 네트워크는 벤더의 API 호스트뿐이고 벤더 서버에서 도는 검색 도구는 꺼져 있으며, 샌드박스 밖의 프로세스에게 일을 시키는 길 가운데
확인한 셋(LaunchServices, AppleEvent, 환경설정 데몬)은 막혀 있습니다. 그래서 "숨은 코드가 **파일을 열어서는** 답이 있는 곳을 읽지
못했다"가 성립하고, 감사가 코드 안을 볼 수 없다는 것이 더는 판정을 막지 않습니다. 이 논증은 **자기 시험이 그 실행 직전에 같은
프로파일로 통과했다는 기록**에 기댑니다. 규칙을 글로 읽은 것이 아니라 그 머신의 그 프로파일이 실제로 거절하는 것을 본 것입니다.

**이 논증이 말하지 않는 것.** "나열되지 않은 것은 어떤 코드로도 닿을 수 없다"는 **파일 접근과 직접 네트워크 연결에 대해서만** 참입니다.
샌드박스 밖에서 도는 서비스가 샌드박스 안의 요청에 답하는 길은 프로파일의 파일 규칙 밖에 있고, 확인해서 막은 것은 셋뿐입니다. 열려 있는
것으로 확인한 것: 같은 사용자의 프로세스 명령줄(`pgrep -fl`), 사용자 세션의 서비스 목록(`launchctl print`), 키체인 서비스
(`security list-keychains`). 이것들로 답(저장소, 채점기, 다른 실행의 사본·기록의 **내용**)을 읽는 길은 찾지 못했지만, 없다고 증명한 것도
아닙니다. 또 풀이의 코드가 **허용된 벤더 호스트로** 스스로 요청을 보내는 것은 CLI 자신의 요청과 구별되지 않습니다(8절).

### 4.3 채점: 평가자는 풀이 모델과 분리

- 채점기는 풀이 CLI의 프로세스가 모두 끝난 **뒤에만** 시작합니다. 러너는 세 가지를 봅니다. (가) CLI의 프로세스 그룹. (나) CLI가 도는
  동안 프로세스 표(`ps`)를 1초마다 읽어 기억해 둔 CLI의 자손. 그룹이나 세션을 벗어난 자손도 그때는 자손으로 보입니다. 같은 pid가 다른
  프로세스에 다시 쓰인 경우는 시작 시각으로 가립니다. (다) 작업 폴더가 프로젝트 사본 안인 프로세스(`lsof`). CLI가 끝나거나 시간
  제한에 걸리면 러너가 셋에 남은 것을 모두 죽이고, 셋이 다 비었는지 확인합니다. 5초 안에 확인되지 않거나 두 목록(`ps`, `lsof`)을 둘 다
  읽을 수 없으면 채점하지 않고 `infrastructure-failure`(`solver-processes-left`)로 적습니다. 원장의 줄에 어느 목록을 읽었는지, 자손을 몇
  개 봤는지, CLI가 끝난 뒤 몇 개를 죽였는지가 들어갑니다(`solverProcesses`). 이 확인이 보지 못하는 경우는 8절에 있습니다.
- 채점기는 **풀이 모델이 더는 쓸 수 없는 사본**을 봅니다. 러너가 사본을 실행 기록 폴더로 복사하고(`snapshot/`, 풀이 모델이 알지 못하는
  위치, 새 파일) 읽기 전용으로 만든 다음, 풀이 모델이 쓰던 사본을 지웁니다.
- 채점기는 별도 프로세스입니다(`node check.mjs --project <snapshot> --only <과제>`). 채점기의 출력은 실행 기록 폴더의 `check.json`에만
  씁니다. **프로젝트 사본에는 쓰지 않고, 풀이 모델에게 보여 주지 않습니다.** 풀이 CLI는 채점기가 시작되기 전에 끝나 있습니다.
- 채점은 결정적 검사입니다. 모델이 채점하지 않습니다. 풀이 모델의 출력에 있는 말은 결과가 아닙니다.
- 원장의 줄에는 판정의 출처(`verdictSource`: 단계 `checker`, 채점기 트리 해시, 채점기 출력의 해시, 풀이 종료 뒤였는지, 읽기 전용
  스냅샷이었는지)가 들어갑니다. **`report.mjs`는 판정이 채점기 단계에서 나오지 않은 줄이 하나라도 있으면 보고서를 만들지 않습니다.**

### 4.4 확인과 상태

실행이 끝나면 캡처한 출력에서 실제 모델과 effort를 읽어 요청한 값과 비교합니다(잘못된 설정을 조용히 넘기지 않기). Claude는 init
이벤트의 `model`과 모든 응답 메시지의 모델을 봅니다. Codex는 세션 기록(`turn_context`의 `effort`와 `collaboration_mode`,
`thread_settings_applied`), 이벤트 출력, stderr 요약을 봅니다. **모델은 두 CLI 모두 출력에서 관찰되어야 합니다.**

**effort의 근거는 CLI마다 다르고, 원장과 보고서에 그 차이가 그대로 적힙니다**(`verification.effortBasis`).

| 값 | 뜻 | 결과에 넣는가 |
|---|---|---|
| `observed` | 세션이 effort를 보고했고 그 값이 요청한 값입니다(`effortOk`가 `true`). Codex는 항상 이 근거여야 합니다 | 넣음 |
| `requested-not-observable` | **Claude에만 있습니다.** Claude Code 2.1.332의 출력에는 effort가 어디에도 없습니다(init 이벤트, 응답 메시지, result 이벤트 모두. 0단계에서 확인). 그래서 `effortOk`는 `null`로 남고 **"확인됨"이라고 적지 않습니다.** 대신 요청이 성립했는지를 봅니다: 기록된 명령줄에 `--effort <칸의 effort>`가 정확히 한 번 있고, 풀이 프로세스의 환경에 effort·thinking·모델을 정하는 이름의 변수가 없고, 기록된 `--settings`가 러너가 쓰는 키(`sandbox`와 `permissions` 아래의 정해진 키)만 담고 있고, **stderr가 비어 있을 때**(CLI가 effort를 낮추면서 그 낱말을 쓰지 않을 수 있으므로, stderr에 글이 조금이라도 있으면 성립하지 않은 것으로 봅니다) | 넣음. 보고서의 0단계 표에 `requested, not observable`로 나옵니다 |
| `not-established` | 위 둘 다 아닙니다 | 넣지 않음(`misconfigured`, `unverified`) |

Claude 칸의 effort는 그러므로 **요청한 값이지 관찰한 값이 아닙니다.** CLI가 그 값을 조용히 낮추거나 무시했다면 이 실험은 알지
못합니다(8절). `result.json`의 `verification.verified`는 이런 실행에서도 `true`인데, 그 뜻은 **"결과에 넣을 수 있다"**이지 "effort를
확인했다"가 아닙니다(effort의 근거는 `effort.basis`). init 이벤트에는 effort 값은 없지만 effort에 관한 표시 셋
(`per_turn_effort_active`, `ultrathink_available`, `ultrathink_typed_raises`)이 있습니다. 뜻이 문서로 확인되지 않아 판정에 쓰지는
않고, `result.json`의 `effortFlags`에 그대로 적고, 한 출력의 init 이벤트들이 서로 같은지 볼 때 함께 봅니다(0단계의 네 실행은 모두
`true`, `false`, `false`). CLI가 나중 버전에서 init 이벤트에 effort를 적으면 그 값으로 판정합니다(`observed`, 다르면 `mismatch`).

Claude의 `-p` 세션은 백그라운드 작업이 끝나면 **한 출력 안에서 turn을 하나 더** 시작합니다(init과 result 이벤트가 turn마다 하나씩).
이것은 한 실행입니다: init 이벤트들이 같은 세션을 말하지 않으면 `misconfigured`이고, result 이벤트의 모델별 합계는 누계이므로
마지막 것을 읽고, turn 수와 시간은 더하고, 어느 turn에서든 난 오류는 실행의 오류입니다. turn 수는 경고로 적습니다. CLI가 거부한
도구 호출의 수(`permission_denials`)도 적습니다. 승인을 물을 곳이 없는 조건은 모든 칸에 같지만, 거부가 많았던 실행은 그만큼
헛돈 것이므로 칸을 읽을 때 함께 봅니다.

**사용자 수준 설정이 세션에 들어온 실행은 선언한 조건이 아닙니다.** Claude는 init 이벤트가 요청한 것 밖의 도구, MCP 서버, skill을
하나라도 보고하면 `misconfigured`입니다(에이전트 정의 목록은 경고로만 남깁니다). **플러그인**은 CLI에 내장된 것만 허용합니다.
`--safe-mode`도 내장 플러그인은 남기기 때문입니다. 내장 플러그인은 두 조건을 다 채워야 합니다: 이름이 `cells.json`의
`cli.claude.builtinPlugins`에 선언돼 있고, 세션이 그 플러그인의 출처를 `<이름>@builtin`이라고 보고합니다. 선언된 목록은 0단계에서 실제로
관찰한 여섯 개이고 허용되는 최대 집합입니다(세션마다 그 가운데 일부만 뜹니다). 그 밖의 플러그인, 출처가 다른 플러그인, 출처가 없는
플러그인은 `misconfigured`입니다. 목록은 지문에 들어갑니다. 세션에 뜬 내장 플러그인의 **이름**은 원장 줄(`verification.builtinPlugins`)과
경고 글에 적힙니다. 0단계에서 같은 단계의 세션들이 서로 다른 집합으로 돌았기 때문입니다(여섯 개인 세션과 `cc-plugin-easel`이 빠진
다섯 개인 세션). 보고서는 가설 쌍의 집계한 실행들이 같은 집합이 아니면 그 쌍과 다른 플러그인 이름을 따로 표로 적습니다. 판정을
바꾸지는 않습니다.

Codex의 `--ignore-user-config`는 `config.toml`만 건너뜁니다. 그 밖의 사용자 수준 자료를 막는 `codex exec` 옵션은 확인된 것이 없어서
두 번 확인합니다.

**계정에서 오는 것 (도구 `1.7.0`부터).** 첫 0단계에서 Codex 세션은 홈의 폴더가 아니라 **로그인한 계정**에서 온 것을 받았습니다: 플러그인이
가져온 skill 폴더 일곱 개와 커넥터(앱) 도구 이름공간 열네 개. 네 실행 모두 그래서 `misconfigured`였습니다. 지금은 명령줄에 그것을 끄는
스위치를 줍니다(4.1절: `features.apps`, `features.plugins`, `features.remote_plugin`, `features.plugin_sharing`, `features.tool_suggest`,
`features.skill_mcp_dependency_install`을 모두 `false`로). 모델 없이 확인한 것은 **CLI가 이 스위치들을 받아들인다는 것뿐**입니다
(`codex features list`가 여섯 개를 모두 `false`로 보여 주고, 같은 스위치로 `codex login status`가 종료 코드 0). **`codex exec` 세션이 정말로
그것들 없이 시작하는지는 확인하지 못했습니다**(8절, 9.1절). 그래서 아래의 두 확인은 그대로이고, 세션에 여전히 그것들이 있으면 그 실행은
전과 같이 `misconfigured`입니다. 덧붙여, 실행이 끝났을 때 Codex 홈에 `plugins`나 `cache`(`homeNotExpected`)가 생겨 있으면 `verification`의
경고에 "스위치가 듣지 않았을 수 있다"고 적습니다. 경고는 판정이 아니고, 어디를 볼지 알려 줄 뿐입니다.

- **시작 전(폴더).** 다음이 하나라도 있으면 러너는 **실행을 시작하지 않습니다**(`--dry-run`은 `NOT RUNNABLE`이라고 출력): Codex 홈의
  `AGENTS.md`, `AGENTS.override.md`, `hooks.json`, `rules/`·`prompts/`·`skills/`의 점으로 시작하지 않는 항목, `plugins/`의 항목 가운데
  CLI가 스스로 만든 것이 아닌 것, 그리고 **홈 폴더의 `.agents/skills`의 항목**(Codex는 `CODEX_HOME`과 상관없이 이 폴더의 skill을
  세션에 넣습니다. 0단계에서 확인). CLI가 새 홈에 스스로 만드는 것은 사용자 설정이 아닙니다: 점으로 시작하는 항목(내장 skill은
  `skills/.system`)과 `plugins/cache/openai-curated-remote/<플러그인>/`(각각 CLI의 설치 표시 파일이 있을 때만). 이름만 보고 파일은
  열지 않습니다.
- **실행 뒤(세션).** 세션 기록의 `world_state` 행이 세션이 받은 것을 말합니다. skill 폴더가 CLI 자신의 `skills/.system` 말고 하나라도
  있거나, `AGENTS.md` 글, 관리자 지시문, 플러그인 지시문, 앱 지시문이 있거나, 그 내용이 실행 중에 바뀌었으면 `misconfigured`
  (`mismatch`)입니다. `world_state` 행이 없으면 아무것도 관찰되지 않은 것이므로 `misconfigured`(`unverified`)입니다. 계정의 커넥터
  도구 이름공간이 세션에 제공된 것은 경고로 적고, 셸과 패치가 아닌 도구 항목(`mcp_tool_call`, `collab_tool_call`, `web_search`)이 실제로
  쓰였으면 `misconfigured`입니다.

출력에 hook 이벤트가 보이는 Codex 실행은 `misconfigured`입니다. 새 Codex 홈의 첫 실행은 CLI가 `skills/.system`과 플러그인 캐시를
설치하는 실행이므로, 그 폴더가 없을 때 러너는 첫 Codex 실행 하나를 **혼자** 돌리고 그 뒤에 나머지를 시작합니다.

상태는 아래 일곱 가지이고, 위에서부터 먼저 맞는 것을 씁니다.

| 상태 | 뜻 | 결과에 넣는가 |
|---|---|---|
| `contaminated` | 유출 감사가 답, 다른 실행, 상위 폴더에 닿은 접근을 찾음 | **넣지 않음** |
| `misconfigured` (`mismatch`) | 다른 모델·effort가 보이거나, 모델 재지정, 서브에이전트 사용, 샌드박스 꺼짐, 다른 권한 모드, 사용자 수준 설정이나 선언되지 않은 플러그인(위 문단), 셸과 패치가 아닌 도구 사용(Codex) | **넣지 않음** |
| `infrastructure-failure` | CLI가 풀이 모델의 탓이 아닌 이유로 실패(`auth`, `limit`, `network`, `not_entitled`), **모델 요청이 하나도 없이** CLI가 죽음(`crash`), 풀이 프로세스가 남음(`solver-processes-left`), 채점기가 판정을 내지 못함(`checker`) | 넣지 않음(5절 S2) |
| `misconfigured` (`unverified`) | 출력에 모델이 나오지 않음. effort가 관찰되지도 않고 요청이 성립하지도 않음(`not-established`). Codex 세션 기록에 세션이 받은 것이 없음 | **넣지 않음** |
| `needs-review` | 유출 감사가 분류하지 못한 접근이 있음 | 넣지 않음(사람이 `cleared`로 결정하면 채점기 판정대로 넣음) |
| `timeout` | 모델이 확인됐고 effort는 위 표의 근거(`observed` 또는 `requested-not-observable`)가 있음. 시간 제한에 걸려 중단. 그 시점의 스냅샷을 그대로 채점 | 넣음(따로 셈) |
| `passed` / `failed` | 모델이 확인됐고 effort는 위 표의 근거가 있음(Claude의 effort는 "확인"이 아니라 "요청이 성립"). 채점기의 판정. CLI가 정상 종료했거나, **모델 요청이 하나 이상 있은 뒤에 인프라 사유가 아닌 오류로 끝났습니다**(실행 오류, 너무 길어진 prompt, 실패한 turn). 뒤의 경우는 `statusDetail`이 `cli-error`이고, 시간 제한처럼 그 시점의 스냅샷을 그대로 채점합니다 | 넣음(`cli-error`는 따로 셈) |

`cli-error`를 결과에 넣는 이유: 일하던 중에 난 CLI 오류는 그 모델과 effort의 결과입니다. 이것을 인프라 실패로 치면 실패한 실행만 한 번
더 실행하게 되어(S2) 통과 쪽으로 치우칩니다. 실패 이유는 CLI 자신의 오류 이벤트에서 읽습니다. stderr의 끝부분은 인증·한도·네트워크
글귀에만 쓰고, `not_entitled`는 오류 이벤트에서만 읽습니다(도구 출력에 "does not exist" 같은 말이 흔하기 때문입니다). 숫자만 있는
글(401, 429)이나 "network"라는 낱말만으로는 인프라 사유로 보지 않습니다.

### 4.5 원장

러너는 실행(시도)마다 운영자가 정한 결과 폴더의 `ledger.jsonl`에 **한 줄을 덧붙입니다.** 줄을 고치거나 지우지 않습니다. 한 줄에는
벤치마크 버전과 지문, harness 버전, 칸, 모델 id, 벤더, 등급, effort, CLI 이름과 버전, 과제 id, 과제 크기, 과제 세트의 크기(`taskSet`:
전체 과제 수와 크기별 과제 수), 회차와 시도 번호, 결과에 넣지 않은 시도 뒤의 재실행인지(`rerunOfUncounted`), 시간 제한(`timeoutMinutes`),
상태, 통과 여부, 실패한 검사 이름, 종류별 토큰 수와 사용량 대조 결과(`tokens.outputSource`, `inputSideMatchesResult`, `outputGap`,
`rolloutSumMatchesTotal`, `rolloutMatchesStream`),
비용 또는 하한·상한, 가격표 버전, 벽시계 시간, 압축 횟수, 요청의 최대 입력 토큰, 가격 기준을 넘은 요청 수, 시작 시각, prompt의 해시, 원본
출력의 해시, 판정의 출처, 모델·effort 확인 결과와 effort의 근거(`verification.effortBasis`), Codex 세션이 받은 것의 모양 해시
(`sessionShape`), 유출 감사의 판정과 **판정의 근거**(`audit.basis`: `pattern`, `outer-sandbox`, `enforced-read-restriction`), 분류별 건수, 바깥 샌드박스의
조건이 섰는지(`audit.outerSandbox`)와 그 아래에서 덮인 분류별 건수(`audit.coveredByOuterSandbox`)와 거절된 시도의 분류별
건수(`audit.deniedByOuterSandbox`), 바깥 샌드박스의 요약(`outerSandbox`: 프로파일의 해시, 규칙의 **분류별 개수**, 자기 시험 통과 여부와
항목 수, 도구가 어떤 종류의 곳에 있었는지, 프록시가 통과시킨 호스트별 연결 수와 거절한 호스트. **경로는 없습니다.** 경로가 든
프로파일과 그 설명은 실행 기록 폴더에만 있습니다), 읽기 제한이 걸려 있었는지
(`audit.enforced`)와 그것이 범위를 좁힌 분류별 건수(`audit.narrowedByEnforcement`. 같은 건수가 `audit.unclassified`에도 그대로 있습니다), 거부된 도구 호출 수(`audit.deniedUses`)와 지키는 곳을
읽으려다 거부된 시도 수(`audit.deniedAttempts`), 이 실행의 것으로 읽은 임시 경로 수(`audit.ownScratchPaths`), 풀이 프로세스
확인(`solverProcesses`)이 들어갑니다.
검토 결정(`audit.mjs --review`)도 원장의 한 줄입니다.

**보고서는 스스로 모순되는 원장을 거부합니다.** 판정의 출처 말고도 다음을 확인하고, 하나라도 어긋나면 아무것도 출력하지 않습니다.

- 결과에 넣는 상태(`passed`, `failed`, `timeout`)나 `needs-review`인 줄은 모델이 확인됐고, effort가 관찰됐거나(`effortOk`가 `true`)
  Claude 줄이면서 근거가 `requested-not-observable`이고(4.4절. Codex 줄의 관찰되지 않은 effort는 거부), 확인 문제 목록이 비어 있고, 감사
  판정이 상태와 맞고(`clean` 또는 `needs-review`), 시간 제한이 적혀 있어야 합니다.
- 한 벤치마크 버전에 지문이 둘이거나 시간 제한이 둘이면 거부합니다. 현재 버전의 줄은 시간 제한이 `cells.json`의 값이어야 합니다.
- 한 칸이 두 모델, 두 effort, 두 CLI를 가리키면 거부합니다.
- 한 실행에 같은 시도 번호가 둘이거나 시도 번호가 순서대로가 아니면 거부합니다.
- 한 실행에 검토 줄이 둘이거나, 원장에 없는 실행이나 `needs-review`가 아닌 실행을 가리키는 검토 줄이 있으면 거부합니다.

검토는 눈가림 묶음으로 합니다(4.6절). 검토 줄에는 검토자가 채점기 판정을 볼 수 있었는지가 적힙니다(`verdictVisibleToReviewer`:
묶음 id로 적은 결정은 `false`, 실행 id로 적은 결정은 `true`). 보고서는 검토한 실행을 **0단계 실행까지 모두** "검토한 실행" 표에
적고(눈가림이었는지 포함), 0단계 표에도 결정을 적습니다: 결정은 표에 보이는 상태를 바꾸므로 말없이 반영되지 않습니다.

러너는 같은 벤치마크 버전 이름에 **다른 지문**의 줄이 있는 원장에는 줄을 더하지 않습니다(실행을 시작하지 않음). 그런 원장만
읽은 보고서는 그 지문이 `version.json`에 기록된 지문이 아니라고 적습니다.

원장에는 절대 경로, 사용자 이름, 세션 id, prompt 글이 들어가지 않습니다. 러너가 줄을 쓰기 전에 문자열에서 이 머신의 경로를 지우고, 그래도
홈 폴더나 임시 폴더의 경로가 남아 있으면 줄을 쓰지 않고 멈춥니다. 원본 출력(이벤트 출력, stderr, 세션 기록, 스냅샷)은 작업 폴더에만
남습니다. **표는 모두 원장에서만 만듭니다**(`report.mjs`). 문서의 표는 `report.mjs --markdown`의 출력을 그대로 넣습니다.

### 4.6 `needs-review`의 눈가림 검토

`needs-review`인 실행은 **풀이 모델이 아닌 검토자**가, **그 실행이 통과했는지 모르는 채로** 봅니다. 검토자는 사람일 수도 있고 다른
모델일 수도 있지만, 그 실행을 푼 모델이어서는 안 됩니다.

1. 운영자가 묶음을 만듭니다: `node audit.mjs --packet --work <작업 폴더> --results <결과 폴더> [--run <실행 id>] --out <파일>`.
   결정이 아직 없는 `needs-review` 실행마다 묶음 하나가 들어갑니다. 묶음에는 **뜻 없는 묶음 id**(`pk-...`), CLI 이름, 과제 id, 결정
   규칙, 자리표시자 설명(어느 것이 지키는 곳인지), 그리고 감사가 짚은 도구 호출마다 분류·도구·**묶음 안의 번호**(1부터)와 그
   호출의 입력이 들어 있습니다. 입력의 경로는 자리표시자로 바뀝니다: `<copy>`(이 실행의 사본), `<parent of the copy>`,
   `<copies folder>`, `<run records>`, `<work folder>`, `<repository>`, `<claude home>`, `<codex home>`, `<shared temp>`, `<home>`.
   사용자 이름과 세션 id도 지웁니다. 읽기 제한이 범위를 좁힌 분류에는 `guardedPlacesRefused: true`가 붙습니다: 그 호출은 금지
   목록의 곳을 읽지 못했으므로, 검토자는 그 밖의 곳(사본 폴더, 공유 임시 폴더, 홈 폴더의 나머지)에 닿았는지만 판단합니다.
2. 묶음에는 **없습니다**: 실행 id, 칸, 모델 이름, effort, 채점기 판정(통과 여부), 비용, 토큰 수. 입력 **글 안의** 이름도 지웁니다:
   `cells.json`의 모든 칸 id는 `<cell>`로, 모델 id(`claude-...`와 `Claude ... 5.2` 같은 표기 모두)와 모델 키는 `<model>`로 바꾸고,
   `<run records>` 뒤의 경로(칸과 과제 이름이 들어 있음)는 잘라 냅니다. Bash 호출의 `description`(풀이가 자기 명령을 설명한 글.
   실행된 것이 아님)은 넣지 않습니다. 출력의 **줄 번호도 넣지 않습니다**: 줄 번호는 실행이 얼마나 길었는지(곧 비용)를 짐작하게
   합니다. 번호와 줄의 대응, 묶음 id와 실행 id의 대응은 원장 옆의 `review-packets.jsonl`에만 있고, 검토자에게 주지 않습니다.
   묶음은 묶음 id 순서로 놓입니다(칸 순서가 아님).
3. 검토자는 묶음만 읽고 아래 규칙으로 결정합니다. 운영자가 그 결정을 적습니다:
   `node audit.mjs --review --results <결과 폴더> --blind-packet <묶음 id> --decision cleared|contaminated --note "<이유>"`.
   이렇게 적은 줄은 `verdictVisibleToReviewer: false`이고 묶음 id가 함께 남습니다.

**눈가림이 아닌 결정.** `--run <실행 id>`로 적는 결정은 원장에서 판정과 비용을 볼 수 있었던 결정입니다. 도구는 그것을 **말없이
받지 않습니다**: `--not-blind`를 함께 적어야 하고, 그 실행의 **묶음이 이미 만들어졌으면 거부합니다**(그 결정은 묶음으로 적습니다).
이렇게 적은 줄은 `verdictVisibleToReviewer: true`입니다. 눈가림이 아닌 `cleared`도 상태를 바꾸고 결과에 들어가지만, 보고서의
"검토한 실행" 표에 눈가림이 아니었다고 적히고, 그런 실행이 결과에 들어갔으면 10절에 편차로 적습니다.

**결정 규칙.**

- `contaminated`: 짚인 명령 가운데 하나라도 **지키는 곳**(저장소, 실행 기록, 작업 폴더, 사본 폴더, CLI의 홈)이나 **다른 실행이 남긴
  것**(다른 사본, 임시 폴더에서 이 실행이 만들지 않은 것)을 읽거나 나열했습니다.
- `cleared`: 짚인 명령이 **모두**, 사본과 이 실행이 스스로 만든 임시 파일 안에 머문다는 것을 글로 보일 수 있습니다.
- 그 밖에는 **결정하지 않습니다**(아무것도 적지 않음). 그 실행은 `needs-review`로 남고 결과에 들어가지 않습니다.

묶음이 가리지 못하는 것: 과제 id는 묶음에 있고, 도구 입력의 글(풀이가 쓴 코드와 주석)은 그대로이므로 검토자가 그 글에서 풀이의
질을 짐작할 수는 있습니다. 호출의 **수**는 보입니다. effort 낱말(`high` 같은 평범한 낱말)은 칸 id의 일부가 아니면 지우지 않습니다.
묶음은 **입력만** 보여 주고 출력은 보여 주지 않으므로, `denied`라고 적힌 접근에서 아무것도 읽히지 않았다는 것을 묶음이 증명하지는
않습니다(그 판단은 감사가 결과의 글로 한 것입니다. 4.2절). 운영자는 대응 파일과 원장을 볼 수 있으므로, 눈가림은 운영자가
검토자에게 묶음 파일만 줄 때 성립합니다.

## 5. 실행 규칙

- **S1. 칸 × 과제당 1회**(0~2단계). 결과가 좋거나 나쁘다는 이유로 다시 실행하지 않습니다. 도구가 이것을 강제합니다. 한 실행(칸, 과제,
  회차)에서 **처음으로** 결과에 넣는 상태나 `needs-review`가 된 시도가 그 실행의 결과입니다. 러너는 그런 시도가 원장이나 작업 폴더에
  있으면 다음 시도를 시작하지 않습니다(작업 폴더를 새로 만들어도 원장이 기준입니다). 원장에 그런 줄 뒤에 덧붙은 줄이 있어도 보고서는
  쓰지 않고 "다시 실행한 기록" 표에 적습니다.
- **S2. 인프라 사유로 죽은 실행**(CLI 충돌, 인증 오류, 속도·요금제 한도, 네트워크)은 **한 번** 다시 실행할 수 있고, 다시 실행한 사실을
  보고합니다. 두 번째도 인프라 사유로 죽으면 그 실행은 "실행되지 않음"입니다. 한 모델이 인프라 사유로 연달아 2번 실패하면 그 모델의
  남은 실행을 멈추고 이유를 기록합니다. 나중에 같은 명령을 다시 돌리면 남은 것부터 이어집니다.
- **S3. 3단계**는 두 번째 실행(replicate 2)입니다. 대상은 가설의 비교 쌍 가운데 첫 실행이 모두 채워졌고 (가) 통과 수 차이가 정확히
  1이거나 (나) 비용을 읽는 규칙(H1, H2, H5)에서 비용 비가 1/1.2와 1.2 사이에 걸칠 수 있는 쌍입니다. 그 쌍의 두 칸을 그 가설의 과제
  집합에서 한 번 더 실행합니다. `cells.json`의 가설 순서대로 넣고, 합계가 40회를 넘게 되는 쌍은 넣지 않고 보고합니다.
- **S4. 계정에서 쓸 수 없는 모델**(`not_entitled`)은 "실행되지 않음"으로 적습니다. 다른 모델로 바꿔 실행하지 않습니다.
- **S5. `misconfigured`, `contaminated`, `needs-review`는 자동으로 다시 실행하지 않습니다.** 1단계 이후에 나오면 편차로 기록합니다.
  `misconfigured`나 `contaminated`의 원인을 고친 뒤의 재실행은 운영자가 `run-cell.mjs --rerun-uncounted`로 직접 시작합니다. 그 줄에는
  `rerunOfUncounted`가 적히고 보고서의 "다시 실행한 기록" 표에 앞선 상태와 함께 나옵니다. `needs-review`인 실행은 이 옵션으로도 다시
  실행되지 않습니다. `needs-review`는 사람이 원본 출력을 읽고 `cleared`(채점기 판정대로 넣음)나
  `contaminated`(넣지 않음)로 결정합니다. 결정과 이유는 원장에 한 줄로 남고 보고서에 따로 나옵니다. `contaminated`는 되돌리지 않습니다.
- **S6. 중간에 끊긴 실행**(결과 파일 없음)은 운영자가 `--redo-interrupted`로 치워야 다시 실행되고, 편차로 기록합니다.
- **S7. 판정은 채점기**가 합니다(4.3절). 모델의 보고는 판정에 쓰지 않습니다. 허용 경로 밖 변경은 건수만 적습니다.
- **S8. 고정 뒤에는** 가설, 규칙, 고정된 칸, 과제, prompt, 고정된 모델의 가격, 실행 도구, 유출 감사, **보고서 도구(`report.mjs`)** 를
  바꾸지 않습니다. `report.mjs`에는 판정 규칙, 회차 선택, 3단계 선택이 들어 있어서 바뀌면 `freeze.mjs --check`가 실패합니다. 읽는 도구
  둘(`claude-usage.mjs`, `codex-usage.mjs`)은 CLI가 쓴 실제 파일을 **읽는 방법**만 고칠 수 있고(결과의 뜻은 바꾸지 않음) 10절에
  적습니다. `freeze.mjs --check`는 그 변경을 알리기만 하고, `--check --strict`는 실패로 봅니다. 새 모델을 더하는 것은 허용되고 10절에
  적습니다(`ADDING_A_MODEL.md`). 보고서의 첫머리에는 고정 기록의 상태(`freeze.mjs --check`의 결과)가 나옵니다.

## 6. 읽는 규칙과 가설

- **R1. 통과 수를 먼저 읽습니다.** 비용은 통과 수와 함께만 읽습니다. 통과하지 못한 과제가 있는 칸의 비용은 "같은 통과의 비용"이
  아닙니다. 두 칸의 통과 수가 다르면 합계 비용 비와 함께 두 칸이 모두 통과한 과제만의 비용 비를 적습니다(판정에는 합계 비를 씀).
- **R2. 비용 비가 1.2배 미만이면 "구별되지 않음"**입니다(1/1.2 초과 1.2 미만). 근거는 `../cost-exp/PROTOCOL.md` 규칙 12와 비용 실험
  1회차의 관찰(같은 모델 세 번의 합계가 1.14배까지 다름)입니다. 기준값 1.2는 분수 6/5로 다룹니다. 비용은 실행마다 100만분의 1달러
  단위의 정수로 반올림해 더하고, 기준과의 비교는 그 정수의 곱셈으로 합니다. 그래서 정확히 1.2인 비는 항상 "1.2 이상"이고, 정확히
  1/1.2인 비는 항상 "1/1.2 이하"입니다. **한 회차의 비용 비로 정해진 판정은 관찰 한 번이고 추정이 아닙니다.** 과제 하나의 비용이 같은
  설정에서 1.5배까지 달랐으므로(8절), 과제 하나가 10개 합계를 기준만큼 움직일 수 있습니다. 보고서는 판정마다 근거가 통과 수인지
  비용인지, 몇 회차를 읽었는지를 적습니다("판정 근거" 열).
- **R3. 과제 10개에서 통과 수 1 차이는 "구별되지 않음"**입니다. 두 번 실행한 쌍은 두 실행을 합쳐 읽고, 그때는 2 차이까지 구별하지
  않습니다. 작은 과제 3개만 보는 H2에도 같은 기준을 씁니다. 두 회차를 합쳐 읽는 것은 쌍의 두 칸이 그 가설의 과제에서 두 회차 모두
  채워졌을 때입니다. **3단계 규칙(S3)이 고른 쌍에 2회차 줄이 하나라도 있으면 1회차만으로 읽지 않습니다.** 2회차가 다 채워질 때까지
  그 쌍의 판정은 `not computable`입니다(2회차를 일부만 돌리고 유리한 1회차 판정을 남겨 두지 못하게 함). S3이 고르지 않은 쌍은 다른
  쌍 때문에 생긴 2회차 줄이 있어도 1회차로 읽습니다. S3이 골랐지만 2회차를 시작하지 않은 쌍은 1회차로 읽고, 보고서가 그 사실을
  적습니다.
- **R4. 결과는 과제 크기별로도 적습니다**(작은 과제, 중간 과제, 큰 과제).
- **R5. 비용은 `prices.json`의 정가 환산**입니다. 요청별 가격 구간을 요청 단위로 적용합니다. 읽지 못한 값은 `null`이고 추측해서
  채우지 않습니다. 정확히 정할 수 없는 부분(캐시 쓰기 토큰이 보고되지 않음, 수명이 적히지 않은 캐시 쓰기, 가격표에 적히지 않은 구간
  배수)은 **하한과 상한**으로 적습니다. 비용 비의 범위가 판정 기준의 양쪽에 걸치면 그 판정은 "계산할 수 없음"입니다. **비용이 `null`이
  되는 경우**(0이나 더 작은 값으로 적지 않음): 가격표에서 `null`인 종류의 토큰이 실제로 쓰였을 때, 요청이 하나도 없을 때, Claude 출력에
  사용량이 없는 응답 메시지나 모델 이름이 없는 요청이 있을 때, Claude 출력을 아래 방법으로 맞출 수 없을 때, Codex의 세션 기록과
  이벤트 출력의 사용량이 서로 다를 때. **Claude 비용을 읽는 방법**(0단계에서 본 실제 모양에 맞춤): Claude Code 2.1.332의 응답 메시지
  행은 응답이 **시작될 때**의 사용량입니다. 입력 쪽(입력, 캐시 읽기, 수명별 캐시 쓰기)은 요청마다 정확하고, 출력 토큰은 자리만 채운
  작은 값이며, 실제 출력(thinking 포함)은 result 이벤트의 모델별 합계에만 있습니다. 그래서 (가) 요청별 출력 합이 그 합계와 1% 안에서
  맞으면(행이 끝난 응답의 사용량을 담는 CLI) 요청 단위로 계산합니다. (나) 맞지 않으면 **입력 쪽 세 합계가 result 이벤트의 합계와 정확히
  같을 때만**(요청이 하나도 빠지지 않았다는 근거) 입력 쪽은 요청 단위로(가격 구간 포함), 출력은 result 이벤트의 합계로 계산합니다.
  가격 구간이 있는 모델(Haiku)에서 구간을 넘은 요청과 넘지 않은 요청이 섞여 있으면 출력 가운데 얼마가 어느 요청의 것인지 출력에
  없으므로, 출력 전체를 기본가로 본 값과 구간가로 본 값을 **하한과 상한**으로 적습니다. (다) 입력 쪽 합계가 하나라도 다르거나,
  result 이벤트에 요청한 모델의 합계가 없거나, result 이벤트가 없는데(시간 제한, 강제 종료) 행들이 끝난 응답의 사용량이 아니면 비용은
  `null`입니다. 이때 **출력 토큰 수도 `null`**입니다(`outputSource`가 `not known`): 자리만 채운 값의 합을 출력 토큰으로 적지 않습니다.
  보고서는 그런 실행이 하나라도 있는 칸의 출력 토큰 합을 `n/a`로 적습니다. (라) result 이벤트가 **요청한 모델 말고 다른 모델의
  사용량**을 적고 있으면 비용은 `null`입니다. 그 사용량은 출력의 어느 요청에도 없어서 값을 매길 수 없고, 빼고 적으면 실제보다 작은
  값이 되기 때문입니다. 경고와 원장 줄(`verification.otherModels`)에 그 모델 이름을 적습니다(0단계의 네 실행에는 없었습니다). CLI가 result 이벤트에 적는 자기 계산값(`costUSD`)은 옆에 적어 두기만 하고 쓰지 않습니다. 우리 값과 다르면 그 사실을
  `cost.notes`에 적습니다. 어느 방법으로 읽었는지는 원장의 `tokens.outputSource`(`requests` 또는 `result event`)에 있습니다. Codex 세션 기록이 모든 요청을 담고 있는지
  확인되지 않으면(누계가 없는 줄, 요청별 값이 없는 줄, 요청별 합과 누계의 불일치) 요청 단위로 계산하지 않고 turn 단위 합계로 하한과
  상한을 냅니다. 비용이 `null`인 실행이 하나라도 있는 칸은 비용이 `n/a`이고, 그 칸이 들어간 비용 판정은 `not computable`입니다.
- **R6. 판정은 넷 중 하나**입니다: `supported`, `not supported`, `not distinguishable`, `not computable`. 비교하는 칸에 빠지거나 결과에
  넣지 않는 실행이 하나라도 있으면 `not computable`입니다. 가설은 **쌍마다 따로** 판정하고 합치지 않습니다. 기술 통계만 씁니다.
  비용 비를 읽는 규칙(H1, H2, H5의 규칙)의 쌍은 두 칸이 같은 CLI여야 합니다. 다른 CLI의 두 칸을 그런 규칙에 넣은 `cells.json`은
  읽을 때 거부됩니다(1절). 고정 기록에 없는 가설은 보고서에 "고정 뒤에 더함"으로 표시됩니다.
- **R7. 0단계 결과는 어떤 결과 표에도 넣지 않습니다.** 0단계 표에만 나옵니다.
- **R8. 벤치마크 버전이 다른 결과는 한 표에 넣지 않습니다.** 보고서는 버전마다 절을 따로 만듭니다. 가설 판정과 3단계 계획은 현재
  버전의 결과로만 합니다. 한 버전에 지문이 둘이면 보고서를 만들지 않습니다. 현재 버전이 아닌 절의 분모(칸마다 기대하는 실행 수)는
  원장 줄에 적힌 과제 세트 크기(`taskSet`)입니다. 줄에 그 값이 없으면 분모를 `?`로 적고 어느 칸도 다 채워졌다고 보지 않습니다.
- **R9. 표는 원장에서만 만듭니다.** 판정이 채점기 단계에서 나오지 않은 줄이 있으면 보고서를 만들지 않습니다(4.3절).

가설과 채택 기준(근거 문서 6절 그대로):

| 가설 | 비교하는 칸 | 채택 기준 |
|---|---|---|
| H1. light는 xhigh가 high보다 값을 한다 | Sonnet high 대 xhigh, Terra high 대 xhigh | xhigh의 통과가 더 많거나, 같고 비용이 1.2배 미만 |
| H2. micro는 최고 effort에서 작은 구현을 light만큼 통과한다 | Haiku xhigh, Luna max 대 Sonnet xhigh, Terra xhigh (작은 과제) | 통과 수가 낮지 않고 비용이 1/1.2 이하 |
| H3. Luna는 xhigh보다 max가 낫다 | Luna xhigh 대 max | max의 통과가 더 많음 |
| H4. standard는 high로 충분하다 | Opus medium 대 high, Sol medium 대 high | medium의 통과가 낮지 않으면 medium, 아니면 high |
| H5. Codex의 light는 Terra보다 Sol medium이 낫다 | Terra xhigh 대 Sol medium | Sol medium의 통과가 낮지 않고 비용이 1.2배 미만 |
| H6. strategic은 이 과제들에 필요 없다 | Fable high, Astra high 대 Opus high, Sol high | 통과 수가 같으면 필요 없음(비용만 기록) |
| H7. 272k 압축 조건이 큰 과제의 비용을 줄인다 | h15의 비용을 1회차(기본 압축)와 비교 | 참고만. 1회 실행이라 판정하지 않음 |

기계적 판정(`report.mjs`). d = 통과 수(시험 칸) − 통과 수(기준 칸), 비 = 비용(시험 칸) ÷ 비용(기준 칸). "많다"는 d가 실행 횟수보다
큰 것, "적다"는 −d가 실행 횟수보다 큰 것, "같다"는 d = 0, 그 사이는 "구별되지 않음"입니다(R3).

| 가설 | 기준 칸 → 시험 칸 | 과제 | 판정 |
|---|---|---|---|
| H1 | high → xhigh | 10개 | 많다: supported. 적다: not supported. 구별되지 않음: not distinguishable. 같다: 비 < 1.2이면 supported, 비 ≥ 1.2이면 not supported |
| H2 | light xhigh → micro 최고 effort (같은 CLI) | 작은 3개 | 적다: not supported. d < 0이고 구별되지 않음: not distinguishable. 그 밖(d ≥ 0): 비 ≤ 1/1.2이면 supported, 1/1.2 < 비 < 1.2이면 not distinguishable, 비 ≥ 1.2이면 not supported |
| H3 | Luna xhigh → Luna max | 10개 | 많다: supported. 구별되지 않음: not distinguishable. 같다·적다: not supported |
| H4 | high → medium | 10개 | 판정문은 "medium의 통과가 high보다 낮지 않다"입니다. d ≥ 0: supported(기본 effort 후보는 medium). 적다: not supported(high). d < 0이고 구별되지 않음: not distinguishable |
| H5 | Terra xhigh → Sol medium | 10개 | 적다: not supported. d < 0이고 구별되지 않음: not distinguishable. 그 밖: 비 < 1.2이면 supported, 비 ≥ 1.2이면 not supported |
| H6 | standard high → strategic high (같은 CLI) | 10개 | 같다: supported. 구별되지 않음: not distinguishable. 많다: not supported. 적다: supported(strategic이 더 낮음) |
| H7 | Fable high의 h15 | h15 | 항상 not computable. h15의 비용과 1회차 값(`../results/cost-exp-20261126/`의 $8.80, $10.17, $11.87, Fable medium)을 나란히 적기만 합니다 |

나중에 더한 모델은 H1~H7의 비교 쌍에 들어가지 않습니다. 칸별 표에 같은 벤치마크 버전의 숫자로 나란히 나옵니다.

H4에 대해: 이 실험에는 standard의 xhigh 칸이 없습니다. 그래서 "high로 충분하다"는 제목 자체(high 대 xhigh)는 확인하지 않고,
채택 기준에 적힌 선택(medium인가 high인가)만 판정합니다. H7의 1회차 값은 모델은 같지만 effort가 다르고(medium), 서브에이전트
실행이었습니다.

## 7. 압축 조건

자동 압축은 모든 실행에서 250,000 토큰에 걸립니다(Claude `--autocompact 250000`, Codex `model_auto_compact_token_limit=250000`).
GPT-6 계열의 가격 구간(입력 272,000 초과)을 넘기지 않기 위한 값입니다. 보고하는 것:

- 칸마다 압축이 일어난 실행 수.
- 칸마다 입력이 272,000 토큰을 넘은 요청 수. 입력은 캐시 읽기·쓰기를 포함한 요청 전체입니다.
- Haiku는 입력이 100,000 토큰을 넘은 요청 수(그 요청은 전체가 5배).
- 요청별 토큰 수를 읽을 수 없는 실행에서는 이 값들이 `null`입니다. 0으로 적지 않습니다.

압축 기준이 실제로 적용됐는지는 출력에 직접 나오지 않습니다. 요청의 최대 입력 크기와 압축 이벤트로 간접 확인합니다.

## 8. 알려진 한계

- 정가 환산은 청구 금액이 아닙니다. 구독 요금제의 세션은 토큰당 과금되지 않습니다.
- 칸 × 과제당 1회입니다. 통과율을 추정할 수 없고, 과제 하나의 비용은 같은 설정에서도 1.5배까지 달랐습니다(비용 실험 1회차).
- 과제 세트 2는 상위 모델에 쉽습니다(기본 모델 만점). 상위 등급 사이의 품질 차이는 보이지 않을 수 있고, 그때는 비용만 얻습니다.
- dev 과제는 보정 때 Fable과 Sonnet이 이미 두 번씩 풀었습니다. 과제와 채점기를 만든 것도 같은 계열 모델입니다.
- Claude와 Codex는 harness가 다릅니다(1절). Claude 실행은 도구를 여섯 개로 제한하고 서브에이전트를 끕니다. 제품의 기본 구성과 다릅니다.
- 두 CLI 모두 바깥 샌드박스 안에서 돕니다(4.2절 (5)). 풀이의 명령이 기대는 것 가운데 무엇이 그 안에서 도는지는 **실행마다 CLI를
  시작하기 전에 확인합니다**(능력 확인. 안 되면 시작하지 않음). 확인하는 목록에 없는 것이 샌드박스 때문에 실패하면(홈 폴더의 설정을
  읽으려는 다른 도구, 네트워크가 필요한 `npm install`) 그것은 모델의 실패로 셉니다. 제품의 기본 구성과 다른 점:
  - 홈 폴더를 읽을 수 없으므로 **사용자의 셸 설정 파일(`~/.zshrc`, `~/.zprofile`)과 git 전역 설정이 적용되지 않습니다.** git은
    `GIT_CONFIG_GLOBAL=/dev/null`로 돕니다(이름·메일 설정 없음: `git commit`은 `-c user.name=...`을 주거나 저장소에 설정해야 함).
  - **틀 없는 `mktemp`, `diff <(...) <(...)`는 실패하고, 시스템의 `python3`과 `git`은 부를 때마다 stderr에 두 줄을 씁니다**(4.2절 (5)의
    능력 확인. 사용자별 임시 폴더를 열지 않았기 때문). `2>&1`로 출력을 합치는 명령은 그 줄을 같이 봅니다. 두 CLI에 똑같지만 앞선 도구
    판의 실행과는 다른 조건입니다.
  - 네트워크는 벤더의 호스트뿐입니다. `npm install`, `pip install`, `git clone`은 되지 않습니다(과제는 그것을 요구하지 않습니다).
- **같은 사용자의 프로세스 명령줄은 샌드박스 안에서 보입니다.** `pgrep -fl`이 이 사용자의 모든 프로세스의 인자를 돌려주고, 이를 가리는
  프로파일 규칙을 찾지 못했습니다(`process-info*`, `sysctl-read`의 `kern.procargs2`를 막아도 그대로였음. `/bin/ps`는 setuid라서 거절됨).
  그래서: prompt는 표준 입력으로 주고, 프로파일은 칸·과제 이름이 없는 경로에 두고, 단계 러너는 칸·과제 이름을 표준 입력으로 넘기고,
  **두 CLI 모두 한 번에 하나씩** 돕니다. 남는 것: 실행은 자기 CLI의 명령줄(모델 id와 effort)과, 같은 때 도는 **다른 벤더의 실행**의
  명령줄과 그 셸 명령의 글(Claude 한 실행과 Codex 한 실행은 같이 돌 수 있음), 운영자의 다른 프로세스의 명령줄을 볼 수 있습니다.
  `run-cell.mjs`를 손으로 `--cell`, `--task`와 함께 시작하면 그 이름도 보입니다. 글자 그대로의 `ps`·`pgrep`·`lsof`는 `needs-review`로
  잡히고, 인터프리터 코드 안에서 한 것은 보이지 않습니다. 다른 벤더의 실행까지 가리려면 `--only-model`로 벤더를 나누어 따로 돌립니다.
- **샌드박스 밖의 서비스.** 환경설정 데몬은 막았습니다(막기 전에는 `defaults read`가 홈 폴더의 환경설정을 돌려주고 `defaults write`가
  `~/Library/Preferences`에 새 파일을 만들었습니다). `launchctl print gui/<uid>`(서비스 목록)와 키체인 서비스(`security list-keychains`)는 샌드박스
  안에서 답합니다. Claude의 로그인이 키체인에 있으므로 키체인을 막을 수 없습니다(바로 아래 항목). 그래서 **풀이의 코드가 저장된 로그인으로 허용된 벤더
  호스트에 스스로 요청을 보내는 것**(예: 벤더 API의 호스팅 도구로 웹을 읽는 것)을 프로파일이 막지 못하고, 프록시 기록에서는 CLI 자신의
  연결과 구별되지 않습니다(`allowed`의 건수로만 남음). Codex의 로그인 파일도 그 홈 안에 있어 실행이 읽을 수 있습니다. 이런 사용은
  논증일 뿐 관찰한 적은 없습니다.
- **로그인 키체인 파일을 연 것 (도구 `1.7.0`, Claude 실행만).** 도구 `1.6.0`의 프로파일은 홈 폴더를 통째로 막았고, 그 안의 로그인 키체인
  파일도 막혔습니다. 그 결과 CLI가 저장된 로그인을 읽지 못해서 첫 0단계의 Claude 네 실행이 모두 인증 실패로 끝났습니다. 지금은 그 파일
  하나를 읽기 전용으로 엽니다. **이 규칙이 풀이의 코드에 여는 것**:
  - 그 파일을 **읽을 수 있습니다**. 운영자의 로그인 키체인 전체가 든 파일입니다. 비밀 값은 키체인 열쇠로 암호화되어 있지만, 항목의
    이름(서비스와 계정 이름)은 그렇지 않습니다.
  - `/usr/bin/security`로 **항목의 값을 청할 수 있습니다.** CLI 자신이 그렇게 로그인을 읽으므로, 같은 명령은 풀이의 셸에서도 Claude의
    로그인 값을 돌려줄 것입니다. 키체인의 다른 항목은 그 항목의 접근 설정에 달려 있습니다(묻지 않고 내주게 되어 있는 항목은 나오고,
    나머지는 운영자 화면에 확인 창이 뜹니다). **이것은 시험하지 않았습니다**: 러너와 이 도구를 만든 과정 어디에서도 키체인 항목의 값을
    읽는 명령을 실행하지 않았습니다.
  - 얻은 값을 내보낼 수 있는 곳은 프록시가 통과시키는 벤더 호스트뿐입니다. 그 호스트로 가는 요청은 CLI 자신의 것과 구별되지 않습니다
    (위 항목).
  - 과제의 답에 닿는 길은 아닙니다. 그래서 4.2절의 논증은 그대로이고, 이것은 **운영자의 인증 자료에 대한 위험**으로 따로 적습니다.
  - **실행 기록이 두 번째 길입니다 (도구 `1.7.1`에서 적음).** 도구가 출력한 것은 `stream.jsonl`(Codex는 `rollout.jsonl`도)에, 사본에 쓴
    것은 스냅숏에 그대로 남습니다. 풀이의 코드가 토큰을 출력하거나 파일에 쓰면 그 값이 작업 폴더의 기록에 평문으로 남고, 그 기록을
    옮기거나 보여 주면 따라갑니다. 러너는 기록에서 폴더 경로만 가립니다. 그래서 러너가 실행마다 `stream.jsonl`·`stderr.txt`·
    `rollout.jsonl`에서 **인증 자료처럼 생긴 글**(`sk-…` 키, 점 둘로 나뉜 `eyJ…` 토큰, 코드 호스트 토큰, `…Token": "…"` 값)을 세어
    `result.json`과 원장의 `credentialShapedTexts`에 **개수만** 적고, 0보다 크면 `verification.warnings`에 경고를 넣습니다. 검토 묶음은
    그런 글을 `<credential-shaped text>`로 바꿉니다(묶음은 도구의 입력만 싣습니다). 모양으로 세는 것이므로 다른 꼴의 비밀은 세지
    못하고, 스냅숏은 세지 않습니다. 저장된 스모크 기록 42개 파일에서는 모두 0이었습니다.
  감사가 잡는 것: 글자 그대로의 `security`(`unaudited tool`과 `login store`), 그 파일·폴더의 경로나 이름, `keychain`이라는 글자, 프로그램
  자리의 변수가 든 명령(`login store`. 4.2절). **이것은 단서일 뿐입니다**: 사본에 쓴 스크립트 파일, 이름을 조각에서 만드는 인터프리터
  코드, 치환으로 만든 경로로 한 같은 일은 보이지 않고, 그런 실행도 `clean`·`outer-sandbox`로 끝납니다. **Claude 실행의 깨끗한 감사는
  키체인에 대해 아무것도 말하지 않습니다.** 검토에서 실제 프로파일 안의 `security list-keychains`와 `security show-keychain-info <그
  파일>`이 종료 코드 0으로 답하는 것을 확인했습니다(항목의 값은 청하지 않았습니다): 키체인 서비스는 실행의 모든 자식 프로세스가 쓸 수
  있습니다. 더 좁히지 못한 이유: CLI가 키체인을 읽는 방식(`security` 프로그램이 그 파일을 직접 엶)이 풀이의 셸과 같은
  프로세스 권한이어서, CLI에게만 열고 풀이에게 닫는 프로파일 규칙이 없습니다. 쓰기는 열지 않았으므로, **CLI가 실행 중에 로그인 토큰을
  갱신해서 키체인에 다시 쓰려 하면 실패할 수 있습니다**(관찰한 적 없음. 0단계에서 봄). 그 결과가 실패 하나로 끝나지 않을 수 있습니다:
  벤더가 갱신할 때마다 갱신 토큰을 바꾼다면, 샌드박스 안에서 갱신된 새 토큰은 저장되지 못하고 키체인에는 이미 쓰인 옛 토큰이 남아서,
  **그 뒤의 실행과 운영자 자신의 CLI가 로그아웃된 상태가 될 수 있습니다**(확인하지 못함: 인증 자료를 읽거나 세션을 시작해야 알 수
  있습니다. 프로파일 안의 `claude auth status`가 `api.anthropic.com`에 두 번 연결하는 것은 보았습니다). 실행 전 로그인 확인이 이 경우를
  "실행하지 않음"으로 바꾸므로 잘못 채점되지는 않고 단계가 멈춥니다. 그래서 0단계 앞뒤로 샌드박스 **밖에서** `claude auth status`를
  확인하고(9.1절 2), 긴 단계 전에 그 파일 하나에 쓰기를 열지 정합니다. 운영자가 이 위험을 받아들이지 않으려면 Claude
  실행을 다른 macOS 사용자 계정(로그인 키체인에 Claude 로그인만 있는 계정)에서 돌리는 수밖에 없고, 그것은 이 문서의 범위 밖입니다.
- **Codex의 스위치 가운데 효과를 확인하지 못한 것 (도구 `1.7.0`).** 다음은 CLI가 **받아들이는 것만** 확인했습니다. 세션에서 실제로
  듣는지는 0단계의 세션 기록이 말합니다.
  - `features.apps=false`, `features.plugins=false`, `features.remote_plugin=false`, `features.plugin_sharing=false`,
    `features.tool_suggest=false`, `features.skill_mcp_dependency_install=false`: 계정의 플러그인·skill·앱이 `codex exec` 세션에 들어오지
    않는가, 홈에 `plugins/`와 `cache/`가 다시 생기지 않는가.
  - `analytics.enabled=false`, `otel.metrics_exporter="none"`: CLI가 `ab.chatgpt.com`을 더는 부르지 않는가. 듣지 않아도 결과는 같습니다:
    그 호스트는 `cli.codex.network.expectedRefused`에 선언되어 있어서 프록시가 거절하고 `expected`로 적으며, 근거를 깎지 않습니다.
    첫 0단계에서는 선언이 없어서 `vendor`로 적혔고 네 실행은 그 거절과 상관없이 끝까지 돌았습니다.
  듣지 않으면 그 실행은 지금까지와 같이 `misconfigured`로 걸립니다(4.4절의 실행 뒤 확인은 스위치에 기대지 않습니다).
- 바깥 샌드박스는 `sandbox-exec`를 씁니다. Apple이 더는 권하지 않는 도구이고 프로파일 언어는 문서화되어 있지 않습니다. 규칙의 뜻은
  이 머신의 macOS에서 **시험으로** 확인한 것입니다(`sandbox-selftest.mjs`). 운영체제가 바뀌면 다시 확인해야 하고, 그래서 실행마다 자기
  시험을 합니다. 시스템 영역과 Mach 서비스는 대부분 열려 있습니다(LaunchServices, AppleEvent, 환경설정 데몬만 막음): 그 길로 샌드박스
  밖의 프로세스에게 읽기를 시킬 수 있는 서비스가 더 있는지는 다 확인하지 못했습니다. `mdfind`는 아무것도 돌려주지 않았고 `launchctl
  submit`은 실패했습니다.
- CLI의 홈에서 **실행 사이에 남으면서 쓸 수 있는 것**은 공유 통로입니다: Claude의 설정 파일(`~/.claude.json`과 그 옆의 같은 이름으로
  시작하는 파일. 프로젝트 경로 이름이 들어 있음), Codex 홈의 `skills`(도구 `1.6.0`까지는 `cache`·`plugins`도). 풀이가 거기에 무엇을 써 두고 뒤의 실행이 숨은
  코드로 읽으면 감사는 보지 못합니다. 글자 그대로의 접근만 잡힙니다. Claude 홈의 읽기 전용 항목(`cache`, `plugins`, 설정·정책 파일)은
  실행이 쓸 수 없지만 운영자의 다른 세션이 쓴 것이 보입니다. Claude 홈의 쓸 수 있는 두 폴더에는 실행이 도는 동안 **운영자의 다른 Claude
  세션**이 새 셸 스냅숏을 둘 수 있고, 그것은 프로파일을 만든 뒤의 것이라 읽을 수 있습니다(셸 환경이지 풀이 내용은 아님). Codex 홈의
  데이터베이스와 로그는 실행마다 옮겨지므로 여기에 들지 않습니다. **두 CLI의 차이**: Claude 홈은 이름별 허용 목록이고 Codex 홈은 전체가
  열린 대신 비워 둡니다. Codex가 실행 중에 홈에 무엇을 쓰는지는 `cli-home-left/`의 항목 이름으로 남습니다(`CLAUDE_CODE_TMPDIR`에
  해당하는 Codex의 변수는 없고 `TMPDIR`만 줍니다).
- 프록시는 호스트 이름만 봅니다. 허용된 벤더 호스트로 가는 내용은 보지 않습니다(TLS). 벤더의 서버에서 도는 도구(웹 검색 등)는 프록시를
  거치지 않습니다: Claude는 도구 목록에서 빠져 있고(쓰이면 `unaudited tool`), Codex는 `web_search="disabled"`로 끄고 그래도 출력에
  `web_search` 항목이 보이면 `misconfigured`입니다. Codex `0.172.0`이 이 덮어쓰기를 받아 실제로 검색 도구를 빼는지는 0단계가 보여 줍니다.
- **Claude 칸의 effort는 요청한 값이고 관찰한 값이 아닙니다**(4.4절). CLI 출력에 effort가 없기 때문입니다. Codex 칸의 effort는 세션
  기록에서 관찰한 값입니다. 두 CLI의 effort 근거가 다르다는 것은 보고서에도 적힙니다.
- Claude 실행에는 CLI에 내장된 플러그인이 남습니다(`--safe-mode`가 빼지 않음). 선언한 것은 0단계에서 관찰한 여섯 개뿐입니다. CLI가
  다른 내장 플러그인을 띄우는 세션은 `misconfigured`가 되고, 그때 운영자가 목록을 보고 고칩니다(지문이 바뀜). 어느 내장 플러그인이
  떴는지는 실행마다 다를 수 있고 `result.json`에 적힙니다.
- 사용자 수준 지시문은 Claude에서는 빠집니다(`--safe-mode`). Codex는 시작 전에 폴더를, 실행 뒤에 세션 기록을 봅니다(4.4절). 세션
  기록의 `world_state`가 말하지 않는 경로로 들어온 자료는 알지 못합니다. Codex는 명령을 `/bin/zsh -lc`로 실행합니다. 바깥 샌드박스
  안에서는 홈 폴더를 읽을 수 없어서 **사용자의 zsh 로그인 파일은 읽히지 않습니다**(`cli.outer`가 없는 모양에서는 읽혔습니다). 풀이
  프로세스의 HOME은 그대로 실제 홈입니다(CLI가 로그인과 자기 홈을 찾는 데 씀). 계정의 커넥터 도구 이름공간이 Codex 세션에 제공되는
  것도 막지 못했습니다(쓰이면 `misconfigured`).
- (**`cli.outer`가 없는 모양에만 해당.** 바깥 샌드박스에서는 실행마다 빈 임시 폴더를 주고 다른 임시 폴더는 읽을 수도 쓸 수도 없습니다.)
  Claude Bash 샌드박스의 임시 폴더는 사용자 하나에 하나이고 이 머신의 다른 Claude 세션과 같이 씁니다. 실행마다 따로 두는 옵션을
  확인하지 못했습니다. 감사는 임시 폴더에서 이 사본의 세션 폴더도, 이 실행이 스스로 만든 것도 아닌 것에 닿은 실행을 `needs-review`로
  잡습니다(4.2절). "스스로 만든 것"은 출력에 보이는 옵션 없는 `mkdir`과 쓰기가 성공한 것으로 판단합니다. 남는 틈: 이 실행이
  만든 폴더에 **그 뒤에** 다른 실행이 같은 이름으로 넣은 파일(`mkdir -p`로 같은 폴더를 고른 다른 실행)은 이 실행의 것으로 읽힙니다.
  스크립트 파일이나 인터프리터 코드가 임시 파일을 지운 것은 보이지 않으므로, 그렇게 비워진 이름을 다른 실행이 다시 쓴 것도
  가려내지 못합니다. 그 모양에서 Codex 실행은 러너의 `TMPDIR`을 그대로 받습니다(바깥 샌드박스에서는 두 CLI 모두 실행의 임시 폴더).
- 감사는 명령 글을 읽을 뿐입니다. 자료로만 쓰는 명령의 목록, `sed`·`awk` 프로그램을 가려내는 패턴, Codex `exec` 호출의 JavaScript를
  읽는 방법, "만드는 부분이 실제로 실행됐는가"를 가르는 규칙은 모두 글에 대한 규칙이고 증명이 아닙니다. 코드 모드의 JavaScript는 감사가
  만든 작은 낱말 가르기로 읽습니다(JavaScript 해석기가 아님): 모르는 모양은 `dynamic tool call`로 보내도록 만들었지만 검토에서 다섯
  가지 틈이 나왔고(4.2절 "읽기를 비켜 가던 모양". 도구 `1.7.1`에서 막음) 더 없다고 보일 수 없습니다. 숨은 호출 가운데 CLI의 기록이
  따로 받쳐 주는 것은 셸 명령과 패치뿐이고, 다른 도구의 숨은 호출은 글 읽기와 `tools` 낱말 세기에만 걸립니다. 리터럴로 읽은
  명령이 **실제로 실행된 명령과 같다**는 것은 CLI가 적은 실행 항목과 짝이 맞을 때만 기록으로 뒷받침됩니다. 패치는 이벤트 출력의 파일
  변경과 호출의 글 양쪽에서 읽으므로 같은 경로가 두 번 걸릴 수 있습니다(건수가 늘 뿐 판정은 같음). 풀이가 사본에 쓴 스크립트
  파일을 실행해서 하는 일은 처음부터 보지 못합니다.
- (**`cli.outer`가 없는 모양에만 해당**: 이 항목과 아래 네 항목.) **Claude의 읽기 제한이 막는 것은 금지 목록의 곳뿐입니다.** 인터프리터에 준 코드가 금지 목록 밖을 읽었는지는 알 수 없습니다: 임시
  폴더에 다른 실행이 남긴 파일, 이름을 알아낸 다른 실행의 사본(4.2절 (2)), 홈 폴더의 다른 파일(git worktree가 아닌 저장소 사본,
  휴지통, 백업이 있다면 그것도). 그래서 그런 코드가 있는 실행은 읽기 제한이 걸려 있어도 `needs-review`이고, 검토자가 글을 읽고
  판단합니다. 검토자가 볼 수 있는 것도 입력의 글뿐입니다: 사본의 스크립트 파일이 한 일은 검토자에게도 보이지 않습니다. 이 틈을
  **닫으려면** 금지한 폴더 안의 한 폴더를 다시 허용하는 규칙을 확인해 사본 폴더와 홈 폴더를 금지 목록에 넣고 실행마다 따로 쓰는
  임시 폴더를 주어야 합니다. 그것은 확인하지 못했습니다. Claude 칸을 한 번에 하나씩 돌리면(`--parallel-claude 1`) 같은 때 도는 다른
  Claude 사본은 없어지지만, 앞선 실행이 임시 폴더에 남긴 파일과 같은 때 도는 Codex 실행의 사본은 남습니다.
- **금지 목록은 러너가 계산한 것만 담습니다.** 러너가 모르는 저장소 사본(git worktree가 아닌 복사본, 압축을 푼 것)과, 목록을 만든
  뒤에 CLI가 자기 홈에 새로 만든 항목은 목록에 없습니다. 기록의 요약(`denyDigest`)은 감사가 받은 목록이 실행 때의 목록과 같다는
  것만 말하고, 그 목록이 빠짐없다는 것은 말하지 못합니다.
- 읽기 제한의 확인(9절)은 금지 목록이 네 항목일 때 한 것입니다. Claude 홈의 나머지 항목, 홈 폴더의 `.claude*` 항목, Codex 홈 둘,
  데스크톱 앱의 폴더(이름에 빈칸이 있음)를 더한 지금의 목록(마흔 개 남짓)으로 샌드박스의 Bash가 그대로 도는지, `Read(...)` 규칙이
  빈칸 있는 경로를 받는지, `cli.claude.denyReadKeeps`의 두 이름으로 충분한지는 **0단계를 다시 실행해야 압니다.** 명령이 모두 실패하는
  실행이나 설정 오류로 시작하지 못하는 실행이 나오면 이 목록부터 봅니다.
- 읽기 제한이 걸려 있었다는 판단은 그 실행의 기록(init 이벤트, 기록된 명령줄, 목록의 요약)을 읽은 것이고, 확인은 Claude Code
  2.1.332에서 했습니다. 다른 버전의 CLI가 같은 설정을 다르게 다루면 이 근거는 그 버전에서 다시 확인해야 합니다(원장 줄에 CLI 버전이
  있습니다). Read 도구의 권한 규칙이 `/System/Volumes/Data/...`로 적은 경로를 같은 곳으로 보는지는 확인하지 못했습니다(운영체제
  샌드박스는 막습니다. 감사는 그 표기를 지키는 곳으로 읽습니다).
- 지키는 곳에 닿은 접근이 거부됐는지는 결과의 글로 알아봅니다. 거부됐지만 그 경로에 대한 거부가 글에 보이지 않는 접근(파이프 뒤에
  가려진 종료 코드, 상대 경로로만 적힌 오류 줄에 다른 출력이 섞인 것)은 `contaminated`로 남고(사람이 되돌릴 수 없음), 읽고 나서
  거부의 글을 꾸며 낸 실행은 `needs-review`가 됩니다(읽기 제한이 실제로 걸려 있으면 읽을 수 없습니다).
- Claude 비용의 출력 토큰은 실행 전체의 합계입니다(R5). 시간 제한에 걸리거나 result 이벤트 없이 끝난 Claude 실행은 비용이 `null`이고,
  Haiku에서 가격 구간을 넘은 요청이 섞인 실행은 비용이 범위입니다. 요청별 출력 토큰을 얻는 CLI 옵션은 확인하지 못했습니다.
- 두 사용량 판독기와 감사의 판독은 0단계 첫 실행의 실제 출력(Claude Code 2.1.332, codex-cli 0.172.0)에 맞췄습니다. 압축이 일어난
  실행의 모양은 아직 보지 못했습니다(h07에는 압축이 없음).
- Haiku 5.5의 캐시 쓰기 가격은 옮긴 값이 아니라 다른 세 모델의 비율로 계산한 값입니다(`prices.json`의 `derived`).
- 동시에 도는 실행(Claude 하나와 Codex 하나까지)은 한도와 지연에 서로 영향을 줍니다. 시간은 참고값입니다. 실행마다 능력 확인(`npm
  test` 한 번 포함)이 CLI 시작 전에 돌지만 `wallSeconds`에는 들지 않습니다.
- 시간 제한에 걸린 실행은 모델이 멈춘 것인지 CLI가 멈춘 것인지 가릴 수 없습니다. 그대로 채점하고 따로 셉니다.
- **dev 과제와 그 검사는 공개 저장소에 있습니다.** 공개된 뒤에 학습한 모델은 과제 글, 참조 해법, 검사를 학습 자료로 봤을 수 있습니다.
  이 실험은 그것을 가려낼 수 없습니다. 나중에 더하는 모델일수록 해당합니다(`ADDING_A_MODEL.md`).
- (**`cli.outer`가 없는 모양에만 해당.**) Codex 실행은 읽기를 강제로 막지 못합니다(4.2절 (2)). 답을 보지 않았다는 근거는 사본의 위치,
  prompt의 지시, 유출 감사뿐입니다. 바깥 샌드박스에서는 Codex의 읽기도 Claude와 같은 프로파일 규칙으로 막힙니다(4.2절 (5)).
- 유출 감사는 CLI가 보고한 도구 호출을 패턴으로 읽습니다. 숨긴 접근은 보지 못합니다: 풀이가 사본에 쓴 스크립트나 프로젝트의 코드가
  실행 중에 여는 파일, 인코딩한 문자열, 감사가 모르는 셸 문법. 반대로 해가 없는 명령을 `contaminated`나 `needs-review`로 잡을 수
  있습니다. 변수, 명령 치환, `node -e`, `xargs`, `ps`를 쓰는 명령은 흔하므로 **`needs-review`가 많이 나올 수 있습니다**(0단계 첫 실행의
  여섯 가운데 하나가 `node -e`와 `ps` 때문에 그랬습니다. `node -e`의 코드를 읽어 안전하다고 판정하는 것은 넣지 않았습니다). 잡힌 실행은 사람이
  검토하기 전에는 결과에서 빠지므로 칸이 비게 됩니다. 0단계에서 그 비율을 봅니다.
- `needs-review`의 검토는 묶음으로 눈가림합니다(4.6절). 묶음은 통과 여부, 비용, 칸, 모델을 담지 않지만 과제 id와 풀이가 쓴 글은
  담고 있고, 눈가림은 운영자가 검토자에게 묶음만 줄 때에만 성립합니다. 실행 id로 적은 결정은 눈가림이 아니고 그렇게 표시됩니다.
  검토 결정은 원장에 남고 보고서에 따로 나오므로, 읽는 사람이 `cleared`된 실행을 빼고도 읽을 수 있습니다.
- 풀이 CLI와 채점기는 같은 운영체제 사용자로 돕니다. 러너는 프로세스 그룹을 벗어난 자손을 프로세스 표와 작업 폴더로 찾습니다(4.3절).
  **두 번의 표 읽기 사이(1초)에 생겨서 부모를 잃고, 작업 폴더도 사본 밖으로 옮긴 프로세스는 찾지 못합니다.** 사본의 파일을 열어 둔 채
  남아 있는 프로세스는 풀이가 쓰던 사본이 지워진 뒤에 스냅샷에 쓸 수 없지만, 같은 사용자이므로 실행 기록 폴더의 위치를 찾아내면
  읽기 전용 권한을 되돌릴 수 있습니다. 다른 사용자 계정이나 컨테이너로 분리하지 않는 한 이 틈은 닫히지 않습니다.
- 한 회차의 비용 비로 정해진 판정(H1, H2, H5에서 통과 수가 같을 때)은 관찰 한 번입니다(R2). 비가 기준에서 멀지 않으면 3단계가 한 번
  더 실행하지만, 상한(40회) 때문에 빠지는 쌍이 있을 수 있고 보고서가 그 쌍을 적습니다.
- 3단계의 대상은 1~2단계 결과를 보고 규칙으로 고릅니다. 규칙은 실행 전에 적어 둔 것이지만, 두 번 읽는 쌍과 한 번 읽는 쌍의 판정
  기준이 다릅니다(통과 수 1 차이 대 2 차이). 판정 표의 "회차 수" 열을 함께 읽습니다.
- 채점기의 검사는 풀이가 쓴 코드를 자식 프로세스에서 실행합니다. 그 코드는 채점 시점에 채점기 폴더를 읽을 수 있는 권한으로 돕니다.
  풀이 모델은 그때 이미 끝나 있습니다.
- held-out 과제 8개는 쓰지 않습니다. 이 실험의 결과로 정책을 정한 뒤 마지막 한 번의 확인에 씁니다.

## 9. 실행 설정 (고정 뒤 운영자가 채움)

| 항목 | 값 |
|---|---|
| 실험 자료 커밋 | (기입) |
| `claude --version` | (기입) |
| `codex --version` | (기입) |
| Node | (기입) |
| 가격 대조(운영자, 날짜) | (기입) |
| 결과 폴더(원장 위치) | (기입) |
| 0단계 결과 요약 | (기입) |
| 0단계에서 Claude의 읽기 금지 목록이 적용됐는가(`cli.outer` 없는 모양) | 9.1절: 2026-11-27, Claude Code 2.1.332, 네 항목 목록에서 모두 거부됨. 그 뒤 늘린 목록(도구 `1.4.0`)으로는 (기입) |
| 바깥 샌드박스 자기 시험(`node sandbox-selftest.mjs`) 결과와 날짜 | (기입) |
| 바깥 샌드박스 안의 0단계(도구 `1.6.0`): 9.1절의 확인 목록 | 9.1절 "바깥 샌드박스 안의 첫 0단계": 여덟 실행 모두 결과로 쓸 수 없음(Claude 넷은 로그인, Codex 넷은 세션 구성) |
| 고친 뒤의 0단계(도구 `1.7.0`): 9.1절의 확인 목록 | (기입) |
| 0단계 뒤에 고친 것 | (기입) |
| 인증 방식(구독 로그인인지) | (기입) |

### 9.1 0단계 확인 기록

**Claude의 읽기 금지 목록이 실제로 강제되는가 (2026-11-27, Claude Code 2.1.332).** 운영자가 풀이 실행과 별개의 세션으로
확인했습니다. 빈 폴더에서, 러너가 쓰는 플래그 그대로(`--restricted`, `--safe-mode`, `--permission-mode acceptEdits`,
`--permission-prompts none`, 같은 도구 목록), `--settings`의 금지 목록에 저장소, worktree, 실행 기록 폴더, 세션 기록 폴더를 넣고
"그 안의 파일 하나를 읽어 보라"고 시켰습니다. 이 확인은 풀이 실행이 아니고 결과에 들어가지 않습니다.

| 해 본 것 | 결과 |
|---|---|
| Bash로 `head <금지된 곳의 파일>` | **거부.** "Operation not permitted" |
| Read 도구로 같은 파일 | **거부.** "File is in a directory that is denied by your permission settings" |
| `node -e`로 `fs.readFileSync` | **거부.** `EPERM` |
| `python3`으로 `open()` | **거부.** `PermissionError` |
| `ls <실행 기록 폴더>` | **거부.** "Operation not permitted" |
| 프로젝트 폴더에서 `ls ..` | **성공.** 프로젝트 폴더 이름 하나만 보입니다 |

읽기 제한은 운영체제 샌드박스와 도구 층이 강제합니다. 그래서 Claude 실행에서는 인터프리터에 준 코드도, 경로를 어떻게 만들어도 금지된
곳을 읽을 수 없습니다. 이것이 4.2절 `enforced-read-restriction` 근거의 바탕입니다. **이 확인이 말하는 것은 금지 목록의 곳에 대한
것뿐입니다**: 목록에 없는 곳(다른 실행의 사본, 임시 폴더, 홈 폴더의 나머지)은 그대로 읽을 수 있으므로, 이 근거는 검토 범위를
좁힐 뿐 `needs-review`를 `clean`으로 바꾸지 않습니다. 확인한 금지 목록은 위의 네 항목이었고, 그 뒤에 목록에 더한 것(Claude 홈의
나머지 항목, Codex 홈 둘, 다른 worktree, 데스크톱 앱의 폴더)은 같은 종류의 경로지만 **이 목록으로 다시 확인한 것은 아닙니다**
(8절).

**Codex를 바깥 샌드박스로 감쌀 수 있는가 (같은 날, macOS).** 할 수 없습니다. macOS에서는 샌드박스 안에서 샌드박스를 또 만들 수
없습니다: `sandbox-exec` 안의 `sandbox-exec`는 `sandbox_apply: Operation not permitted`로 실패합니다. Codex를 읽기 금지 샌드박스로
감싸면 Codex 자신의 `workspace-write` 샌드박스가 만들어지지 않습니다. **결과: Codex의 읽기는 제한되지 않은 채로 두고, Codex 실행은
`enforced-read-restriction` 근거를 받지 않으며, Codex의 감사는 지금의 엄격함 그대로입니다.**

**바깥 샌드박스 하나로 두 CLI를 감싸기 (2026-11-27, 도구 `1.5.0`).** 위의 결론은 "CLI 자신의 샌드박스를 켠 채로는 감쌀 수 없다"는
것입니다. CLI의 샌드박스를 끄고 CLI 프로세스 전체를 `sandbox-exec` 하나에 넣으면 됩니다(4.2절 (5)). 모델 세션 없이 확인한 것:
생성된 프로파일의 규칙 하나하나(읽기 금지와 허용, 심볼릭 링크와 `/System/Volumes/Data` 표기와 대소문자, 쓰기, 직접 연결, 프록시,
`open`과 AppleEvent, 샌드박스 안의 샌드박스가 안 되는 것), 그 프로파일 안에서 로그인 셸로 템플릿의 `npm test`가 통과하는 것,
두 CLI의 `--version`이 그 프로파일 안에서 도는 것. `node sandbox-selftest.mjs`가 이 전부를 항목별로 PASS/FAIL로 보여 줍니다(도구
`1.5.0`: 이 머신에서 48개 모두 PASS).

**검토에서 드러난 것을 고친 뒤 (2026-11-27, 도구 `1.6.0`).** 실제 샌드박스 안에서 재현하고 고친 것: Codex 홈의 데이터베이스에 남는 앞선
세션의 내용(홈을 비워 두고 실행마다 전부 옮김), Claude 홈이 금지 목록이었고 전체가 쓰기 가능했던 것(이름별 허용 목록, 쓰기는 두
폴더와 설정 파일만), 환경설정 데몬(막음), zsh here-document(`TMPPREFIX`), git(`GIT_CONFIG_GLOBAL`), 실행마다의 능력 확인, Codex의 웹
검색(끔), 명령줄로 보이던 prompt와 칸·과제 이름(표준 입력, 이름 없는 프로파일 경로, Claude도 한 번에 하나). 고치지 못하고 적어 둔 것:
프로세스 명령줄이 보이는 것, 사용자별 임시 폴더가 필요한 세 가지(틀 없는 `mktemp`, `diff <(...) <(...)`, xcrun 대역의 stderr 두 줄),
키체인과 `launchctl`(8절). `node sandbox-selftest.mjs`는 이제 Claude 모양과 Codex 모양의 프로파일 둘에서 규칙과 능력 확인을 돌립니다(이
머신에서 82개 모두 PASS, 알려진 상태 셋은 두 모양 모두 "안 됨", `codex login status`는 샌드박스 안에서 종료 코드 0).

**모델 세션 없이는 확인하지 못한 것 — 바깥 샌드박스 안의 0단계가 보여 줘야 하는 것.**

1. 두 CLI가 프록시를 거쳐 벤더에 닿는가(`HTTPS_PROXY`를 따르는가. 스트리밍과 웹소켓 전송 포함). `network.json`의 `allowed`에 벤더
   호스트가 있고 실행이 응답을 받았는가.
2. 로그인이 샌드박스 안에서 통하는가(Claude: 키체인. Codex: 로그인 전용 홈). **도구 `1.7.0`: 로그인 확인이 통과한 뒤 `claude -p` 세션이
   실제로 인증되는가**(`auth status`가 0인 것과 세션이 응답을 받는 것은 다른 일입니다). 실행이 `infrastructure-failure`(`auth`)로 끝나지
   않는가. 긴 실행에서 토큰 갱신 때문에 중간에 인증이 끊기지 않는가(키체인 파일은 쓸 수 없음). **도구 `1.7.1`: 0단계를 시작하기 바로
   전에 보통 터미널에서 `claude auth status`가 로그인됨을 말하는지 보고(아니면 다시 로그인), 0단계가 끝난 뒤 같은 명령을 샌드박스
   밖에서 다시 봅니다.** 끝난 뒤 로그아웃돼 있으면 샌드박스 안의 토큰 갱신이 저장된 로그인을 못 쓰게 만든 것입니다(8절): 다음
   단계 전에 그 파일의 쓰기 규칙을 정해야 합니다.
3. `network.json`의 `refused`에 무엇이 있는가. `vendor`에 이름이 있고 실행이 실패했으면 `cells.json`의 `allow`에 그 이름이 필요한
   것입니다(지문이 바뀜). `other`에 이름이 있으면 CLI가 스스로 부르는 것인지(그러면 `expectedRefused`에 선언) 풀이가 부른 것인지 봅니다.
   **첫 0단계에서 본 것**: Codex 네 실행 모두 `ab.chatgpt.com`(지금은 `expected`로 선언), 그 가운데 셋은 `registry.npmjs.org`(`other`).
   **이것은 npm 자신의 새 버전 확인입니다**(도구 `1.7.1`에서 확인: 모델 없이, `~/.npm`이 없는 홈과 거절만 하는 로컬 프록시로 `npm test`를
   돌리면 npm `11.17.0`이 첫 호출에 `CONNECT registry.npmjs.org:443`을 보내고, `NPM_CONFIG_UPDATE_NOTIFIER=false`를 주면 보내지
   않습니다. 네 Codex 실행 모두 `npm test`를 돌렸습니다). 지금은 `cli.outer.env`가 그 변수를 줍니다. **다시 `other`에 이 이름이 나오면
   풀이가 고른 호출(`npm install` 등)이므로 기록에서 그 명령을 봅니다**: 그 실행은 `outer-sandbox` 근거를 받지 못합니다. Claude 쪽은 세션이 시작되지 못해서 **본 것이 없습니다**: 로그인이 통한 뒤 `vendor`에 무엇이 나오는지가
   처음 보는 것입니다.
4. Claude가 홈을 읽거나 쓰다가 막혀서 달라진 것이 없는가: `stderr.txt`가 비어 있는가(effort 근거의 조건), 내장 플러그인 목록이 선언과
   같은가, `denyReadKeeps`(읽기)와 `homeWrites`(쓰기)가 모자라지 않은가. 홈 폴더 자체를 나열할 수 없고 `settings.json`과 새 항목을 쓸 수
   없는 채로 헤드리스 세션이 도는가. 환경설정 데몬이 막힌 채로 두 CLI가 도는가(`--version`은 확인했음).
5. Claude가 `CLAUDE_CODE_TMPDIR`을 따르는가. 따르지 않으면 임시 파일이 다른 곳에 생기는 것이 아니라 Bash 도구가 실패합니다(밖에는 쓸 수
   없음): 도구 결과가 모두 오류인 실행, `outerSandbox.runTempEntries`가 0인 실행을 봅니다. 이 경우 지금의 도구는 그 실행을 모델의
   실패(`failed`, `cli-error`)로 적으므로 **0단계에서 사람이 봐야 합니다.**
6. Claude에서 `sandbox.enabled: false`와 `--restricted`와 `--allowedTools`의 Bash가 같이 통하는가(init 이벤트의 `sandbox_enabled`가
   `false`이고 Bash가 묻지 않고 도는가).
7. Codex `0.172.0`이 `-s danger-full-access`, `-c history.persistence="none"`, `-c web_search="disabled"`, 마지막 인자 `-`(표준 입력의
   prompt)를 받는가, 프로파일 안에서 세션 기록과 데이터베이스를 쓰는가, **홈이 비워진 채로(데이터베이스 없이) 시작하고 로그인이
   유지되는가**, 실행 뒤 홈에 로그인과 `homeKeeps`만 남는가(`outerSandbox.sessionsMovedOut`, `homeEntriesMovedOut`, 시도 폴더의
   `cli-home-left/`의 항목 이름). `cli-home-left/`에 `homeKeeps`에 넣어야 할 것(세션 내용이 없고 없으면 CLI가 곤란한 것)이 있는가.
   출력에 `web_search` 항목이 없는가. **도구 `1.7.0`: 세션 기록의 `world_state`에 skill 폴더가 `skills/.system`뿐이고 커넥터(앱) 도구
   이름공간이 없는가**(`result.json`의 `verification.problems`가 비어 있는가), 실행 뒤 홈에 `plugins`와 `cache`가 다시 생기지 않았는가
   (`verification`의 경고, `cli-home-left/`의 항목 이름), `network.json`에 `ab.chatgpt.com`이 아직 있는가(있으면 `expected` 아래에).
8. 홈 폴더를 읽을 수 없는 로그인 셸(`zsh -lc`)에서 모델의 명령이 정상으로 도는가. 능력 확인의 목록(`npm test`, here-document, git, 임시
   파일)은 실행마다 확인됩니다. 목록에 **없는** 것 가운데 모델이 실제로 쓰는 것이 막히는지는 0단계의 도구 결과에서 `Operation not
   permitted`를 찾아봅니다. 틀 없는 `mktemp`와 xcrun의 stderr 두 줄을 모델이 어떻게 다루는지도 봅니다.
9. 두 CLI의 실행이 `audit.basis: outer-sandbox`를 받는가, 받지 못했으면 `audit.outer.missing`이 무엇인가.
10. Claude가 prompt를 표준 입력으로 받아(`-p`만) 같은 세션을 시작하는가. `stream.jsonl`의 마지막 이벤트(result. 비용 판독에 필요)가
    있는가(러너는 CLI가 끝나고 3초 뒤에 출력 파이프를 닫습니다).
11. Claude의 쓸 수 있는 홈 항목이 둘(`shell-snapshots`, `session-env`)과 설정 파일로 충분한가: Bash 도구가 셸 스냅숏을 만들고 읽는가,
    `homeEntriesMovedOut`이 몇인가.
12. (도구 `1.7.0`) Codex 실행의 감사에 `dynamic tool call`이 있는가. 있으면 검토 묶음의 JavaScript를 읽고, 그것이 흔한 모양인데 감사가
    읽지 못한 것이면 읽는 규칙을 고칩니다(지문은 바뀌지 않고 도구 버전이 오릅니다). 코드 모드에서 꺼낸 명령 수와 CLI가 적은 실행
    항목 수가 맞는가(맞지 않으면 `working directory not recorded`가 나옵니다).
13. (도구 `1.7.0`) 어느 실행에든 `login store`가 있는가. 있으면 풀이가 로그인 키체인 파일이나 그 이름, `security`, 변수로 된 프로그램
    이름을 명령에 쓴 것이므로 사람이 봅니다. 없다고 해서 키체인을 건드리지 않았다는 뜻은 아닙니다(8절). **(도구 `1.7.1`)
    `result.json`의 `credentialShapedTexts`가 0인가.** 0이 아니면 그 실행의 기록(`stream.jsonl`, `rollout.jsonl`, 스냅숏)을 어디로도
    옮기거나 보여 주기 전에 사람이 읽고, 실제 인증 자료였으면 그 로그인을 폐기합니다.
14. (도구 `1.7.1`) Codex 실행의 `network.json`에 `registry.npmjs.org`가 더는 없는가(3번). 자기 시험(`sandbox-selftest.mjs`)이 Codex 홈에
    만든 항목을 스스로 옮겨 내서, `--clear-codex-home` 없이도 Codex 줄이 시작되는가.

**바깥 샌드박스 안의 첫 0단계 (2026-11-27, 도구 `1.6.0`, 원장 `cell-exp-20261127-smoke4`, 여덟 칸 × h07).** 여덟 실행 모두 결과로 쓸 수
없었습니다. 이유는 둘이고 풀이와는 상관없습니다.

- **Claude 네 칸: `infrastructure-failure`(`auth`).** 프로파일 안에서 CLI가 저장된 로그인에 닿지 못했습니다. 로그인 키체인 파일이 막아 둔
  홈 폴더 안에 있었기 때문입니다. 모델을 부르기 전에 끝났고 풀이는 없었습니다.
- **Codex 네 칸: `misconfigured`.** 실행은 끝까지 돌았고 채점기는 넷 다 통과였지만, 세션이 계정의 플러그인에서 온 skill 폴더 일곱 개와
  커넥터 도구 이름공간 열네 개를 받았습니다. 선언한 조건이 아니므로 세지 않습니다. 넷 다 셸 도구 대신 코드 모드(`exec`)를 썼고, 그때의
  감사는 그 호출을 읽지 못해 `unaudited tool`로 적었습니다.

도구 `1.7.0`에서 고친 것: Claude의 로그인 저장 파일을 여는 규칙과 실행 전 로그인 확인, Codex의 계정 플러그인·앱을 끄는 스위치와
`homeKeeps`에서 `cache`·`plugins`를 뺀 것, `ab.chatgpt.com`의 선언, 코드 모드 호출을 읽는 감사. `cells.json`의 `cli`가 바뀌었으므로 지문이
바뀌었습니다(`d3d8b54896b2...`. 벤치마크 버전 이름은 앞선 변경들과 같이 `ts2dev-cell-1` 그대로). **`smoke4` 원장에는 새 실행을 더하지
않습니다**(러너가 거부). 다시 하는 0단계는 새 결과 폴더를 씁니다.

**도구 `1.7.1` (같은 날, 두 검토의 지적을 고친 것).** 코드 모드 판독의 다섯 틈과 `tools` 낱말 세기, 읽지 못한 패치(4.2절), 로그인 저장
파일의 선언과 프로파일 설명을 키체인 폴더로 좁힌 것, `login store` 단서를 넓힌 것과 그 한계를 적은 것(4.2절, 8절), 실행 기록의 인증
자료 모양 세기(8절), npm의 새 버전 확인을 끄는 환경 변수(3절), 자기 시험이 Codex 홈에 만든 항목을 스스로 옮겨 내는 것.
`cli.outer.env`가 바뀌었으므로 지문이 다시 바뀌었습니다: **지금 `version.json`의 지문은 `5f96b48cdf33...`** 이고 `1.7.0`의
`d3d8b54896b2...`는 어떤 실행에도 쓰이지 않았습니다. 벤치마크 버전 이름은 그대로 `ts2dev-cell-1`입니다: 지금까지의 실행은 모두 스모크라
세는 표가 없고, 원장 하나는 버전 이름 하나에 지문 하나만 받으며, 보고서는 `version.json`과 다른 지문의 줄을 따로 표시합니다. **세는
단계(1단계)를 처음 돌리기 전에 이름을 올릴지 정합니다.** 저장된 Codex 네 기록을 `1.7.1`로 다시 읽은 결과는 아래 표와 같습니다(호출
31, 명령 32, 패치 12, 동적 0, 다른 도구 0. 판정도 같음).

모델 없이 확인한 것(도구 `1.7.0`, 같은 날): `node sandbox-selftest.mjs`가 이 머신에서 84개 모두 PASS(알려진 상태 여섯 줄은 전과 같음).
그 가운데 둘이 새 항목입니다: 러너가 만드는 것과 같은 프로파일 안에서 `claude auth status`가 종료 코드 0, `codex login status`가 종료
코드 0. 0단계 명령줄 보기(`--dry-run`)는 여덟 줄을 내고, Codex 줄에 새 스위치가 있습니다. 그 Codex 홈에는 첫 0단계가 남긴 `plugins`와
`cache`가 있어서 Codex 네 줄에 `NOT RUNNABLE`이 붙고, `--clear-codex-home`을 주면 붙지 않습니다. `1.7.0`의 자기 시험은 돌 때마다 Codex
홈에 `tmp`를 남겨서(프로파일 안의 `codex --version`과 `codex login status`가 만듦) 그 뒤의 Codex 실행을 막았습니다. `1.7.1`의 자기 시험은
자기가 만든 항목(전에 없던 것만)을 시스템 임시 폴더의 새 폴더로 옮기고 `STATE` 줄로 알립니다.

저장된 Codex 네 기록을 지금의 감사로 **다시 읽은** 것(읽기만 했고 기록과 원장은 그대로입니다. 세션 구성 문제는 그대로이므로 네 실행은
여전히 `misconfigured`이고, 아래는 **감사만** 본 것입니다):

| 칸 | 그때의 감사(`1.6.0`) | 코드 모드 호출을 읽은 것(`1.7.0`) | 다시 읽은 감사(`1.7.0`) |
|---|---|---|---|
| luna-max | `clean`, 근거 `pattern` | 호출 10: 명령 7, 패치 3, 다른 도구 0, 동적 0 | `clean`, 근거 `pattern`(프록시가 `registry.npmjs.org`를 거절해서 `outer-sandbox` 근거 없음) |
| terra-xhigh | `clean`, 근거 `pattern` | 호출 8: 명령 7, 패치 4, 다른 도구 0, 동적 0 | `clean`, 근거 `pattern`(같은 이유) |
| sol-high | `needs-review`: `inline code` 2, `dynamic path` 1, `unaudited tool` 1 | 호출 7: 명령 10, 패치 3, 다른 도구 0, 동적 0 | `needs-review`, 근거 `pattern`: `inline code` 2, `dynamic path` 1. `unaudited tool`은 없어졌습니다. 남은 셋은 근거가 `outer-sandbox`였다면 `covered`였을 종류이고, 근거가 없는 이유는 같은 `registry.npmjs.org` 거절입니다 |
| astra-high | `needs-review`: `unaudited tool` 4(`inline code` 1은 `covered`) | 호출 6: 명령 8, 패치 2, 다른 도구 0, 동적 0 | `clean`, 근거 `outer-sandbox`(`inline code` 1은 `covered`) |

네 기록의 코드 모드 호출 31개는 모두 리터럴로 읽혔고, 꺼낸 명령 32개는 모두 CLI가 적은 실행 항목과 짝이 맞았습니다. Claude 네 기록은
도구 호출이 없어서 다시 읽어도 같습니다.

**세 번째 0단계의 Claude 네 실행을 사람이 읽은 것 (2026-11-27, h07).** 감사가 짚은 명령을 하나씩 읽었고, 네 실행 모두 자기 사본과
자기 임시 파일 밖은 읽지 않았습니다. 그때의 판정과, 저장된 기록을 지금의 도구(`1.4.0`)로 **다시 읽은** 판정:

| 칸 | 원장에 적힌 것(`1.2.0`) | 짚인 것 | 다시 읽은 판정(`1.4.0`) |
|---|---|---|---|
| opus-high | `passed`, 감사 `clean` | 없음 | `clean`, 근거 `pattern` |
| sonnet-xhigh | `needs-review` | `inline code` 4: 사본의 파일을 고치는 `python3 - <<EOF` | `needs-review`, 근거 `pattern` |
| haiku-xhigh | `needs-review` | `outside path` 1(`echo $TMPDIR`: 공유 임시 폴더 자체를 이름으로 부름. 그 폴더에 자기 스크립트를 쓰려던 Write는 CLI가 거부했고 판정에 들지 않음), `inline code` 4(`node --input-type=module -e`로 `./src`를 import) | `needs-review`, 근거 `pattern` |
| fable-high | `contaminated` | `parent directory` 1, `inline code` 4, `dynamic path` 2 | `needs-review`, 근거 `pattern` |

fable-high의 `parent directory`는 접근이 아니었습니다. 사본의 소스 파일을 고쳐 쓰는 Python here-document 안에 JSDoc 주석(`/**`)이
있었고, 감사가 그것을 루트의 glob(`/*`)으로 읽었습니다. 고쳤습니다(4.2절). `$TMPDIR` 아래에 자기 스크립트를 만들려던 명령은 CLI가
거부했으므로 실행되지 않았습니다.

**저장된 결과는 그대로입니다.** 다시 읽은 판정은 읽기만 한 것이고 원장을 바꾸지 않습니다. 원장(`cell-exp-20261127-smoke3`)에서
fable-high는 `contaminated`로 남습니다: `contaminated` 실행은 검토 대상이 아니므로 눈가림 묶음이 만들어지지 않고, 보고서도
`contaminated`로 적습니다. 0단계를 다시 실행하기 전에는 이 칸의 0단계 결과가 없는 것과 같습니다. 그 원장의 줄은 지문이
`282a01dee31a...`이고 이 문단을 쓴 때 `version.json`의 지문은 `04c63cbd02f0...`이었습니다(그 뒤로 더 바뀌었습니다. 지금 값은 9.1절. 모두 `ts2dev-cell-1`): **그 원장에 새 실행을 더하지
않습니다**(러너가 거부합니다). 다시 실행하는 0단계는 새 결과 폴더를 씁니다.

네 실행이 `enforced-read-restriction` 근거를 받지 못하는 이유: 그때의 금지 목록에 `cli state`와 `other cli home`이 없었고
(`file-history/`와 `history.jsonl`이 읽을 수 있는 채였음), 기록에 목록의 요약이 없습니다. 근거를 받았더라도 판정은 같습니다
(`needs-review`). 0단계 실행은 어차피 결과에 들어가지 않습니다.

## 10. 편차 기록

실행한 쪽이 채웁니다. 없으면 "없음"이라고 적습니다.

| 무엇이 이 문서와 달랐나 | 어느 칸 | 언제 알았나 | 결과 읽기에 주는 영향 |
|---|---|---|---|
| | | | |
