# 칸 실험 (모델 × effort 직접 실행)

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
| `audit.mjs` | 유출 감사. `--review`는 `needs-review` 실행에 대한 사람의 결정을 원장에 덧붙입니다 |
| `claude-usage.mjs`, `codex-usage.mjs` | 캡처한 출력에서 사용량과 비용을 읽음. 둘 다 `--inspect <파일>` |
| `report.mjs` | 원장만 읽어 칸별 표, 과제 크기별 표, 가설 판정, 3단계 계획을 만듦. `--json`, `--markdown`. 판정 규칙이 들어 있어서 고정 뒤에는 바꾸지 않습니다. 첫머리에 고정 기록의 상태를 적습니다 |
| `freeze.mjs` | 고정 기록 쓰기(한 번)와 확인(`--check`) |
| `lib.mjs` | 공통 부분: 버전, 칸 목록, 과제 세트, 경로, 환경 변수, 원장, 가격 계산 |
| `cell-tools.test.mjs` | 테스트. 가짜 CLI 스크립트만 쓰고 실제 모델을 부르지 않습니다 |

이 폴더의 도구와 테스트는 네트워크를 쓰지 않고 키나 인증 파일을 읽지 않습니다. 네트워크를 쓰는 것은 `run-cell.mjs`가 시작하는
`claude`와 `codex` 자신뿐입니다. 과제 세트 2의 held-out 과제 파일(과제 목록과 main prompt)은 이 폴더의 어떤 도구도 열지 않습니다.
채점기는 과제 세트 2의 `candidates/` 폴더를 읽고, 그 폴더에는 held-out 과제의 기록 파일도 있습니다(`PROTOCOL.md` 3절).

## 폴더 셋: 작업 폴더, 사본 폴더, 결과 폴더

- **작업 폴더(`--work`)** 는 **git 저장소 밖**이어야 합니다(안이면 도구가 거부). 원본 기록(`records/`: 이벤트 출력, stderr, 세션 기록,
  채점한 스냅샷, 채점 결과, 감사 결과)이 여기에 남습니다. 저장소에 넣지 않습니다.
- **사본 폴더(`--copies`)** 는 풀이 모델이 작업하는 프로젝트 사본이 만들어지는 곳입니다. git 저장소 밖이고, **작업 폴더의 안도 밖(상위)도
  아닌 따로 둔 폴더**여야 합니다(어긋나면 도구가 거부. 심볼릭 링크를 푼 실제 경로로, macOS에서는 대소문자를 무시하고 비교합니다).
  사본 폴더와 그 안에 실행 기록이 없게 하기 위해서입니다. 더 위의 폴더(아래 예에서는 홈 폴더)는 두 폴더가 같이 쓸 수 있습니다.
  풀이가 사본 위를 읽는 것을 이 배치가 막지는 않고, 그런 실행은 유출 감사가 `contaminated`로 잡아냅니다. 사본이 들어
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
2. **가격 대조.** `prices.json`의 숫자는 모두 옮겨 적은 값입니다(`basis` 참고. Haiku의 캐시 쓰기 가격은 계산한 값). `sources`의 두 가격
   페이지와 대조하고, 다르면 고치고 `version`을 올립니다. 구간 규칙(`tierNotes`)도 확인합니다.
3. **로그인 확인.** 두 CLI가 구독 로그인 상태여야 합니다. 도구는 API 키 환경 변수를 넘기지 않습니다.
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
4. **0단계 명령줄 보기(아무것도 시작하지 않음).**
   `node qa/kernel/cell-exp/run-stage.mjs --stage 0 --work "$WORK" --dry-run`
   Codex 줄 아래에 `NOT RUNNABLE as things are`가 나오면 그 이유(Codex 홈이나 `.agents/skills`에 남은 것)를 먼저 없앱니다.
5. **0단계 실행(8회, h07).**
   `node qa/kernel/cell-exp/run-stage.mjs --stage 0 --work "$WORK" --copies "$COPIES" --results "$RESULTS"`
   새 Codex 홈이면 첫 Codex 실행 하나가 혼자 돌고(CLI가 내장 skill과 플러그인 캐시를 설치함) 그 뒤에 나머지가 시작됩니다. 러너
   프로세스가 죽은 실행은 `runner_error`로 남고, 그 프로세스의 마지막 stderr 줄이 화면과 `stage-log.jsonl`에 적힙니다.
