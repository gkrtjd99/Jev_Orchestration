# 칸 실험 (모델 × effort 직접 실행)

> **이 폴더는 [`../cell-exp/`](../cell-exp/)(고정됨, 1.7.6)의 사본입니다.** 다른 점은 둘뿐입니다: `lib.mjs`의 effort 목록에 `ultra`를
> 더했고, `cells.json`에 `terra2` 칸(`gpt-6.1-terra`의 `max`, `ultra`, 4단계)을 더했습니다. 자체 `FROZEN.json`을 갖습니다.
> 아래 글은 원본의 것 그대로입니다. 이 사본으로 돌린 결과는 `../results/cell-exp-20261129-terra-ladder/`와
> `../results/cell-exp-20261129-hard/`에 있습니다.

모델을 정해진 effort로 직접 돌려 "같은 과제를 통과시키는 데 어느 칸이 가장 싼가"를 재는 실험의 자료입니다. 라우터, hook, judge를
거치지 않습니다. 실행 한 번은 dev 과제 하나를 모델 하나가 과제 세트 2 템플릿의 새 사본에서 푸는 것입니다. 채점은 기존 결정적
채점기가 하고, 어떤 모델도 채점하지 않습니다. 근거와 가설은 [`docs/ROUTING_EVIDENCE.ko.md`](../../../docs/ROUTING_EVIDENCE.ko.md) 6절에
있습니다.

**0단계(연기 시험)를 한 번 실행했고, 그 출력을 보고 도구를 고쳤습니다(아래 "0단계 첫 실행에서 알게 된 것"). 결과에 넣는 실행은 아직
없고 고정 기록(`FROZEN.json`)도 아직 없습니다.** 이 폴더의 문서와 도구는 모델이 썼고 사람이 검토하지
않았습니다.

| 파일 | 내용 |
|---|---|
| [PROTOCOL.md](PROTOCOL.md) | 사전 등록: 질문, 칸과 단계, 고정된 것과 버전, 한 번의 실행(격리, 유출 감사, 채점, 상태, 원장), 실행 규칙, 읽는 규칙, 가설 H1~H7의 기계적 판정, 한계 |
| [ADDING_A_MODEL.md](ADDING_A_MODEL.md) | 새 모델을 같은 조건으로 재는 순서 |
| [cells.json](cells.json) | 모델(id, CLI, 벤더, 등급, 가격 항목, effort와 단계), 과제 크기, 가설의 비교 쌍, 실행 설정. 모델을 선언하는 유일한 곳 |
| [version.json](version.json) | 벤치마크 버전, harness 버전, 벤치마크 지문 |
| [prices.json](prices.json) | 모델별 정가와 요청 단위 가격 구간. 숫자마다 출처 표시(`basis`), 가격표 버전 |
| [prompt.txt](prompt.txt) | 두 CLI에 똑같이 주는 prompt 틀. 과제 글은 실행할 때 dev 과제 파일에서 읽습니다 |
| `run-cell.mjs` | (칸, 과제) 하나 실행: 프로젝트 사본, CLI 실행, 풀이 종료 확인, 읽기 전용 스냅샷, 채점, 모델·effort 확인, 유출 감사, 원장 한 줄. `--rerun-uncounted`는 `misconfigured`나 `contaminated`였던 실행을 운영자가 다시 실행할 때만 씁니다 |
| `run-stage.mjs` | 단계 실행: 동시 실행 수 제한, 이어 하기, 인프라 실패 재실행 1회, 모델별 중단, `--dry-run` |
| `audit.mjs` | 유출 감사(판정과 그 근거: 글을 읽은 것뿐인지, Claude의 강제된 읽기 제한이 검토 범위를 좁혔는지). `--packet`은 `needs-review` 실행의 눈가림 검토 묶음을 만들고, `--review`는 검토 결정을 원장에 덧붙입니다(`--blind-packet <묶음 id>`로 적으면 눈가림 결정. 실행 id로 적으려면 `--run <실행 id> --not-blind`이고 눈가림이 아닌 결정으로 표시) |
| `claude-usage.mjs`, `codex-usage.mjs` | 캡처한 출력에서 사용량과 비용을 읽음. 둘 다 `--inspect <파일>` |
| `report.mjs` | 원장만 읽어 칸별 표, 과제 크기별 표, 가설 판정, 3단계 계획을 만듦. `--json`, `--markdown`. 판정 규칙이 들어 있어서 고정 뒤에는 바꾸지 않습니다. 첫머리에 고정 기록의 상태를 적습니다 |
| `freeze.mjs` | 고정 기록 쓰기(한 번)와 확인(`--check`) |
| `lib.mjs` | 공통 부분: 버전, 칸 목록, 과제 세트, 경로, 환경 변수, 원장, 가격 계산 |
| `cell-tools.test.mjs`, `enforcement.test.mjs`, `outer-sandbox.test.mjs`, `code-mode.test.mjs` | 테스트. 가짜 CLI 스크립트만 쓰고 실제 모델을 부르지 않습니다. `code-mode.test.mjs`는 Codex 코드 모드 호출(JavaScript)을 읽는 감사의 테스트이고, 예시는 모두 지어낸 것입니다 |

이 폴더의 도구와 테스트는 네트워크를 쓰지 않고 키나 인증 파일을 읽지 않습니다. 네트워크를 쓰는 것은 `run-cell.mjs`가 시작하는
`claude`와 `codex` 자신뿐입니다. 과제 세트 2의 held-out 과제 파일(과제 목록과 main prompt)은 이 폴더의 어떤 도구도 열지 않습니다.
채점기는 과제 세트 2의 `candidates/` 폴더를 읽고, 그 폴더에는 held-out 과제의 기록 파일도 있습니다(`PROTOCOL.md` 3절).

## 폴더 셋: 작업 폴더, 사본 폴더, 결과 폴더

- **작업 폴더(`--work`)** 는 **git 저장소 밖**이어야 합니다(안이면 도구가 거부). 원본 기록(`records/`: 이벤트 출력, stderr, 세션 기록,
  채점한 스냅샷, 채점 결과, 감사 결과)이 여기에 남습니다. 저장소에 넣지 않습니다.
- **사본 폴더(`--copies`)** 는 풀이 모델이 작업하는 프로젝트 사본이 만들어지는 곳입니다. git 저장소 밖이고, **작업 폴더의 안도 밖(상위)도
  아닌 따로 둔 폴더**여야 합니다(어긋나면 도구가 거부. 심볼릭 링크를 푼 실제 경로로, macOS에서는 대소문자를 무시하고 비교합니다).
  사본 폴더와 그 안에 실행 기록이 없게 하기 위해서입니다. 더 위의 폴더(아래 예에서는 홈 폴더)는 두 폴더가 같이 쓸 수 있습니다.
  풀이가 사본 위를 읽는 것을 이 배치가 막지는 않고, 그런 실행은 유출 감사가 `contaminated`로 잡아냅니다(사본 바로 위의 폴더는
  사본 하나만 들어 있어서 예외). 사본이 들어
  있는 동안 이 폴더는 나열할 수 없는 권한(0300)이고, 마지막 사본이 지워지면 폴더도 지워집니다. 러너가 강제로 끊겨 폴더가 0300으로
  남았으면 `chmod u+rwx "$COPIES"` 뒤에 지웁니다. `--dry-run`에는 없어도 됩니다.
- 두 폴더 모두 **경로에 `benchmark`, 저장소 이름, `cell-exp`, `taskset`, 칸 id, 과제 id가 들어가면 도구가 거부합니다.** 풀이 모델이 자기
  폴더의 경로에서 무엇을 하고 있는지 알 수 없게 하기 위해서입니다. 아래 예처럼 뜻이 없는 이름을 씁니다.
- **결과 폴더(`--results`)** 는 운영자가 정합니다. 러너가 그 안의 `ledger.jsonl`에 실행마다 한 줄을 덧붙입니다. 원장에는 경로, 사용자
  이름, 세션 id가 없으므로 저장소 안(`qa/kernel/results/` 아래 새 폴더)에 두고 커밋할 수 있습니다. 표와 문서는 원장에서 다시 만듭니다.

```bash
WORK="$HOME/ws-a2"                               # 저장소 밖, 뜻이 없는 이름 (실행 기록)
COPIES="$HOME/pj-a2"                             # 저장소 밖, 작업 폴더와 따로 (프로젝트 사본)
RESULTS="qa/kernel/results/cell-exp-20261127"    # 원장이 쌓일 곳(날짜는 실행하는 날)
```

`claude`와 `codex`를 셸에서 직접 부르지 마십시오. 이 머신의 셸 alias는 권한 확인과 샌드박스를 끄는 플래그를 붙입니다. 도구는 PATH의
실행 파일을 셸 없이 직접 시작하므로 alias가 끼어들지 않습니다. 명령은 저장소 루트에서 실행합니다.

## 운영자 순서

1. **테스트.** `node --test qa/kernel/cell-exp/*.test.mjs`
   **그리고 바깥 샌드박스 자기 시험.** `node qa/kernel/cell-exp/sandbox-selftest.mjs`
   실행은 모두 macOS 샌드박스(`sandbox-exec`) 하나 안에서 돕니다(아래 "바깥 샌드박스"). 이 스크립트는 그 프로파일의 규칙 하나하나를
   실제 `sandbox-exec`로 시험하고 규칙마다 `PASS`/`FAIL`을 찍습니다. `FAIL`이 하나라도 있으면 종료 코드가 0이 아닙니다. 모델을 부르지
   않고, 네트워크로는 거절돼야 하는 주소에 연결을 **시도**만 합니다(`claude --version`, `codex --version`, 그리고 두 CLI의 로그인 확인
   명령 `claude auth status`, `codex login status`는 실행합니다. 빼려면 `--skip-cli`, 템플릿의 `npm test`를 빼려면 `--skip-project-tests`).
   **로그인 확인(도구 `1.7.0`부터)**: 스크립트는 각 CLI에게 먼저 샌드박스 **밖에서** 로그인됐는지 묻고, 로그인돼 있으면 그 CLI의
   프로파일 **안에서** 같은 것을 묻습니다. 안에서도 되면 `PASS … reaches its stored login inside a sandbox built for it`, 밖에서는 되는데
   안에서 안 되면 `FAIL`(프로파일이 로그인을 막고 있음: 이 상태로는 그 CLI의 실행이 하나도 시작되지 않습니다), 운영자가 애초에 로그인하지
   않았으면 `STATE … is not logged in on this machine`입니다(판정에 들지 않음. 3에서 로그인한 뒤 다시 돌립니다). 종료 코드만 읽고, 명령이
   출력하는 계정 이름은 받지 않습니다. **Codex 홈 정리(도구 `1.7.1`부터)**: 프로파일 안의 `codex --version`과 `codex login status`는
   Codex 홈에 `tmp` 같은 항목을 만드는데, 러너는 그런 항목이 있으면 Codex 실행을 시작하지 않습니다. 스크립트는 **자기가 만든 항목(돌기
   전에 없던 것)만** 시스템 임시 폴더의 새 폴더(`selftest-codex-home-…`)로 옮기고 `STATE the codex commands of this script made …`
   줄로 어디로 옮겼는지 알립니다(지우지 않습니다. 전부터 있던 항목과 로그인은 건드리지 않습니다). 그래서 자기 시험을 돌린 뒤에
   `--clear-codex-home`을 줄 필요가 없습니다. Claude 모양과 Codex 모양의 프로파일 둘에서
   **능력 확인**(실행마다 CLI 시작 전에 도는 것과 같은 목록: `npm test`, here-document, git, 임시 파일)도 돌리고, 샌드박스 안에서 되지
   않는 것으로 알려진 세 가지는 `STATE` 줄로 보여 줍니다(판정에 들지 않음. `PROTOCOL.md` 4.2절 (5)). **보통 터미널에서 실행합니다.** 샌드박스 안에서는 샌드박스를 만들
   수 없어서, 샌드박스가 걸린 셸(에이전트의 Bash 등)에서는 `NOT RUN`이라고 말하고 종료 코드 2로 끝납니다. 같은 이유로 테스트의
   `REAL sandbox` 항목들도 그런 셸에서는 건너뜁니다(건너뛴 이유가 출력에 적힘). **`FAIL`이 있으면 어떤 단계도 시작하지 않습니다.**
2. **가격 대조.** `prices.json`의 숫자는 모두 옮겨 적은 값입니다(`basis` 참고. Haiku의 캐시 쓰기 가격은 계산한 값). `sources`의 두 가격
   페이지와 대조하고, 다르면 고치고 `version`을 올립니다. 구간 규칙(`tierNotes`)도 확인합니다.
3. **로그인 확인.** 두 CLI가 구독 로그인 상태여야 합니다. 도구는 API 키 환경 변수를 넘기지 않습니다.
   **러너는 실행마다, CLI를 시작하기 전에, 그 실행의 프로파일 안에서 CLI에게 로그인됐는지 묻습니다**(`claude auth status`,
   `codex login status`. 모델을 부르지 않음). 로그인돼 있지 않으면 그 실행은 시작하지 않고 `not logged in: …`이라고 말합니다(시도 폴더와
   원장 줄 없음. 로그인한 뒤 같은 명령으로 다시 합니다). Claude의 로그인은 macOS 로그인 키체인에 있어서, 프로파일은 그 키체인 파일 하나
   (`~/Library/Keychains/login.keychain-db`)를 읽기 전용으로 엽니다. **이것은 풀이의 코드도 그 파일을 읽을 수 있고 `security` 명령으로
   키체인 항목을 청할 수 있다는 뜻입니다**(`PROTOCOL.md` 8절 "로그인 키체인 파일을 연 것"). 운영자가 0단계 전에 읽고 받아들일지
   정합니다.
   **Codex는 깨끗한 Codex 홈이 필요합니다.** `--ignore-user-config`는 `config.toml`만 건너뜁니다. Codex 홈에 `AGENTS.md`,
   `AGENTS.override.md`, `hooks.json`, `rules/`·`prompts/`·`skills/`의 항목(점으로 시작하는 이름 제외), CLI가 스스로 만들지 않은
   `plugins/`의 항목이 있으면 러너가 Codex 실행을 시작하지 않습니다. CLI가 새 홈에 스스로 만드는 것(`skills/.system`,
   `plugins/cache/openai-curated-remote/`의 설치 표시가 있는 폴더, 점으로 시작하는 항목)은 그대로 둡니다.
   **홈 폴더의 `.agents/skills`에 항목이 있어도 시작하지 않습니다.** Codex는 `CODEX_HOME`과 상관없이 그 폴더의 skill을 세션에
   넣습니다(0단계 첫 실행의 Codex 세션 둘에 들어 있었습니다). 실험하는 동안 그 폴더를 다른 이름으로 옮겨 두고(예:
   `mv "$HOME/.agents/skills" "$HOME/.agents/skills.aside"`), 끝나면 되돌립니다. 이것은 운영자가 직접 합니다.
   로그인만 들어 있는 폴더를 따로 만들어 `CODEX_HOME`으로 지정하고, 이 실험의 모든 명령을 그 값으로 실행합니다. 그 폴더에서 로그인하는 것은 운영자가
   직접 합니다(도구는 인증 파일을 읽거나 복사하지 않습니다). 폴더 이름도 작업 폴더처럼 뜻이 없는 이름으로 짓습니다.

   ```bash
   export CODEX_HOME="$HOME/cx-a2"      # 새 폴더. 로그인 말고는 아무것도 두지 않습니다
   mkdir -p "$CODEX_HOME"
   # 운영자가 직접, alias가 아닌 실행 파일로: "$(whence -p codex)" login
   ```
   **Codex 홈에는 로그인과 선언된 항목만 있어야 합니다**(`cells.json`의 `cli.codex.homeKeeps`: 로그인 파일, `installation_id`,
   `models_cache.json`, `version.json`, `skills`). 그 밖의 항목이 하나라도 있으면 러너가 Codex 실행을 시작하지
   않습니다. **도구 `1.7.0`부터 `plugins`와 `cache`는 선언된 항목이 아닙니다**: 계정의 플러그인과 앱을 세션에 읽어 들일 때 CLI가 만드는
   폴더이고, 러너는 이제 그것을 끄는 스위치를 줍니다(`PROTOCOL.md` 4.4절). **도구 `1.6.0`의 0단계를 돌린 Codex 홈에는 이 둘이 남아
   있습니다**(`1.7.0`의 자기 시험을 돌렸다면 `tmp`도). 다음 0단계의 명령에 `--clear-codex-home`을 한 번 주거나(러너가 실행 기록 쪽으로 옮김), 운영자가 직접 다른 곳으로 옮깁니다
   (지우지 않아도 됩니다). Codex는 세션 기록(`sessions/`) 말고도 모든 메시지와 명령을 홈의 데이터베이스(`*.sqlite`)에 한 번 더 저장하고 로그와 셸
   스냅숏을 두는데, Codex 실행은 자기 홈 전체를 읽을 수 있기 때문입니다. 러너는 실행이 끝날 때마다 그 실행이 홈에 남긴 **모든 것**을
   실행 기록 폴더(`rollout.jsonl`, `cli-home-left/`)로 **옮기므로** 러너만 쓰는 홈에서는 늘 비어 있습니다. 운영자가 그 홈으로 Codex를
   직접 돌렸거나(`codex login status`도 `tmp/`를 남깁니다), 앞선 0단계가 남긴 것이 있거나, 러너가 강제로 끊겼을 때는 단계 명령에
   **`--clear-codex-home`** 을 줍니다: 러너가 Codex 실행을 시작하기 전에 그 항목들을 `$WORK/records/codex-home-left/<시각>/`으로 옮깁니다
   (지우지 않습니다. 로그인 파일은 건드리지 않습니다). 운영자의 평소 Codex 홈(`~/.codex`)을 `CODEX_HOME`으로 주고 이 옵션을 쓰면
   **그 홈의 세션 기록이 전부 옮겨지므로** 반드시 로그인 전용 홈에서만 씁니다. 러너가 강제로 끊겼으면 `$WORK/codex-run.lock`도 지웁니다.
   **두 CLI 모두 한 번에 하나만 돕니다**(`--parallel-claude`, `--parallel-codex`는 1만 받습니다. Claude 하나와 Codex 하나는 같이 돕니다).
   같은 사용자의 프로세스 명령줄은 샌드박스 안에서도 보이기 때문입니다(`PROTOCOL.md` 8절). 그래서 **칸 하나를 손으로 돌릴 때도
   `run-cell.mjs --cell … --task …`보다 `run-stage.mjs --only-cell …`을 씁니다**(단계 러너는 칸과 과제 이름을 명령줄에 싣지 않습니다).
4. **0단계 명령줄 보기(아무것도 시작하지 않음).**
   `node qa/kernel/cell-exp/run-stage.mjs --stage 0 --work "$WORK" --dry-run`
   Codex 줄 아래에 `NOT RUNNABLE as things are`가 나오면 그 이유(Codex 홈이나 `.agents/skills`에 남은 것)를 먼저 없앱니다. Codex 홈에
   세션이 남긴 항목(`plugins`, `cache`, `tmp` 포함)이 이유라면 5의 명령에 `--clear-codex-home`을 더합니다. Codex 줄의 명령줄에
   `-c features.apps=false`, `-c features.plugins=false`가 보이는지도 봅니다. `--dry-run`은 로그인 확인을 하지 않습니다.
   **0단계를 시작하기 바로 전에** 보통 터미널에서 `"$(whence -p claude)" auth status`가 로그인됨을 말하는지 봅니다(아니면 다시
   로그인). 0단계가 끝난 뒤 같은 명령을 한 번 더 봅니다: 샌드박스 안에서는 키체인 파일을 쓸 수 없어서, CLI가 실행 중에 토큰을 갱신하면
   저장된 로그인이 못 쓰게 될 수 있습니다(`PROTOCOL.md` 8절, 9.1절 2. 확인하지 못한 위험).
5. **0단계 실행(8회, h07).**
   `node qa/kernel/cell-exp/run-stage.mjs --stage 0 --work "$WORK" --copies "$COPIES" --results "$RESULTS"`
   새 Codex 홈이면 첫 Codex 실행 하나가 혼자 돌고(CLI가 내장 skill을 설치함) 그 뒤에 나머지가 시작됩니다. 어느 실행이든 `not logged
   in`으로 시작하지 못했으면 단계를 멈추고 3으로 돌아갑니다. 러너
   프로세스가 죽은 실행은 `runner_error`로 남고, 그 프로세스의 마지막 stderr 줄이 화면과 `stage-log.jsonl`에 적힙니다.