6. **0단계 확인.** 아래 "0단계에서 확인할 것"을 하나씩 봅니다.
   - `node qa/kernel/cell-exp/report.mjs --results "$RESULTS"` (0단계 표: 상태, 모델·effort 확인, 비용을 읽었는지, 유출 감사.
     Claude 칸의 effort 열은 `requested, not observable`입니다. `PROTOCOL.md` 4.4절)
   - `node qa/kernel/cell-exp/claude-usage.mjs --inspect "$WORK/records/smoke/haiku-xhigh/h07/rep1/attempt1/stream.jsonl"`
   - `node qa/kernel/cell-exp/codex-usage.mjs --inspect "$WORK/records/smoke/luna-max/h07/rep1/attempt1/stream.jsonl"`
   - `node qa/kernel/cell-exp/codex-usage.mjs --inspect "$WORK/records/smoke/luna-max/h07/rep1/attempt1/rollout.jsonl"`
   - 상태가 `passed`나 `failed`가 아닌 칸은 그 폴더의 `result.json`, `audit.json`, `stderr.txt`를 읽습니다. **Codex의 사용량을 읽을 수
     없으면 여기서 멈춥니다.**
   - 0단계 표의 "usage check" 열이 Claude는 `output from the result event, input side ok`(또는 `output gap 0`), Codex는
     `rollout sum ok, stream ok`인지 봅니다. `input side differs`이면 그 실행의 비용은 `null`이고, `output tokens not known`이면
     출력 토큰 수도 없습니다.
   - `needs-review`인 칸은 `audit.json`의 `findings`(분류, 도구, `stream.jsonl`의 줄 번호)를 보고 그 줄의 명령을 읽습니다. 풀이가
     `$TMPDIR`에 자기 파일을 둔 것뿐이면 본 실행에서도 같은 일이 생기므로, 사람이 검토할 실행 수를 어림해 둡니다.
7. **고칠 것이 있으면 고칩니다.** 0단계 뒤에 고칠 수 있는 것은 실행 플래그(`cells.json`의 `cli`, `run-cell.mjs`)와 사용량·도구 기록을
   읽는 방법뿐입니다. `cells.json`의 `cli`를 고치면 벤치마크 지문이 바뀌므로 `version.json`의 `benchmarkFingerprint`를 새 값으로
   고칩니다(새 값은 `node qa/kernel/cell-exp/freeze.mjs --check`의 안내와 테스트 실패 메시지로 알 수 있고,
   `node -e "import('./qa/kernel/cell-exp/lib.mjs').then(m=>console.log(m.benchmarkFingerprint(m.loadCells())))"`가 출력합니다).
   고정 전이므로 `benchmarkVersion`은 그대로 둘 수 있습니다. 고친 뒤 테스트를 다시 돌리고, **새 작업 폴더, 새 사본 폴더, 새 결과
   폴더**로 4~6을 다시 합니다(앞선 작업 폴더와 원장은 그대로 둡니다. 지문이 다른 줄은 한 원장에 섞이지 않습니다).
8. **고정.** `PROTOCOL.md` 9절을 채우고 상태 줄을 고친 뒤 `node qa/kernel/cell-exp/freeze.mjs`. 그리고 커밋합니다. 기록은 한 번만 씁니다.
9. **1단계(80회).** `node qa/kernel/cell-exp/run-stage.mjs --stage 1 --work "$WORK" --copies "$COPIES" --results "$RESULTS"`
   한도에 걸려 모델이 멈추면 한도가 풀린 뒤 같은 명령을 다시 실행합니다. 끝난 실행은 건너뜁니다.
10. **2단계(60회).** `node qa/kernel/cell-exp/run-stage.mjs --stage 2 --work "$WORK" --copies "$COPIES" --results "$RESULTS"`
11. **`needs-review` 처리.** 보고서의 "Runs that are not counted" 표에 `needs-review`가 있으면 그 실행의 `audit.json`(분류와 출력 줄
    번호)과 `stream.jsonl`의 해당 줄을 읽고 결정을 적습니다.
    `node qa/kernel/cell-exp/audit.mjs --review --results "$RESULTS" --run <실행 id> --decision cleared --note "<이유>"`
    (`contaminated`로도 결정할 수 있습니다. 결정은 실행마다 한 번이고 원장에 남습니다.) 검토는 눈가림이 아닙니다. 원장에 그 실행의
    통과 여부와 비용이 보이므로, 결정은 `audit.json`과 `stream.jsonl`에서 본 것만으로 내리고 이유를 `--note`에 적습니다.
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

자주 쓰는 선택 인자: `--only-cell haiku-xhigh,luna-max`, `--only-model fable,astra`, `--parallel-claude 1 --parallel-codex 1`,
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

- 사본에는 템플릿만 있고(트리 해시로 확인), 경로는 `<사본 폴더>/<무작위>/harborline`이라 과제, 칸, 저장소를 알 수 없습니다. 사본
  폴더에는 실행 기록이 없고, 사본 폴더는 나열할 수 없어서 다른 실행의 사본을 찾을 수 없습니다.