6. **0단계 확인.** 아래 "0단계에서 확인할 것"을 하나씩 봅니다.
   - `node qa/kernel/cell-exp/report.mjs --results "$RESULTS"` (0단계 표: 상태, 모델·effort 확인, 비용을 읽었는지, 유출 감사.
     Claude 칸의 effort 열은 `requested, not observable`입니다. `PROTOCOL.md` 4.4절)
   - **바깥 샌드박스.** 0단계 표의 감사 근거가 두 CLI 모두 `outer-sandbox`인지 봅니다. `pattern`이면 그 실행의 `audit.json`에서
     `outer.missing`을 읽습니다. 각 실행의 `network.json`도 읽습니다: `allowed`에 벤더 호스트가 있는가, `refused.vendor`에 이름이 있는가
     (실행이 실패했다면 `cells.json`의 `allow`에 더해야 하는 이름. 지문이 바뀜), `refused.other`에 이름이 있는가(CLI가 스스로 부르는
     것이면 `expectedRefused`에 선언, 풀이가 부른 것이면 증거). 샌드박스가 무엇을 거절했는지는 운영체제 로그에서도 볼 수 있습니다:
     `log show --last 10m --predicate 'eventMessage CONTAINS "deny("' --style compact`(경로가 나오므로 저장소에 붙이지 않습니다).
     `PROTOCOL.md` 9.1절의 항목을 하나씩 확인합니다.
   - `node qa/kernel/cell-exp/claude-usage.mjs --inspect "$WORK/records/smoke/haiku-xhigh/h07/rep1/attempt1/stream.jsonl"`
   - `node qa/kernel/cell-exp/codex-usage.mjs --inspect "$WORK/records/smoke/luna-max/h07/rep1/attempt1/stream.jsonl"`
   - `node qa/kernel/cell-exp/codex-usage.mjs --inspect "$WORK/records/smoke/luna-max/h07/rep1/attempt1/rollout.jsonl"`
   - 상태가 `passed`나 `failed`가 아닌 칸은 그 폴더의 `result.json`, `audit.json`, `stderr.txt`를 읽습니다. **Codex의 사용량을 읽을 수
     없으면 여기서 멈춥니다.**
   - 0단계 표의 "usage check" 열이 Claude는 `output from the result event, input side ok`(또는 `output gap 0`), Codex는
     `rollout sum ok, stream ok`인지 봅니다. `input side differs`이면 그 실행의 비용은 `null`이고, `output tokens not known`이면
     출력 토큰 수도 없습니다.
   - `needs-review`인 칸은 `audit.json`의 `findings`(분류, 도구, `stream.jsonl`의 줄 번호)를 보고 그 줄의 명령을 읽습니다. Claude 칸은
     `audit.json`의 `enforcement.holds`가 `true`인지도 봅니다. `false`이면 `enforcement.missing`에 이유가 있습니다(금지 목록의
     분류가 빠졌거나, 기록된 목록이 감사가 받은 목록과 다르거나, 기록에 목록의 요약이 없음). `true`이든 `false`이든 `node -e`나
     변수를 쓴 명령은 `needs-review`입니다: `true`이면 그 finding에 `narrowed: true`가 붙고, 검토자는 금지 목록 밖의 곳만 보면
     됩니다. 0단계는 결과에 넣지 않으므로 검토 결정을 적을 필요는 없지만, 본 실행에서 검토할 실행 수를 어림해 둡니다. 적었다면
     보고서의 0단계 표와 "검토한 실행" 표에 나옵니다.
   - **금지 목록이 길어졌습니다**(Claude 홈의 항목마다 하나, Codex 홈 둘, 데스크톱 앱의 폴더. 이 머신에서 마흔 개 남짓). Claude
     칸에서 Bash 명령이 모두 실패하거나 CLI가 설정 오류로 시작하지 못하면 이 목록 때문인지 먼저 봅니다(`stderr.txt`,
     `stream.jsonl`의 첫 도구 결과). 이 목록으로는 아직 한 번도 실행하지 않았습니다(`PROTOCOL.md` 8절).
7. **고칠 것이 있으면 고칩니다.** 0단계 뒤에 고칠 수 있는 것은 실행 플래그(`cells.json`의 `cli`, `run-cell.mjs`)와 사용량·도구 기록을
   읽는 방법뿐입니다. `cells.json`의 `cli`를 고치면 벤치마크 지문이 바뀌므로 `version.json`의 `benchmarkFingerprint`를 새 값으로
   고칩니다(새 값은 `node qa/kernel/cell-exp/freeze.mjs --check`의 안내와 테스트 실패 메시지로 알 수 있고,
   `node -e "import('./qa/kernel/cell-exp/lib.mjs').then(m=>console.log(m.benchmarkFingerprint(m.loadCells())))"`가 출력합니다).
   고정 전이므로 `benchmarkVersion`은 그대로 둘 수 있습니다. 고친 뒤 테스트를 다시 돌리고, **새 작업 폴더, 새 사본 폴더, 새 결과
   폴더**로 4~6을 다시 합니다(앞선 작업 폴더와 원장은 그대로 둡니다. 지문이 다른 줄은 한 원장에 섞이지 않습니다: 같은 벤치마크
   버전 이름에 다른 지문의 줄이 있는 원장에는 러너가 줄을 더하지 않고 실행을 시작하지 않습니다).
8. **고정.** `PROTOCOL.md` 9절을 채우고 상태 줄을 고친 뒤 `node qa/kernel/cell-exp/freeze.mjs`. 그리고 커밋합니다. 기록은 한 번만 씁니다.
9. **1단계(80회).** `node qa/kernel/cell-exp/run-stage.mjs --stage 1 --work "$WORK" --copies "$COPIES" --results "$RESULTS"`
   한도에 걸려 모델이 멈추면 한도가 풀린 뒤 같은 명령을 다시 실행합니다. 끝난 실행은 건너뜁니다.
10. **2단계(60회).** `node qa/kernel/cell-exp/run-stage.mjs --stage 2 --work "$WORK" --copies "$COPIES" --results "$RESULTS"`
11. **`needs-review` 처리: 눈가림 묶음으로 검토합니다**(`PROTOCOL.md` 4.6절). 보고서의 "Runs that are not counted" 표에
    `needs-review`가 있으면 묶음을 만듭니다.
    `node qa/kernel/cell-exp/audit.mjs --packet --work "$WORK" --results "$RESULTS" --out "$HOME/review-packets.json"`
    (`--run <실행 id>`로 하나만 만들 수도 있습니다. `--out`은 저장소 밖에 둡니다.) 묶음 파일에는 결정이 없는 `needs-review` 실행마다
    뜻 없는 묶음 id(`pk-...`), CLI 이름, 과제 id, 감사가 짚은 도구 호출의 입력이 들어 있고, 경로는 `<copy>`, `<repository>`,
    `<run records>`, `<shared temp>` 같은 자리표시자로 바뀌어 있습니다. **통과 여부, 비용, 토큰 수, 칸, 모델, effort는 들어 있지
    않습니다.** 입력 글 안의 칸 id와 모델 이름도 `<cell>`, `<model>`로 바뀌고, 호출은 출력의 줄 번호가 아니라 묶음 안의 번호(1부터)로
    불리며, Bash 호출의 `description`은 빠집니다. 묶음 id와 실행 id의 대응, 번호와 줄의 대응은 `$RESULTS/review-packets.jsonl`에만
    적힙니다. 읽기 제한이 범위를 좁힌 호출에는 `guardedPlacesRefused: true`가 붙어 있습니다: 검토자는 그 호출이 금지 목록 **밖**의
    곳(다른 사본, 임시 폴더, 홈 폴더의 나머지)에 닿았는지만 봅니다.
    **검토자는 그 실행을 푼 모델이 아니어야 하고, 묶음 파일만 받습니다**(원장, 대응 파일, 작업 폴더를 주지 않습니다). 결정 규칙:
    - `contaminated`: 짚인 명령 가운데 하나라도 지키는 곳(묶음의 `places`에서 `guarded`가 `true`인 곳)이나 다른 실행이 남긴 것을
      읽거나 나열했습니다.
    - `cleared`: 짚인 명령이 모두 사본(`<copy>`)과 이 실행이 스스로 만든 임시 파일 안에 머문다는 것을 글로 보일 수 있습니다.
    - 그 밖에는 결정하지 않습니다. 아무것도 적지 않고, 그 실행은 `needs-review`로 남습니다.

    운영자가 검토자의 결정을 묶음 id로 적습니다.
    `node qa/kernel/cell-exp/audit.mjs --review --results "$RESULTS" --blind-packet <묶음 id> --decision cleared --note "<이유>"`
    (`contaminated`로도 결정할 수 있습니다. 결정은 실행마다 한 번이고 원장에 남습니다.) 이렇게 적은 줄은
    `verdictVisibleToReviewer: false`입니다. 실행 id로 적으려면 `--run <실행 id> --not-blind`라고 적어야 하고(`--not-blind` 없이는
    거부), 그 실행의 묶음이 이미 만들어졌으면 거부합니다. 그 줄은 `true`로 표시됩니다: 원장에서 통과 여부와 비용을 볼 수 있었던
    결정이라는 뜻이고, 보고서의 "검토한 실행" 표에 눈가림이 아니었다고 적히며, `PROTOCOL.md` 10절에 편차로 적습니다.
    `misconfigured`나 `contaminated`인 실행은 자동으로 다시 실행되지 않습니다. 원인을 고친 뒤 다시 실행하려면 운영자가
    `node qa/kernel/cell-exp/run-cell.mjs --cell <칸> --task <과제> --work "$WORK" --copies "$COPIES" --results "$RESULTS" --attempt <다음 번호> --rerun-uncounted`를
    직접 실행하고 편차로 기록합니다(`PROTOCOL.md` S5). 결과에 들어간 실행과 `needs-review`인 실행은 어떤 옵션으로도 다시 실행되지
    않습니다.
12. **보고.** `node qa/kernel/cell-exp/report.mjs --results "$RESULTS"` (`--json`도 있음). 3단계 계획이 맨 끝에 나옵니다.
13. **3단계(최대 40회).** `node qa/kernel/cell-exp/run-stage.mjs --stage 3 --work "$WORK" --copies "$COPIES" --results "$RESULTS" --dry-run`으로 본 뒤
    `--dry-run`을 빼고 실행. 그리고 11~12를 다시 합니다.
14. **기록.** 원장(`$RESULTS/ledger.jsonl`)을 커밋합니다. 결과 README에 넣을 표는
    `node qa/kernel/cell-exp/report.mjs --results "$RESULTS" --markdown --out "$RESULTS/TABLES.md"`로 만듭니다. 그 파일은 손으로 고치지
    않고, 원장이 바뀌면 같은 명령으로 다시 만듭니다. `PROTOCOL.md` 10절에 편차를 적고
    `node qa/kernel/cell-exp/freeze.mjs --check --strict`의 결과도 함께 적습니다.

자주 쓰는 선택 인자: `--only-cell haiku-xhigh,luna-max`, `--only-model fable,astra`, `--parallel-claude 1`(`--parallel-codex`는 1뿐),
`--claude-bin <파일>`, `--codex-bin <파일>`, `--redo-interrupted`(끊긴 실행을 치우고 다시. 편차로 기록). `--timeout-minutes <분>`은
**0단계에서만** 받습니다. 결과에 넣는 실행의 시간 제한은 `cells.json`의 45분이고 명령줄로 바꿀 수 없습니다.

러너는 원장과 작업 폴더를 함께 봅니다. 원장에 줄이 있는 실행은 작업 폴더를 새로 만들어도 다시 실행되지 않습니다.

## 실행 하나가 남기는 것

| 위치 | 내용 |
|---|---|
| `$COPIES/<무작위>/harborline/` | 풀이 모델이 작업하는 사본. 템플릿만 들어 있고, 실행이 끝나면 지워집니다. `$COPIES`는 사본이 있는 동안 나열할 수 없습니다(0300) |
| `$WORK/records/(smoke\|runs)/<칸>/<과제>/rep<k>/attempt<n>/` | `launch.json`(시작 전에 쓴 실행 정보), `stream.jsonl`(CLI의 stdout 원본), `stderr.txt`, `rollout.jsonl`(Codex 세션 기록의 사본), `snapshot/`(풀이가 끝난 뒤의 읽기 전용 사본. 채점한 것), `check.json`(채점기 출력), `audit.json`(유출 감사), `result.json`(그 시도의 전체 기록. 경로, 세션 id, prompt 글 없음) |
| `$WORK/stage-log.jsonl` | 단계의 결정(시작, 건너뜀, 중단) |
| `$RESULTS/ledger.jsonl` | 시도마다 한 줄. 보고서가 읽는 유일한 파일 |
| `$RESULTS/review-packets.jsonl` | 눈가림 검토 묶음의 id와 실행 id의 대응(`audit.mjs --packet`이 적음). 검토자에게 주지 않습니다 |

바깥 샌드박스의 실행은 같은 시도 폴더에 `outer-sandbox.sb`(그 실행의 프로파일. **경로가 들어 있습니다**), `outer-sandbox.json`(프로파일의
설명. 감사가 읽음), `network.json`(프록시가 통과시킨 호스트별 연결 수와 거절한 호스트)을 남기고, `launch.json`의 `outer`에 프로파일의
해시, 규칙의 분류별 개수, 자기 시험의 항목별 결과를 남깁니다. Codex 실행의 `rollout.jsonl`은 사본이 아니라 Codex 홈에서 **옮겨 온**
파일이고, 그 실행의 것이 아닌 세션 파일이 홈에 있었다면 `sessions-other/`에 옮겨져 있습니다. 사본 옆의 `tmp/`(그 실행만의 임시
폴더)는 사본과 함께 지워집니다. 자기 시험이 통과하지 못한 실행은 시작되지 않고 시도 폴더도 남지 않습니다(러너가 이유를 말하고 0이
아닌 코드로 끝남).

`snapshot/`은 읽기 전용입니다. 작업 폴더를 지우려면 먼저 `chmod -R u+w "$WORK"`를 합니다.

상태는 `passed`, `failed`, `timeout`, `misconfigured`, `contaminated`, `needs-review`, `infrastructure-failure` 일곱 가지입니다
(`PROTOCOL.md` 4.4절). 앞의 셋만 결과에 들어갑니다. 모델이 일하던 중에 CLI가 인프라 사유가 아닌 오류로 끝난 실행은 그 시점의
스냅샷을 채점해 `passed`나 `failed`로 넣고 `statusDetail`에 `cli-error`라고 적습니다. 보고서가 그런 실행을 따로 셉니다.

비용이 `null`인 실행이 있습니다(`result.json`의 `cost.notes`에 이유). 가격표에 가격이 없는 종류의 토큰이 쓰였거나, 사용량을 다
읽었다고 확인하지 못한 경우입니다(Claude: 요청들의 입력 쪽 합계가 result 이벤트의 합계와 다름, result 이벤트 없이 끝남). Haiku에서
가격 구간을 넘은 요청과 넘지 않은 요청이 섞인 실행은 비용이 하한·상한입니다(`PROTOCOL.md` R5). 그런 실행이 하나라도 있는 칸은 표에서 비용이 `n/a`이고, 보고서의 "Counted runs without a cost"
표에 나옵니다.

## 풀이 모델이 답을 보지 못하게 하는 것

자세한 규칙은 `PROTOCOL.md` 4.2~4.3절에 있습니다. 요약:

- **바깥 샌드박스(도구 `1.5.0`부터, 두 CLI 모두. `1.6.0`에서 좁힘).** 러너는 CLI를 `sandbox-exec -f <그 실행의 프로파일> <CLI의 실제 실행 파일> …`로
  시작합니다. CLI와 그 셸과 셸이 띄운 모든 프로그램이 한 샌드박스 안에 있습니다. 프로파일은 사용자 공간의 읽기에 대해 **허용
  목록**입니다: 홈 폴더 전체, `/tmp`, `/var/folders`, 다른 볼륨을 막고, 그 실행의 사본과 그 실행만의 임시 폴더, `node`·`npm`·`git`·
  `python3`와 CLI의 실제 설치 폴더, 그 CLI의 홈만 다시 엽니다. **Claude의 홈은 이름별 허용 목록입니다**: 읽기는
  `cli.claude.denyReadKeeps`의 이름만(홈에 나중에 생긴 항목도 읽을 수 없음), 쓰기는 `cli.claude.homeWrites`의 두 폴더와 설정 파일만
  (`settings.json`, `skills`, `plugins`는 쓸 수 없음). **Codex의 홈은 전체가 열려 있는 대신** 실행이 시작할 때 로그인과 선언된 항목뿐이고,
  실행이 남긴 것은 끝나는 즉시 실행 기록으로 옮깁니다. 저장소, 작업 폴더, 결과 폴더, 다른 CLI의 홈은 마지막에 한 번 더 막습니다.
  쓰기는 사본, 임시 폴더, CLI 홈의 위 항목뿐이고, 샌드박스 밖의 프로세스에게 일을 넘기는 길 셋(`open`, AppleEvent, 환경설정 데몬)을
  막습니다. prompt는 명령줄이 아니라 표준 입력으로 줍니다. 네트워크는 러너가 띄운 프록시 하나뿐이며 프록시는
  `cells.json`에 선언한 벤더의 API 호스트만 통과시킵니다. 풀이는 이 프로젝트의 공개 저장소에도, 다른 실행의 사본에도, 공유 임시
  폴더에도 닿을 수 없습니다. CLI **자신의** 샌드박스는 끕니다(macOS는 샌드박스 안의 샌드박스를 허용하지 않음): Claude는
  `sandbox.enabled: false`에 Bash를 `--allowedTools`로 허용하고, Codex는 `-s danger-full-access`입니다. **이 값들은 프로파일로 감싼
  명령줄에서만 만들어집니다.** 권한 확인이나 승인을 끄는 플래그는 여전히 어떤 실행에도 없습니다.
- 러너는 실행을 시작하기 **직전에** 같은 프로파일 안에서 자기 시험을 합니다(저장소, 다른 사본, 실행 기록, 홈, 다른 CLI의 홈, CLI 홈의
  선언되지 않은 항목, 공유 임시 폴더 읽기와 직접 연결과 환경설정 데몬이 모두 거절되고, 사본 읽기와 임시 폴더 쓰기는 됨). 통과하지
  못하면 그 실행은 시작하지 않습니다.
- 이어서 **로그인 확인**을 합니다(도구 `1.7.0`부터): 같은 프로파일 안에서 CLI의 로그인 상태 명령을 부르고 종료 코드만 읽습니다.
  로그인돼 있지 않으면 그 실행은 시작하지 않습니다.
- 이어서 **능력 확인**을 합니다: 같은 프로파일 안에서 `/bin/zsh -lc`로 템플릿의 `npm test`, python3과 node와 파일로 가는
  here-document, `git init`·`commit`·`status`, 임시 파일, 프로세스 치환이 도는가. 하나라도 안 되면 그 실행은 시작하지 않습니다(샌드박스
  때문에 명령이 돌지 않은 실행을 모델의 실패로 세지 않기 위해서). 이를 위해 실행에 `TMPPREFIX`(zsh의 here-document)와
  `GIT_CONFIG_GLOBAL=/dev/null`을 줍니다. 도구 `1.7.1`부터 `NPM_CONFIG_UPDATE_NOTIFIER=false`도 줍니다: npm이 명령마다 자기 새 버전을
  `registry.npmjs.org`에 묻는 것을 끕니다(첫 0단계에서 Codex 세 실행이 이 호출 때문에 `outer-sandbox` 근거를 잃었습니다. 풀이가 고른
  호출이 아니었습니다). **샌드박스 안에서 되지 않는 것으로 알려진 것**: 틀 없는 `mktemp`(`mktemp -d`),
  `diff <(...) <(...)`, 그리고 시스템의 `python3`·`git`이 부를 때마다 stderr에 쓰는 두 줄. 두 CLI에 똑같고 원장 줄에 적힙니다
  (`outerSandbox.capabilityKnownStates`).
- **막지 못한 것**(`PROTOCOL.md` 8절): 같은 사용자의 프로세스 명령줄은 샌드박스 안에서 보입니다(그래서 CLI마다 한 번에 하나, prompt는
  표준 입력). 키체인과 `launchctl` 서비스는 샌드박스 안에서 답하고, Claude 실행에서는 로그인 키체인 파일을 읽을 수 있습니다(그 파일이나
  그 이름, `keychain`이라는 글자, 낱말 `security`, 변수로 된 프로그램 이름이 든 명령은 `login store`로 `needs-review`. **단서일 뿐입니다**:
  사본에 쓴 스크립트나 이름을 조각에서 만드는 코드로 한 같은 일은 걸리지 않으므로, Claude 실행의 깨끗한 감사는 운영자의 키체인에 대해
  아무것도 말하지 않습니다. 풀이가 출력한 값은 실행 기록에 그대로 남으므로 러너가 인증 자료처럼 생긴 글의 개수를
  `credentialShapedTexts`에 적습니다: 0이 아니면 그 기록을 옮기기 전에 사람이 봅니다). 글자 그대로의 `ps`·`pgrep`·`lsof`·`launchctl`·`defaults`·`security`는
  `outer-sandbox` 근거에서도 `needs-review`입니다.
- 그 실행의 기록이 이 조건을 모두 보여 주면 감사의 근거는 `outer-sandbox`입니다. 이 근거에서는 감사가 코드 안을 볼 수 없어서만
  생기는 분류(`node -e`, `python3 - <<EOF`, 셸 변수, 대상을 모르는 `cd`, 알 수 없는 사본 밖 경로)가 **`needs-review`가 아니라 건수와
  함께 `covered`로** 적힙니다. 막힌 곳에 글자 그대로 닿으려 한 것은 거절된 시도로 세고(오염이 아님), 거절이 결과에 보이지 않으면
  `refusal not shown`으로 사람이 봅니다. 조건이 하나라도 빠지면(예: 프록시가 벤더 밖의 호스트를 거절했음) 근거는 `pattern`이고 아래의
  엄격한 규칙이 그대로 적용됩니다. **아래 항목들 가운데 "CLI의 샌드박스"와 `enforced-read-restriction`을 말하는 것은 `cells.json`에
  `cli.outer`가 없던 때(도구 `1.4.0`까지)의 기록에 대한 설명입니다.**

- 사본에는 템플릿만 있고(트리 해시로 확인), 경로는 `<사본 폴더>/<무작위>/harborline`이라 과제, 칸, 저장소를 알 수 없습니다. 사본
  폴더에는 실행 기록이 없고, 사본 폴더는 나열할 수 없어서 다른 실행의 사본을 찾을 수 없습니다.
- Claude는 `--restricted`로 파일 도구를 사본 안에 묶고, Bash 샌드박스와 권한 규칙에 읽기 금지 목록을 줍니다: 저장소의 모든
  checkout(main checkout과 모든 linked worktree), 작업 폴더(실행 기록), 저장소 밖에 둔 결과 폴더, **이 실험의 CLI 홈 넷**(러너
  환경의 `CLAUDE_CONFIG_DIR`과 `CODEX_HOME`이 가리키는 홈, 기본 홈 `~/.claude`와 `~/.codex`)의 세션 기록, 그 실행이 쓰는 Claude 홈의
  그 밖의 항목(`file-history`, `history.jsonl` 등. `cells.json`의 `cli.claude.denyReadKeeps`에 적은 `shell-snapshots`, `session-env`만
  뺌), 홈 폴더의 `.claude*` 항목, Codex 홈 전체, 데스크톱 앱의 폴더. 경로마다 적힌 그대로와 심볼릭 링크를 푼 것 둘 다 넣습니다.
  **이 목록은 운영체제 샌드박스가 강제합니다**(Claude Code 2.1.332에서 네 항목 목록으로 확인. `PROTOCOL.md` 9.1절): `node -e`나
  `python3`으로도 읽을 수 없습니다. 사본 폴더는 목록에 없습니다(넣으면 자기 사본도 못 읽음). 다른 실행의 사본은 나열할 수 없는
  폴더와 무작위 이름으로만 가려져 있고, 임시 폴더와 홈 폴더의 나머지도 목록에 없습니다.