- Claude는 `--restricted`로 파일 도구를 사본 안에 묶고, Bash 샌드박스와 권한 규칙에 읽기 금지 목록(저장소, 실행 기록, 세션 기록)을 줍니다.
- **Codex는 읽기를 막지 못합니다.** `codex exec`에는 읽기를 제한하는 옵션이 없고 `workspace-write`는 쓰기만 제한합니다.
- 그래서 CLI와 상관없이 실행마다 유출 감사를 합니다. 사본 밖의 저장소, 과제 세트, 채점기, 다른 실행, 상위 폴더에 닿은 실행은
  `contaminated`이고, 분류하지 못한 접근이 있는 실행은 `needs-review`입니다. 둘 다 결과에 들어가지 않습니다. 명령 글에 대상이 적혀
  있지 않은 것(셸 변수, 명령 치환, 대상을 모르는 `cd`와 그 뒤의 명령)과 명령줄로 받은 코드를 실행하는 것(`node -e`, `sh -c`, `xargs`,
  `eval`, 입력을 읽는 `source`, `e`가 있는 `sed`, `system`이 있는 `awk`), 다른 프로세스를 나열하는 것(`ps`)은 `needs-review`입니다.
  작은따옴표 안의 `$`는 글을 자료로만 쓰는 명령(`grep`, `sed`, `awk`, `echo` 등)에서만 글로 읽고, 그 밖의 명령(`trap`, `git -c`,
  `npm exec -c` 등)에서는 펼쳐진 것처럼 읽습니다. 임시 폴더 자체를 나열·검색하는 것, Claude의 공유 임시 폴더(`$TMPDIR`)에서 이
  사본의 세션 폴더가 아닌 이름을 쓰는 것, 사본 밖의 폴더에서 명령을 실행하는 것도 `needs-review`입니다(`PROTOCOL.md` 4.2절).
  **풀이가 `$TMPDIR`에 자기 파일을 두기만 해도 `needs-review`이므로, Claude 칸에서는 사람이 볼 실행이 꽤 나옵니다.** 풀이가 사본에 남긴 심볼릭 링크가 사본 밖을 가리키면 그것도
  감사 결과에 들어갑니다. CLI가 거부한 도구 호출은 일어나지 않은 일로 읽되 따로 세고, 거부된 호출이 답이 있는 곳을 읽으려 했으면
  `needs-review`입니다.
- 채점기는 풀이 프로세스가 모두 끝난 뒤에, 풀이 모델이 모르는 위치의 읽기 전용 사본에서 따로 돕니다. 판정은 사본에 쓰지 않습니다.
  러너는 CLI의 프로세스 그룹, CLI가 도는 동안 본 자손(그룹을 벗어난 것 포함), 작업 폴더가 사본 안인 프로세스를 모두 죽이고 남은 것이
  없는지 확인한 뒤에 스냅샷을 만듭니다(`ps`와 `lsof`를 씁니다).
- `cells.json`의 `cli`에는 권한 확인이나 샌드박스를 끄는 값을 넣을 수 없습니다. 그런 값이 있으면 도구가 `cells.json`을 읽을 때
  거부합니다(`PROTOCOL.md` 4.1절의 표).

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
  샌드박스 자동 허용으로 뒀습니다. **Bash를 샌드박스 밖에서 허용하는 설정은 없습니다.** `cli.claude.bash`는 `sandbox`만 받습니다.
  샌드박스 설정이 통하지 않으면 Claude 칸은 이 조건으로 잴 수 없고, 0단계에서 멈추고 `PROTOCOL.md` 9절에 적습니다.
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
| Codex `exec` 호출의 JavaScript에 `tools`라는 낱말이 없으면 빈 패치로 읽어 `clean`이었습니다 | `exec` 호출은 패치로 읽지 않습니다. `tools.exec_command`·`tools.apply_patch`만 그대로 부르는 글이 아니면 `unaudited tool`입니다 |
| 작업 폴더가 적히지 않은 Codex 실행 항목을 사본에서 돈 것으로 읽었습니다 | `working directory not recorded`(`needs-review`)입니다 |
| 사본 폴더와 작업 폴더를 글자로만 비교해서 심볼릭 링크나 다른 대소문자로 안쪽 폴더를 줄 수 있었습니다 | 실제 경로로, macOS에서는 대소문자를 무시하고 비교합니다. 문서의 "사본의 어느 상위 폴더에도 기록이 없다"는 말을 사실대로 고쳤습니다 |
| result 이벤트 없이 끝난 Claude 실행(시간 제한)의 출력 토큰으로 자리만 채운 값의 합이 적혔습니다 | 출력 토큰은 `null`이고, 보고서는 그 칸의 출력 토큰 합을 `n/a`로 적습니다 |
| result 이벤트에 다른 모델의 사용량이 있어도 그것을 뺀 비용이 정확한 값처럼 적혔습니다 | 비용은 `null`이고, 경고와 원장 줄에 그 모델 이름이 적힙니다 |
| Claude effort의 "요청이 성립" 판정이 stderr에서 `effort`라는 낱말만 찾았습니다 | stderr가 비어 있어야 하고, 기록된 `--settings`는 러너가 쓰는 키만 담아야 합니다 |
| 같은 단계의 Claude 세션들이 서로 다른 내장 플러그인 집합으로 돌았는데 원장에는 개수만 남았습니다 | 이름을 원장 줄과 경고에 적고, 보고서가 집합이 다른 가설 쌍을 표로 적습니다 |