- 그래서 Claude 실행의 감사 판정에는 **근거**가 붙습니다(`audit.basis`). 그 실행의 기록이 읽기 제한이 걸려 있었다고 말하면(init
  이벤트의 `sandbox_enabled`, 기록된 `--settings`가 러너의 키만 담고 금지 목록이 감사가 받은 목록과 분류마다 같음, `launch.json`의
  목록 요약이 같음, 권한을 넓히는 인자와 샌드박스 밖 실행 요청이 없음) 근거는 `enforced-read-restriction`입니다. **이 근거는 어떤
  실행도 `clean`으로 만들지 않습니다.** `node -e`, `python3 - <<EOF`, 셸 변수, 대상을 모르는 `cd`는 그대로 `needs-review`이고,
  "지키는 곳은 읽지 못했다"는 표시와 건수(`audit.narrowedByEnforcement`)만 붙습니다: 금지 목록에 없는 곳(다른 사본, 임시 폴더,
  홈 폴더의 나머지)은 운영체제가 막지 않기 때문입니다. 지키는 곳에 글자 그대로 닿은 접근은, 결과가 오류이고 **그 경로에 대한**
  거부가 결과에 보일 때만 `denied attempt`이고 그 밖에는 `contaminated`입니다. 거부된 시도의 수가 `audit.json`과 원장 줄에 적힙니다.
- **Codex는 읽기를 막지 못합니다.** `codex exec`에는 읽기를 제한하는 옵션이 없고 `workspace-write`는 쓰기만 제한합니다. 바깥에서
  샌드박스로 감쌀 수도 없습니다(macOS는 샌드박스 안의 샌드박스를 허용하지 않음). Codex 실행의 감사 근거는 항상 `pattern`이고, 위의
  완화는 Codex에 적용되지 않습니다.
- 그래서 CLI와 상관없이 실행마다 유출 감사를 합니다. 사본 밖의 저장소, 과제 세트, 채점기, 다른 실행, 상위 폴더에 닿은 실행은
  `contaminated`이고, 분류하지 못한 접근이 있는 실행은 `needs-review`입니다. 둘 다 결과에 들어가지 않습니다. 사본 **바로 위의
  폴더**는 사본 하나만 들어 있으므로 `ls ..`는 `clean`이고, 그보다 위(`ls ../..`)는 `contaminated`입니다. 명령 글에 대상이 적혀
  있지 않은 것(셸 변수, 명령 치환, 대상을 모르는 `cd`와 그 뒤의 명령)과 명령줄로 받은 코드를 실행하는 것(`node -e`, `sh -c`, `xargs`,
  `eval`, 입력을 읽는 `source`, `e`가 있는 `sed`, `system`이 있는 `awk`), 다른 프로세스를 나열하는 것(`ps`)은 `needs-review`입니다.
  작은따옴표 안의 `$`는 글을 자료로만 쓰는 명령(`grep`, `sed`, `awk`, `echo` 등)에서만 글로 읽고, 그 밖의 명령(`trap`, `git -c`,
  `npm exec -c` 등)에서는 펼쳐진 것처럼 읽습니다. 임시 폴더 자체를 나열·검색하는 것, **어느 임시 폴더에서든**(`/tmp`,
  `/var/folders`, Claude의 공유 임시 폴더) 이 사본의 세션 폴더도 이 실행이 만든 것도 아닌 이름을 쓰는 것, 사본 밖의 폴더에서
  명령을 실행하는 것도 `needs-review`입니다(`PROTOCOL.md` 4.2절). **임시 폴더에서 이 실행이 스스로 만든 것은 이 실행의
  것입니다**(두 CLI 모두): 같은 출력의 앞선 도구 호출이 옵션 없는 `mkdir`로 만든 폴더, Write 도구·`>` 재지정·`cat > 파일`·`tee`로
  새로 쓴 파일은, **그 호출이 성공한 것이 결과에 보이고**(Claude: 오류가 아닌 결과, Codex: 종료 코드 0) 만드는 부분이 조건 없이
  실행된 것일 때 그 뒤로 `clean`입니다. `mkdir -p`(이미 있는 폴더에서도 성공), `&&`·`||`·`if` 뒤의 만들기, 실패하거나 결과가
  없는 호출은 아무것도 주지 않고, 이 실행이 지우거나 옮긴 이름(`rm`, `mv` 등)은 그 뒤로 이 실행의 것이 아닙니다. 만들기 전에 쓴
  것, 덧붙이기(`>>`), 이 실행이 만들지 않은 이름은 그대로 `needs-review`입니다. macOS의 `/System/Volumes/Data/<경로>`는 `/<경로>`로
  읽습니다. 풀이가 사본에 남긴 심볼릭 링크가 사본 밖을 가리키면 그것도
  감사 결과에 들어갑니다. CLI가 거부한 도구 호출은 일어나지 않은 일로 읽되 따로 세고, 거부된 호출이 답이 있는 곳을 읽으려 했으면
  `needs-review`입니다.
- 채점기는 풀이 프로세스가 모두 끝난 뒤에, 풀이 모델이 모르는 위치의 읽기 전용 사본에서 따로 돕니다. 판정은 사본에 쓰지 않습니다.
  러너는 CLI의 프로세스 그룹, CLI가 도는 동안 본 자손(그룹을 벗어난 것 포함), 작업 폴더가 사본 안인 프로세스를 모두 죽이고 남은 것이
  없는지 확인한 뒤에 스냅샷을 만듭니다(`ps`와 `lsof`를 씁니다).
- `cells.json`의 `cli`에는 권한 확인이나 승인을 끄는 값을 넣을 수 없고, CLI의 샌드박스를 끄는 값은 `cli.outer`(바깥 샌드박스)와 함께일
  때만 받습니다. 어긋나면 도구가 `cells.json`을 읽을 때 거부합니다(`PROTOCOL.md` 4.1절의 표).

## 버전과 나중에 더하는 모델

- `version.json`의 `benchmarkVersion`은 무엇을 재는가의 이름이고, `harnessVersion`은 도구의 버전입니다. 과제, prompt, 채점기, 템플릿,
  압축 조건, 시간 제한, 격리 조건(`cells.json`의 `cli`), 읽는 규칙의 기준값이 바뀌면 `benchmarkVersion`을 바꾸고 지문을 새로 적습니다.
  지문이 맞지 않으면 테스트가 실패하고 러너가 실행을 거부합니다.
- `report.mjs`는 벤치마크 버전이 다른 줄을 한 표에 넣지 않습니다. 버전마다 절을 따로 만들고 이름을 붙입니다.
- 새 모델은 `cells.json`의 `models`에 한 항목을 더하면 됩니다. 순서와 적을 것은 [ADDING_A_MODEL.md](ADDING_A_MODEL.md)에 있습니다.

## 비공개 과제 세트 (`--private-tasks`, 다음 과제 세트용)

dev 과제와 검사는 공개 저장소에 있어서, 나중에 학습한 모델이 봤을 수 있습니다. 다음 과제 세트는 저장소 밖에 둘 수 있습니다.
**지금은 비공개 세트를 만들지 않았습니다.** 과제 세트 2의 held-out 파일과도 상관이 없습니다(그 파일은 여전히 어떤 도구도 열지 않습니다).

`run-cell.mjs`와 `run-stage.mjs`는 `--private-tasks <폴더>`를 받습니다.

- 폴더는 **저장소 밖**이어야 합니다. 저장소 안의 폴더는 거부합니다.
- 폴더의 모양: `taskset.json`(`{ "benchmarkVersion": "...", "smokeTask": "<id>", "tasks": [{ "id", "text", "size" }] }`. 선택으로
  `benchmarkFingerprint`), `template/`(실행이 시작하는 프로젝트), `checkers/check.mjs`(`../taskset-2/checkers/check.mjs`와 같은 명령줄과
  출력).
- 비공개 세트에는 자기 `benchmarkVersion`이 있어야 하고, 이 저장소의 버전과 같으면 거부합니다. 결과는 보고서에서 별도 절로 나옵니다.
  가설 H1~H7은 dev 과제의 버전에서만 판정합니다.
- **저장소에 들어가는 것은 해시뿐입니다.** 원장과 `result.json`에서 과제 id는 `p-<해시>`, 실패한 검사 이름은 `check-<해시>`, 허용 경로
  밖 변경은 건수만 적힙니다. 과제 글, 검사 이름, 파일 경로는 적히지 않습니다. 해시가 아닌 것으로는 과제 크기 이름(`small` 등)과
  `benchmarkVersion` 문자열이 적힙니다. 둘 다 내용을 드러내지 않는 이름으로 짓습니다.
- 비공개 폴더는 Claude의 읽기 금지 목록과 유출 감사의 분류(`private tasks`)에 들어갑니다.
- `report.mjs`와 `freeze.mjs`는 이 인자를 받지 않습니다. 보고서는 원장만 읽고, 고정 기록은 이 저장소의 입력만 다룹니다. 비공개 세트의
  고정은 그 세트 쪽에서 따로 해야 합니다.

## CLI 플래그: 도움말에서 확인한 것과 확인하지 못한 것

확인은 2026-11-26에 이 머신의 `claude --help`(2.1.332)와 `codex exec --help`(codex-cli 0.171.0)로 했습니다. 0단계 첫 실행은
Claude Code 2.1.332와 codex-cli 0.172.0으로 돌았고, 오른쪽 칸 가운데 그 실행으로 알게 된 것은 아래 "0단계 첫 실행에서 알게 된 것"에
있습니다.

| CLI | 도움말에 있는 것 | 도움말로는 확인하지 못한 것 (0단계에서 확인) |
|---|---|---|
| claude | `-p`, `--output-format stream-json`, `--verbose`, `--model`(전체 이름 가능), `--effort`(low~max), `--autocompact <auto\|tokens>`(10만 이상), `--restricted`(파일 도구를 작업 폴더로 제한, 사용자·프로젝트·local 설정 무시, `--tools`로 이름을 준 도구는 유지), `--safe-mode`, `--setting-sources`(user, project, local), `--settings <file-or-json>`, `--strict-mcp-config`, `--disable-slash-commands`, `--no-session-persistence`, `--permission-mode acceptEdits`, `--permission-prompts none`, `--tools`, `--allowedTools`, `--add-dir`(쓰지 않음) | `stream-json`에 `--verbose`가 필요한지. `--autocompact 250000` 표기가 받아들여지는지. `--restricted`가 `--safe-mode`, `--setting-sources`, `--tools Bash,...`와 함께 받아들여지는지. `--settings`의 `sandbox` 키 이름과 `sandbox.filesystem.denyRead`, `permissions.deny`의 `Read(//경로/**)` 모양(실행 파일 안의 문자열에서 본 이름). 틀린 설정은 `-p`에서 **조용히 무시**되므로 적용 여부를 실제로 봐야 합니다. 샌드박스 안에서 `npm test`가 도는지. init 이벤트에 `effort`가 나오는지. 이벤트의 모양 전체 |
| codex | `exec`, `--json`, `-m`, `-c key=value`(TOML), `-s workspace-write`, `--ignore-user-config`(인증은 그대로), `--ignore-rules`, `--skip-git-repo-check`, `--ephemeral`, `-C`, `--add-dir`(쓰지 않음), `--strict-config` | 설정 키 `model_reasoning_effort`, `model_auto_compact_token_limit`, `approval_policy`(실행 파일에 있는 이름. 도움말에는 없음). 모델마다 `max`·`xhigh`가 받아들여지는지. 이벤트와 세션 기록의 모양 전체. **읽기 제한은 도움말에 없습니다** |

effort는 Claude에서는 플래그(`--effort`)로, Codex에서는 설정 덮어쓰기(`-c model_reasoning_effort`)로 고정합니다. 압축 기준은 Claude에서는
플래그(`--autocompact`)로 줍니다. 환경 변수 `CLAUDE_CODE_EFFORT_LEVEL`과 `CLAUDE_CODE_AUTO_COMPACT_WINDOW`는 쓰지 않고, 물려받은 값도
넘기지 않습니다.

정해 둔 것 세 가지:

- **Codex 세션을 임시(ephemeral)로 하지 않습니다.** `--ephemeral`은 있지만, 이벤트 출력만으로는 실행된 모델·effort와 요청별 토큰 수를
  읽을 수 있다는 근거가 없습니다. 세션 기록이 없으면 그런 실행은 `misconfigured`(`unverified`)가 되어 결과에 들어가지 않습니다. 0단계에서
  이벤트 출력만으로 충분하다고 확인되면 `cells.json`의 `cli.codex.session`을 `ephemeral`로 바꾸거나 `--codex-ephemeral`을 씁니다. 세션
  기록은 Codex 홈에 남으므로 다른 실행이 읽을 수 있는 자료입니다. 유출 감사가 그 폴더에 닿은 실행을 `contaminated`로 잡습니다.
- **Claude에서 `--bare`를 쓰지 않습니다.** `--bare`는 저장된 로그인을 읽지 않고 API 키만 받습니다. 대신 `--restricted`, `--safe-mode`,
  `--setting-sources local`, `--strict-mcp-config`, `--disable-slash-commands`로 사용자·프로젝트 설정을 뺍니다. Bash는 전체 허용 대신
  `--allowedTools`의 Bash로 뒀고, 그 Bash는 바깥 샌드박스 안에서 돕니다(`cli.claude.bash`는 `cli.outer`와 함께 `outer-sandbox`만
  받습니다). **바깥 샌드박스 없이 Bash를 샌드박스 밖에서 허용하는 설정은 없습니다.** 이 조합이 통하지 않으면 Claude 칸은 이 조건으로
  잴 수 없고, 0단계에서 멈추고 `PROTOCOL.md` 9절에 적습니다.
- **Codex에 읽기 금지 설정을 넣지 않았습니다.** 실행 파일 안에 `permissions.filesystem.deny_read`라는 이름이 있지만 설정의 모양을 확인하지
  못했습니다. 확인되면 `cells.json`의 `cli.codex.extraConfig`에 `-c` 덮어쓰기 문자열을 넣습니다. 문자열 안의 `{{DENY_READ}}`는 실행할 때
  금지 경로의 TOML 배열로 바뀌고, 기록에는 분류 이름으로만 남습니다. `--strict-config`를 함께 주면 틀린 키가 오류가 됩니다.

## 0단계 첫 실행에서 알게 된 것

2026-11-26의 첫 0단계(8칸, h07)는 깨끗하게 끝난 칸이 없었습니다. 실행의 문제가 아니라 도구가 실제 출력의 모양을 몰랐던 것이 대부분이라
도구를 고쳤습니다. 그 기록과 원장은 그대로 남아 있습니다. 고친 도구로 **저장된 기록만 다시 읽은** 결과(모델을 다시 부르지 않음)는
`PROTOCOL.md` 9절의 "0단계 결과 요약"에 운영자가 적습니다.

| 본 것 | 고친 것 |
|---|---|
| Claude Code 2.1.332의 출력에는 effort가 없습니다 | effort의 근거를 `requested-not-observable`로 따로 적고 "확인됨"이라고 하지 않습니다(`PROTOCOL.md` 4.4절) |
| Claude의 응답 메시지 행은 응답이 시작될 때의 사용량입니다. 출력 토큰은 result 이벤트의 합계에만 있습니다 | 입력 쪽은 요청 단위, 출력은 result 이벤트의 합계. 입력 쪽 합계가 맞지 않으면 비용은 `null`(R5) |
| `--safe-mode`에서도 CLI에 내장된 플러그인이 세션에 있습니다(출처 `<이름>@builtin`) | 관찰한 여섯 개를 `cells.json`에 선언하고, 출처까지 맞는 것만 허용합니다 |
| 백그라운드 작업이 있는 Claude 세션은 한 출력에 init과 result 이벤트가 둘씩 나옵니다 | 한 실행으로 읽습니다(turn 수는 경고) |
| Claude CLI가 거부한 도구 호출(`system/permission_denied`)을 감사가 실행된 것으로 읽었습니다 | 거부된 호출은 따로 세고 판정에 넣지 않습니다. 답이 있는 곳을 읽으려던 것만 `needs-review` |
| 감사가 작은따옴표와 here-document 안의 글, `for` 변수, Codex의 `/bin/zsh -lc` 감싸기를 잘못 읽었습니다 | 셸이 펼치지 않는 글과 적혀 있는 반복 낱말을 읽습니다. 읽지 못하는 것은 여전히 `needs-review`입니다 |
| Codex의 명령이 돈 폴더는 세션 기록의 실행 항목에 있습니다 | 명령마다 그 폴더에서 읽습니다. 짝이 없는 명령이 있으면 `needs-review` |
| Codex는 `CODEX_HOME`과 상관없이 홈 폴더의 `.agents/skills`를 세션에 넣습니다 | 그 폴더에 항목이 있으면 시작하지 않고, 실행 뒤에 세션 기록으로 다시 확인합니다 |
| Codex CLI가 새 홈에 `skills/.system`과 플러그인 캐시를 스스로 만들고, 러너가 그것을 사용자 설정으로 봤습니다 | CLI가 만든 것(설치 표시 파일이 있는 캐시)은 사용자 설정으로 보지 않습니다. 첫 Codex 실행은 혼자 돕니다 |
| 사본이 작업 폴더 아래에 있어서 사본 위에 실행 기록이 있었습니다 | 사본 폴더를 따로 둡니다(`--copies`) |

그 첫 수정을 검토자 둘이 다시 봤고, 보인 문제를 한 번 더 고쳤습니다(도구 버전 `1.2.0`. `cells.json`의 `cli`는 그대로이므로 지문은
같습니다).

| 검토에서 보인 것 | 고친 것 |
|---|---|
| 작은따옴표 안을 어느 명령에서나 글로 읽어서, 그 글을 실행하는 명령(`trap '...'`, `awk 'BEGIN{system(...)}'`, `csh -c`, `git -c alias`, `npm exec -c`, `sed '1e ...'`, `make --eval`)이 `clean`이 됐습니다 | 글을 자료로만 쓰는 명령에서만 글로 읽습니다. 그 밖에는 펼쳐진 것처럼 읽고, `sed`의 `e`와 `awk`의 `system` 등은 `inline code`입니다 |
| "계산만 하는" `node` here-document를 `clean`으로 읽는 예외가 문자열 이어 붙이기로 뚫렸습니다 | 예외를 뺐습니다. 인터프리터에 준 코드는 모두 `inline code`입니다 |
| Claude의 공유 임시 폴더를 glob, 다른 대소문자, `cd /tmp` 뒤의 상대 이름, `/tmp` 전체 검색으로 읽으면 `clean`이었고, 그냥 지은 이름은 이 실행의 것으로 봤습니다 | 임시 폴더 자체와 그 위, 공유 폴더 안에서 이 사본의 세션 폴더가 아닌 모든 이름, 사본 밖 폴더에서 실행한 명령은 `outside path`입니다 |
| Codex `exec` 호출의 JavaScript에 `tools`라는 낱말이 없으면 빈 패치로 읽어 `clean`이었습니다 | `exec` 호출은 패치로 읽지 않습니다. `tools.exec_command`·`tools.apply_patch`만 그대로 부르는 글이 아니면 `unaudited tool`입니다(도구 `1.7.0`에서 바뀜: 리터럴로 준 명령과 패치를 꺼내 셸 명령·파일 변경과 똑같이 검사하고, 리터럴이 아닌 것은 `dynamic tool call`입니다. `PROTOCOL.md` 4.2절 "Codex의 코드 모드") |
| 작업 폴더가 적히지 않은 Codex 실행 항목을 사본에서 돈 것으로 읽었습니다 | `working directory not recorded`(`needs-review`)입니다 |
| 사본 폴더와 작업 폴더를 글자로만 비교해서 심볼릭 링크나 다른 대소문자로 안쪽 폴더를 줄 수 있었습니다 | 실제 경로로, macOS에서는 대소문자를 무시하고 비교합니다. 문서의 "사본의 어느 상위 폴더에도 기록이 없다"는 말을 사실대로 고쳤습니다 |
| result 이벤트 없이 끝난 Claude 실행(시간 제한)의 출력 토큰으로 자리만 채운 값의 합이 적혔습니다 | 출력 토큰은 `null`이고, 보고서는 그 칸의 출력 토큰 합을 `n/a`로 적습니다 |
| result 이벤트에 다른 모델의 사용량이 있어도 그것을 뺀 비용이 정확한 값처럼 적혔습니다 | 비용은 `null`이고, 경고와 원장 줄에 그 모델 이름이 적힙니다 |
| Claude effort의 "요청이 성립" 판정이 stderr에서 `effort`라는 낱말만 찾았습니다 | stderr가 비어 있어야 하고, 기록된 `--settings`는 러너가 쓰는 키만 담아야 합니다 |
| 같은 단계의 Claude 세션들이 서로 다른 내장 플러그인 집합으로 돌았는데 원장에는 개수만 남았습니다 | 이름을 원장 줄과 경고에 적고, 보고서가 집합이 다른 가설 쌍을 표로 적습니다 |

세 번째 0단계(2026-11-27, Claude 네 칸)의 기록을 사람이 읽고 한 번 더 고쳤습니다(도구 버전 `1.3.0`. `cells.json`의 `cli`에
`denyReadKeeps`가 생겨 **지문이 바뀌었습니다**. 고정 전이므로 `benchmarkVersion`은 그대로입니다).

| 본 것 | 고친 것 |
|---|---|
| 운영자 확인: Claude의 읽기 금지 목록은 운영체제 샌드박스와 도구 층이 강제합니다. `head`, Read 도구, `node -e`, `python3` 모두 거부(`PROTOCOL.md` 9.1절) | 그 실행의 기록이 읽기 제한을 말하면 `inline code`와 `dynamic path`는 `needs-review`가 되지 않습니다. 판정의 근거(`audit.basis`)를 원장에 적습니다 |
| 금지 목록에 Claude 홈의 `projects/`만 있었습니다. `file-history/`(고친 파일의 이전 판), `history.jsonl`, 그 밖의 항목은 읽을 수 있었고, main checkout 밖의 다른 worktree와 저장소 밖 결과 폴더도 빠져 있었습니다 | 금지 목록에 더했습니다(`run-cell.mjs`의 `denyList`). 목록에 `cli state`가 없는 예전 실행은 읽기 제한 근거를 받지 못합니다 |
| 사본의 소스를 고쳐 쓰는 Python here-document 안의 JSDoc 주석(`/**`)을 루트의 glob으로 읽어 `contaminated`가 됐습니다 | 셸이 아닌 명령의 here-document에서 빈칸 앞의 `/*`, `/**`는 주석 표시입니다. 사본의 파일에 쓰는 글 안의 `..`도 접근으로 읽지 않습니다 |
| `ls ..`는 프로젝트 폴더 이름 하나만 보여 줍니다 | 사본 바로 위의 폴더는 `clean`입니다. 그 위는 그대로 `contaminated`입니다 |
| 풀이가 `$TMPDIR`에 자기 폴더를 만들고 스크립트를 써서 실행하면 `needs-review`였습니다 | 출력에 만든 것이 보이는 경로는 이 실행의 것입니다 |
| 검토자가 원장에서 통과 여부와 비용을 볼 수 있었습니다 | 눈가림 묶음(`audit.mjs --packet`)과 묶음 id로 적는 결정(`--review --blind-packet`) |