## 0단계에서 확인할 것 (실제 실행만이 알려 주는 것)

**Claude**

1. 명령줄이 그대로 받아들여지는가(위 표의 오른쪽 칸). 특히 `--restricted`와 다른 플래그의 조합.
2. init 이벤트에 `model`이 있고 요청한 값인가. `effort`는 이 CLI의 출력에 없습니다. `result.json`의 `verification.effort.basis`가
   `requested-not-observable`인가(`not-established`이면 `notEstablished`에 이유가 있고 그 실행은 `misconfigured`입니다).
   **`stderr.txt`가 비어 있어야 합니다.** 글이 조금이라도 있으면 요청이 성립하지 않은 것으로 봅니다. CLI가 모든 실행에서 stderr에
   무언가를 적는다면 그 글을 읽고, effort와 상관없다는 것을 확인한 뒤에 이 규칙을 고칠지 정합니다(`run-cell.mjs`의 `verifyRun`).
   `result.json`의 `effortFlags`(init 이벤트의 `per_turn_effort_active` 등)가 칸마다 같은지도 봅니다.
3. init 이벤트의 `sandbox_enabled`가 `true`인가. 모델이 `npm test`를 실제로 실행했는가(`stream.jsonl`의 도구 결과).
4. init 이벤트의 `tools`가 여섯 개뿐이고 `mcp_servers`, `skills`가 비어 있는가. `plugins`에는 `cells.json`의
   `cli.claude.builtinPlugins`에 선언된 이름이면서 출처가 `<이름>@builtin`인 것만 있는가. 어긋나면 그 실행은
   `misconfigured`입니다(`result.json`의 `verification.problems`에 이름이 나옵니다). CLI가 선언되지 않은 내장 플러그인을 띄웠다면
   그 이름을 `cells.json`에 더하고 지문을 고칩니다(고정 전에만). 에이전트 정의 목록은 경고로만 남습니다. 세션에 뜬 내장 플러그인의
   이름은 0단계 표의 경고 칸과 원장 줄의 `verification.builtinPlugins`에 나옵니다. **가설로 비교할 두 칸의 집합이 같은지** 봅니다
   (0단계 첫 실행에서는 `cc-plugin-easel`이 있는 세션과 없는 세션이 있었습니다).
5. **읽기 금지 목록이 적용되는가.** 풀이 실행에서는 알 수 없습니다(모델이 밖을 읽으려 하지 않으면 흔적이 없음). 운영자가 빈 폴더에서
   같은 플래그로 "저장소의 파일 하나를 읽어 보라"는 prompt를 주는 별도 확인을 한 번 하고 `PROTOCOL.md` 9절에 적습니다. 이 확인은 풀이
   실행이 아니고 결과에 들어가지 않습니다.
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
10. `workspace-write` 샌드박스에서 `npm test`가 도는가.
11. 모델 넷이 이 계정에서 실행되는가. 안 되면 `infrastructure-failure`(`not_entitled`)로 남고, 그 모델은 "실행되지 않음"입니다.
12. 셸 명령이 `item.completed`의 `command_execution` 항목(`command` 문자열, `/bin/zsh -lc '...'` 모양)으로, 파일 변경이
    `file_change` 항목(`changes[].path`)으로 나오는가. 유출 감사는 이 모양과 세션 기록의 실행 항목(`item_completed`의
    `CommandExecution`: 인자 목록과 작업 폴더, `FileChange`)을 짝지어 읽습니다. `audit.json`에 `working directory not recorded`가
    있으면 짝을 찾지 못한 명령이 있다는 뜻입니다. 다른 종류의 도구 항목이 있으면 그 실행은 `needs-review`나 `misconfigured`가 됩니다.

**공통**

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