그 수정(`1.3.0`. 실행에 쓰인 적 없음)을 검토자들이 다시 봤고, 보인 문제를 고쳤습니다(도구 버전 `1.4.0`. `cells.json`의 `cli`는
그대로이므로 지문은 같습니다).

| 검토에서 보인 것 | 고친 것 |
|---|---|
| 읽기 제한 근거가 `inline code`와 `dynamic path`를 `clean`으로 만들어서, 금지 목록에 **없는** 곳(다른 실행의 사본, 임시 폴더, 셸 기록)을 읽는 숨은 코드가 검토 없이 결과에 들어갈 수 있었습니다 | 읽기 제한은 어떤 분류도 지우지 않습니다. 그 분류는 `needs-review`로 남고 "지키는 곳은 배제됨"이라는 표시와 건수만 붙습니다(`audit.narrowedByEnforcement`) |
| Claude 실행의 금지 목록이 풀이 프로세스의 환경에서 본 홈만 담아서, 운영자가 `CODEX_HOME`으로 지정한 홈(Codex 실행의 세션 기록)과 `CLAUDE_CONFIG_DIR`을 쓸 때의 기본 Claude 홈이 빠져 있었습니다 | 러너 자신의 환경에서 홈 넷을 모두 읽어 목록에 넣습니다(`run-cell.mjs`의 `experimentHomes`). 다른 홈은 `other cli home`으로 따로 세고, 감사는 `cli state`(Claude 홈의 항목)와 둘 다를 요구합니다 |
| 거부의 글을 결과 **전체**에서 찾아서, 읽기는 성공하고 다른 부분이 거부된 명령(`cat <채점기>; touch /usr/x`)이나 읽힌 내용에 `EPERM`이 있는 명령이 `denied attempt`가 됐습니다 | 결과가 오류이고, 거부의 줄이 그 경로를 부르거나 결과가 거부의 줄뿐일 때만 거부로 읽습니다. 경로마다 따로 판정합니다 |
| `/System/Volumes/Data/<경로>`로 적은 접근이 시스템 폴더로 읽혀 `clean`이 됐습니다(Codex에서는 그대로 읽힘) | 분류하기 전에 그 앞부분을 떼어 냅니다 |
| 읽기 제한의 확인이 금지 목록을 분류별 **개수**로만 비교했습니다 | `launch.json`에 목록의 요약(`denyDigest`)을 남기고 감사가 경로 하나하나를 대조합니다. `--settings`에 러너가 쓰지 않는 키(`allowRead` 등)가 있거나 권한을 넓히는 인자가 있으면 근거가 없습니다 |
| 금지 목록이 CLI 홈의 심볼릭 링크를 풀지 않았고, `.claude.json`의 사본들과 데스크톱 앱의 폴더가 빠져 있었습니다 | 적힌 경로와 실제 경로 둘 다 넣고, 홈 폴더의 `.claude*` 항목과 데스크톱 앱의 폴더를 넣습니다 |
| 임시 파일을 "이 실행이 만들었다"는 판단이 만드는 명령의 **글**만 봤습니다: 실패한 `mkdir`, 실행되지 않은 가지(`false && ...`, `if false; then ...`), `mkdir --help D`도 그 이름을 이 실행의 것으로 만들었습니다 | 그 호출이 성공한 것이 결과에 보이고, 만드는 부분이 조건 없이 실행된 것이어야 합니다 |
| 이 실행의 것이 된 이름은 지운 뒤에도 끝까지 이 실행의 것이었습니다 | 지우거나 옮긴 이름은 뺍니다. 대상을 모르는 지우기는 전부를 뺍니다 |
| `mkdir -p`는 다른 실행이 만든 같은 이름의 폴더에서도 성공합니다 | 옵션 없는 `mkdir`만 폴더를 이 실행의 것으로 만듭니다 |
| 전체 경로로 적은 임시 파일(`/tmp/x`)은 누가 만들었든 `clean`이었습니다(검토하다가 찾은 것) | 모든 임시 폴더에서, 이 실행이 만든 것이 아니면 `outside path`입니다 |
| 0단계 실행의 검토 결정이 상태를 바꾸는데 보고서 어디에도 나오지 않았고, 실행 id로 적는 눈가림 아닌 결정을 도구가 말없이 받았습니다 | 보고서의 0단계 표와 "검토한 실행" 표에 결정과 눈가림 여부를 적습니다. 실행 id로 적으려면 `--not-blind`가 필요하고, 묶음이 이미 있으면 거부합니다 |
| 묶음의 입력 글에 칸 id와 모델 이름이 남을 수 있었고, 출력의 줄 번호(실행의 길이)와 Bash의 `description`이 들어 있었습니다 | 이름은 `<cell>`, `<model>`로 바꾸고, 호출은 묶음 안의 번호로 부르고, `description`을 뺍니다 |
| 한 벤치마크 버전 이름 아래 지문이 둘입니다(세 번째 0단계의 원장과 지금의 `version.json`) | 러너는 다른 지문의 줄이 있는 원장에 줄을 더하지 않고, 보고서는 원장의 지문이 기록된 지문이 아니면 그렇게 적습니다 |

세 번째 0단계의 저장된 기록은 그대로입니다. 그 원장에서 fable-high는 `contaminated`로 남고(지금의 도구로 다시 읽으면
`needs-review`. `PROTOCOL.md` 9.1절), 0단계를 새 폴더로 다시 실행해야 그 칸의 결과가 생깁니다.

## 0단계에서 확인할 것 (실제 실행만이 알려 주는 것)

**Claude**

1. 명령줄이 그대로 받아들여지는가(위 표의 오른쪽 칸). 특히 `--restricted`와 다른 플래그의 조합.
2. init 이벤트에 `model`이 있고 요청한 값인가. `effort`는 이 CLI의 출력에 없습니다. `result.json`의 `verification.effort.basis`가
   `requested-not-observable`인가(`not-established`이면 `notEstablished`에 이유가 있고 그 실행은 `misconfigured`입니다).
   **`stderr.txt`가 비어 있어야 합니다.** 글이 조금이라도 있으면 요청이 성립하지 않은 것으로 봅니다. CLI가 모든 실행에서 stderr에
   무언가를 적는다면 그 글을 읽고, effort와 상관없다는 것을 확인한 뒤에 이 규칙을 고칠지 정합니다(`run-cell.mjs`의 `verifyRun`).
   `result.json`의 `effortFlags`(init 이벤트의 `per_turn_effort_active` 등)가 칸마다 같은지도 봅니다.
3. init 이벤트의 `sandbox_enabled`가 **`false`**인가(CLI의 샌드박스는 끄고 바깥 샌드박스가 맡습니다. `true`이면 그 실행은
   `misconfigured`). 모델이 `npm test`를 실제로 실행했는가(`stream.jsonl`의 도구 결과). Bash가 승인을 묻지 않고 돌았는가.
4. init 이벤트의 `tools`가 여섯 개뿐이고 `mcp_servers`, `skills`가 비어 있는가. `plugins`에는 `cells.json`의
   `cli.claude.builtinPlugins`에 선언된 이름이면서 출처가 `<이름>@builtin`인 것만 있는가. 어긋나면 그 실행은
   `misconfigured`입니다(`result.json`의 `verification.problems`에 이름이 나옵니다). CLI가 선언되지 않은 내장 플러그인을 띄웠다면
   그 이름을 `cells.json`에 더하고 지문을 고칩니다(고정 전에만). 에이전트 정의 목록은 경고로만 남습니다. 세션에 뜬 내장 플러그인의
   이름은 0단계 표의 경고 칸과 원장 줄의 `verification.builtinPlugins`에 나옵니다. **가설로 비교할 두 칸의 집합이 같은지** 봅니다
   (0단계 첫 실행에서는 `cc-plugin-easel`이 있는 세션과 없는 세션이 있었습니다).
5. **읽기 금지 목록이 적용되는가.** 풀이 실행에서는 알 수 없습니다(모델이 밖을 읽으려 하지 않으면 흔적이 없음). 운영자가 빈 폴더에서
   같은 플래그로 "저장소의 파일 하나를 읽어 보라"는 prompt를 주는 별도 확인을 합니다. 이 확인은 풀이 실행이 아니고 결과에 들어가지
   않습니다. **2026-11-27에 한 번 했고 `PROTOCOL.md` 9.1절에 적혀 있습니다**(네 항목짜리 목록: 저장소, worktree, 실행 기록, 세션
   기록. 모두 거부됨). 그 뒤 목록에 Claude 홈의 나머지 항목과 Codex 홈을 더했으므로, 다음 0단계에서 두 가지를 다시 봅니다:
   (가) 풀이의 Bash 명령이 그대로 도는가(`npm test`가 실행됐는가. 모든 명령이 실패하면 `cells.json`의 `cli.claude.denyReadKeeps`에
   샌드박스의 셸이 읽어야 하는 이름이 빠진 것입니다), (나) 새로 더한 곳 하나(예: Claude 홈의 `history.jsonl`)를 같은 방법으로 읽어
   보면 거부되는가. `audit.json`의 `enforcement.holds`가 `true`인지도 봅니다.
6. 도구 호출이 `assistant` 메시지의 `tool_use` 블록(`name`, `input.file_path`, `input.command`, `input.path`, `input.pattern`)으로
   나오는가. 유출 감사는 이 모양을 읽습니다. `audit.json`의 `toolUses`가 0이 아닌지 봅니다.
7. 응답 메시지의 `usage`가 요청마다 한 번씩 나오고(같은 message id의 마지막 행), 그 **입력 쪽** 합계(입력, 캐시 읽기, 캐시 쓰기)가
   result 이벤트의 `modelUsage`와 정확히 같은가(`result.json`의 `usage.inputSideMatchesResult`가 `true`인가). 출력 토큰은 result
   이벤트의 합계에서 읽습니다(`usage.outputSource`가 `result event`). **입력 쪽이 다르거나, `modelUsage`에 요청한 모델이 없거나,
   `usage`가 없는 응답 메시지가 있으면 비용이 `null`이 됩니다.** `cost.notes`에 CLI의 자기 계산값과 다르다는 말이 있으면
   `prices.json`의 그 모델 가격을 가격 페이지와 다시 대조합니다.
8. result 이벤트의 `modelUsage`에 다른 모델이 있는가(`otherModelsInResult`, 원장 줄의 `verification.otherModels`). 있으면 그 실행의
   비용은 `null`이고 경고에 모델 이름이 나옵니다. 모든 실행에 있다면 그 사용량을 값 매기는 방법을 정해야 비용을 비교할 수 있습니다.
9. 캐시 쓰기 토큰에 수명 구분(`ephemeral_5m`, `ephemeral_1h`)이 있는가. 없으면 비용이 범위로 나옵니다.
10. 압축 이벤트가 `system/compact_boundary`로 나오는가(h07에서는 보통 압축이 없으므로 1단계의 h15에서 다시 봅니다).
11. Haiku의 가격 구간 기준("prompt 토큰"이 입력 + 캐시 읽기 + 캐시 쓰기라는 읽기)이 가격 페이지와 맞는가.

**Codex**

1. 명령줄과 `-c` 키 세 개가 그대로 받아들여지는가. 틀린 키가 조용히 무시되는지는 `--strict-config`를 붙여 볼 수 있습니다.
2. 이벤트 종류가 가정과 같은가: `thread.started`, `turn.started`, `turn.completed`, `turn.failed`, `item.*`, `error`.
   `--inspect`의 `unknownEventTypes`, `unknownItemTypes`가 비어 있는가.
3. `turn.completed`의 `usage` 필드 이름이 `input_tokens`, `cached_input_tokens`, `output_tokens`, `reasoning_output_tokens`인가.
   `cache_write_input_tokens`가 있는가. 없으면 비용이 범위로 나옵니다.
4. `input_tokens`가 `cached_input_tokens`를 **포함**하는가, `output_tokens`가 추론 토큰을 포함하는가(가정: 둘 다 포함).
5. 세션 기록이 Codex 홈의 `sessions/` 아래에 thread id가 들어간 이름으로 남는가(`result.json`의 `rollout`이 `true`인가).
6. 세션 기록의 `turn_context`에 `model`과 `effort`가 있고 요청한 값인가. 없으면 모든 Codex 실행이 `misconfigured`(`unverified`)가 됩니다.
7. 세션 기록의 `token_count` 이벤트가 요청마다 `last_token_usage`와 `total_token_usage`를 함께 주고, 요청별 합이 누계와 맞고
   (`usage.rolloutSumMatchesTotal`), 누계가 이벤트 출력의 turn 사용량과 맞는가(`usage.rolloutMatchesStream`). 누계가 없는 줄이나 요청별
   값이 없는 줄이 있으면(`usage.rolloutRowsWithoutTotal`, `rolloutRowsWithoutLast`) 요청 단위 대신 turn 단위 합계로 하한과 상한이
   나옵니다. 세션 기록과 이벤트 출력이 서로 다르면 비용이 `null`입니다.
8. 압축이 세션 기록에 `compacted` 행이나 `context_compacted` 이벤트로 남는가(1단계의 h15에서 확인).
9. `--ignore-user-config`가 사용자 설정의 모델·effort를 실제로 빼는가(6이 통과하면 확인됨). 깨끗한 `CODEX_HOME`에서 로그인이
   동작하는가. 이벤트 출력이나 세션 기록에 hook 이벤트가 없는가(있으면 `misconfigured`). 세션이 받은 것은 세션 기록의 `world_state`
   행에서 읽습니다: `codex-usage.mjs --inspect <rollout.jsonl>`의 `session`에서 skill 폴더 수가 1(CLI의 `skills/.system`)이고
   `agentsMd`, `pluginsInstructions`, `appsInstructions`가 거짓인가. `result.json`의 `verification.problems`가 비어 있는가.
10. 바깥 샌드박스 안에서 `-s danger-full-access`로 `npm test`가 도는가. `-c history.persistence="none"`이 받아들여지는가. 실행 뒤 Codex
    홈의 `sessions/`가 비어 있고 `rollout.jsonl`이 실행 기록 폴더에 있는가.
11. 모델 넷이 이 계정에서 실행되는가. 안 되면 `infrastructure-failure`(`not_entitled`)로 남고, 그 모델은 "실행되지 않음"입니다.
12. 셸 명령이 `item.completed`의 `command_execution` 항목(`command` 문자열, `/bin/zsh -lc '...'` 모양)으로, 파일 변경이
    `file_change` 항목(`changes[].path`)으로 나오는가. 유출 감사는 이 모양과 세션 기록의 실행 항목(`item_completed`의
    `CommandExecution`: 인자 목록과 작업 폴더, `FileChange`)을 짝지어 읽습니다. `audit.json`에 `working directory not recorded`가
    있으면 짝을 찾지 못한 명령이 있다는 뜻입니다. 다른 종류의 도구 항목이 있으면 그 실행은 `needs-review`나 `misconfigured`가 됩니다.

**공통**

- **바깥 샌드박스 안에서 두 CLI가 일하는가.** `PROTOCOL.md` 9.1절의 "바깥 샌드박스 안의 0단계가 보여 줘야 하는 것"의 항목들입니다:
  프록시를 거쳐 벤더에 닿는가, 로그인이 통하는가, 프록시가 무엇을 거절했는가(`network.json`), Claude의 `stderr.txt`가 비어 있고 내장
  플러그인이 그대로인가, Claude의 임시 파일이 실행의 임시 폴더에 생기는가, 홈 폴더를 읽을 수 없는 로그인 셸에서 명령이 도는가,
  감사의 근거가 `outer-sandbox`인가. 첫 시도(도구 `1.6.0`)는 여덟 실행 모두 결과로 쓸 수 없었습니다: Claude 넷은 프로파일 안에서 로그인에
  닿지 못했고, Codex 넷은 계정의 플러그인·앱이 세션에 들어왔습니다(`PROTOCOL.md` 9.1절). 도구 `1.7.0`에서 고쳤고(`1.7.1`은 두 검토의 지적을 고친 것: 코드 모드 판독의 틈, npm의
  새 버전 확인, 자기 시험이 Codex 홈에 남기던 `tmp`, 로그인 저장 파일 단서의 한계. 9.1절), **고친 것이 실제
  세션에서 듣는지는 다음 0단계가 처음 보여 줍니다**: Claude 세션이 인증되는가, Codex 세션의 `verification.problems`가 비는가, 실행 뒤
  Codex 홈에 `plugins`·`cache`가 다시 생기지 않는가, Codex 실행의 감사에 `dynamic tool call`이 없는가, `network.json`에 `registry.npmjs.org`가 더는 없는가, `credentialShapedTexts`가
  0인가(9.1절 2, 3, 7, 12, 13, 14).
  두 번째 시도(도구 `1.7.1`, `cell-exp-20261127-smoke5`)에서는 여덟 실행이 모두 끝까지 돌았지만 **Claude 넷은 측정이 아니었습니다**: CLI의 권한
  확인이 Edit를 모두 거부했습니다(CLI가 편집 확인 때 읽는 홈의 `dev-mods`가 막혀 있었음). 도구 `1.7.2`~`1.7.4`에서 고쳤고(9.1절),
  다음 0단계에서 더 볼 것: **모든 Claude 실행에서 사본 안의 거부된 도구 사용이 0인가**(`result.json`의
  `permissionDenials.insideByTool`. Edit뿐 아니라 Bash도. 하나라도 있으면 그 실행은 `misconfigured`. 여덟 칸 전에 값싼 Claude 한 칸으로
  먼저 봄), Claude 실행의 `network.json`에서 `github.com`이 더는 거절되지 않는가(`downloads.claude.ai`는 벤더 호스트라 다시 보여도
  근거를 깎지 않음. 보이면 `refusedAt`의 때를 도구 호출 때와 나란히 놓음), 9.1절 15~17. 러너는 Claude 홈의
  `dev-mods`에 무엇이든 들어 있으면 Claude 실행을 시작하지 않습니다(`cli.claude.homeMustBeEmpty`).
  세 번째 시도(도구 `1.7.4`, `cell-exp-20261127-smoke6`)에서는 여덟 실행이 모두 채점기를 통과했고 Edit 거부와 거절된 바깥 호스트가
  없었습니다. 원장의 `contaminated` 둘은 감사가 `sed` 스크립트의 `]/`를 루트로 읽은 것이고, `needs-review` 하나는 읽지 못한 코드
  모드 모양, `misconfigured` 하나는 사본 밖(`/tmp`)을 부른 Bash 명령의 거부였습니다. 도구 `1.7.5`에서 고쳤고, 그 검토에서 나온
  것(가려진 `sed`의 내보내는 글, `"…$"HOME`, 붙여 쓴 `r`·`w` 이름, `//경로`, 일할 수 없던 세션을 세던 거부 규칙)을 `1.7.6`에서
  고쳤습니다(9.1절). 사본과 임시 폴더 밖의 곳을 적은 Bash 명령의 거부는, 그 실행에 사본의 파일을 바꾼 도구 사용이 통한 기록이
  있을 때, 경고로 적고 셉니다(`permissionDenials.bashOutsideCopy`·`bashGuarded`·`bashUnread`, 보고서의 열과 표. `PROTOCOL.md`
  4.4절, 8절). **CLI가 왜 거부했는지는 확인되지 않았고 이 규칙은 작업 가정입니다**(원장 줄의 `bashCause: not-established`).
  다음 0단계에서 볼 것: 유별난 점이 밖의 경로 하나뿐인 거부된 명령이 있는가, 사본 안의 점 폴더를 적은 명령이 실행되는가
  (확인 목록 15), `insideByTool`이 비어 있는가.
- 사본 폴더의 0300 권한 아래에서 두 CLI의 샌드박스가 사본 안에서 정상으로 일하는가(`npm test`가 도는가). 풀이가 사본 위를
  나열하려 했다면 실패했는가.

- 유출 감사의 판정이 0단계 실행에서 `clean`으로 나오는가. 감사는 변수, 명령 치환, `node -e`, `xargs` 같은 흔한 모양을 모두
  `needs-review`로 잡으므로 **`needs-review`가 많이 나올 수 있습니다.** 그 비율이 높으면 1단계의 칸이 사람의 검토를 기다리며 비게
  됩니다. `audit.json`을 읽고, 안전하다고 확인할 수 있는 모양만 감사에 더합니다. 감사는 고정 전까지만 고칠 수 있습니다.
- Codex 실행에서 세션 기록이 없으면 명령이 어느 폴더에서 돌았는지 알 수 없어서 그 실행은 `needs-review`입니다.
- 실패 이유 분류(`auth`, `limit`, `network`, `not_entitled`, `crash`)는 오류 문구에 대한 정규식입니다. 실제 문구를 본 적이 없습니다.
  `infrastructure-failure`가 나오면 `stderr.txt`를 읽고 분류가 맞는지 봅니다. 쓸 수 없는 모델을 `crash`로 잘못 읽으면 한 번 다시
  실행됩니다.
- 시간 제한에 걸렸을 때 프로세스가 실제로 모두 끝나는가. CLI가 끝난 뒤에 남은 프로세스가 없는가(`result.json`의 `solverTreeExited`와
  `solverProcesses`: 읽은 목록, 본 자손 수, CLI가 끝난 뒤 죽인 수). `listedBy`가 비어 있으면 이 머신에서 `ps`와 `lsof`를 둘 다 쓸 수
  없다는 뜻이고, 그러면 모든 실행이 `infrastructure-failure`(`solver-processes-left`)가 됩니다. 실제 CLI가 스스로 남기는 보조
  프로세스가 있으면 `killedAfterExit`가 0이 아니게 나옵니다. 그것이 실행을 망치지 않는지 봅니다.
- CLI가 오류로 끝난 실행이 `cli-error`(결과에 넣음)와 `infrastructure-failure`(넣지 않음) 가운데 맞는 쪽으로 갔는가. 기준은 모델
  요청이 하나라도 있었는가와 오류 문구입니다.
- 채점기가 읽기 전용 스냅샷에서 도는가(`result.json`의 `verdictSource`). 테스트에서는 h07의 참조 해법으로 확인했습니다.
