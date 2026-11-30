# 공개 저장소에 없는 평가 자료

이 저장소는 공개 저장소입니다. 아래 자료는 공개되는 순간 held-out이나 숨겨진 검사로서 가치를 잃습니다. 그래서 공개하기 전에 브랜치 기록 전체에서 지웠고, 작성자의 로컬 디스크에만 둡니다. 공개 브랜치에서 `git log --oneline -- <경로>`가 아무것도 출력하지 않는 것으로 확인할 수 있습니다. 루트 `.gitignore`가 이 경로들을 무시합니다.

## 빠진 자료

| 경로 | 내용 |
| --- | --- |
| `taskset-2/tasks-heldout.json`, `taskset-2/main-prompt-heldout.txt` | held-out 과제 목록과 프롬프트 |
| `taskset-2/candidates/` 가운데 h02 h04 h06 h08 h10 h12 h14 h17 | held-out 과제 글(`taskset-2/README.md`의 held-out 목록) |
| `taskset-2/CALIBRATION.md`, `taskset-2/audit-*.json`, `taskset-2/calibration/` | 보정 규칙과 기록, 후보 감사, 보정 실행의 채점 원본 |
| `taskset-3/candidates/`, `taskset-3/AUTHORING.md`, `taskset-3/shortcut-scan.mjs` | 과제 묶음 3의 과제 글, 작성 지침, 사후 지름길 탐지기 |
| `taskset-*/checkers/probes/`, `routing-exp/checkers/probes.mjs` | 숨겨진 검사 |
| `taskset-*/fixtures/`, `routing-exp/fixtures/` | 참고 답안과 불완전 답안 |

## 공개된 것

- 과제 틀(`template/`): 과제 묶음 3 것도 공개입니다. 영역 README가 플랫폼 동작을 계약으로 적고 있어, 과제의 종류는 틀만 봐도 드러납니다.
- 과제 묶음 2의 dev 과제 글, `routing-exp`의 과제 12개 전체(`tasks.json`)
- 검사 틀(`checkers/*.mjs`), 프로토콜, 실행 기록
- `results/cost-posthoc-20261126/calibration-usage.json`의 보정 비용 집계: 합계에는 held-out 과제가 들어 있지만, held-out 과제별 행은 뺐습니다. 이 파일을 만드는 `cost-exp/posthoc-calibration.mjs`도 같은 행을 빼고 씁니다.
- dev 과제 몇 개의 검사 종류는 동결 폴더 문서에 드러나 있습니다. 고치지 않았습니다.
  - `taskset-2/README.md`: h01 동시성 검사, h05 시간대 규칙, h16 실패의 원인
  - `cost-exp/analysis.test.mjs`: h16 불완전 답안의 이름

**실행 기록의 검사 이름은 가렸습니다.** `results/*/ledger.jsonl`의 `failedChecks`와 `results/routing-exp-20261126/checker-*.json`의 `details[].name`은 이름 대신 `check-` 뒤에 이름의 sha256 앞 10자리를 붙인 값입니다. 비공개 세트 실행(`--private-tasks`)이 쓰는 형식(`cell-exp/lib.mjs`의 `checkLabel`)과 같습니다. 통과 여부와 개수는 그대로입니다. 주의할 점이 둘 있습니다.
- **해시에 salt가 없습니다.** 이름을 추측하면 맞는지 확인할 수 있습니다.
- **dev 세트 실행은 원래 이름을 씁니다.** `privateTaskSet: false` 실행은 기록할 때 평문 이름을 썼고, 공개 전에 바꿨습니다. dev 세트를 다시 돌린 원장을 커밋하기 전에도 같은 방식으로 이름을 바꾸세요. 가리기 전 원본은 작성자 로컬에만 있습니다.

## 소진된 세트

아래 세 세트는 이 규칙을 정하기 전에, 또는 문서를 통해 검사 내용이 이미 공개됐습니다. 다시 held-out이나 숨겨진 검사로 쓰지 않습니다.
- **`pilot/`:** 검사와 답안이 공개돼 있습니다.
- **`holdout-1/`:** 정답이 공개돼 있습니다.
- **`routing-exp/`:** 2026-11-26에 한 번 돌렸습니다. probe와 fixture는 비공개지만 다음 두 곳에 검사 내용이 남아 있습니다. 동결 폴더라 고치지 않았습니다.
  - `PROTOCOL.md`: 과제별로 숨겨진 검사가 무엇을 보는지와 검토 기록
  - `tools.test.mjs`: 검사 이름 하나

`taskset-2`·`routing-exp`의 `FROZEN.json`과 `cell-exp`·`cell-exp-ladder`의 `version.json` 해시에는 빠진 자료도 들어 있습니다. 이 해시는 작성자 디스크에서만 확인할 수 있는 약속값입니다.

## 공개 checkout에서 동작하지 않는 것

| 명령 | 공개 checkout에서 |
| --- | --- |
| `taskset-2`·`routing-exp`의 `checkers/check.mjs` | 오류 없이 종료(0)하지만 찾은 과제를 모두 실패로 냅니다. taskset-2는 dev 10개만 나오고 held-out은 결과에 없습니다. detail은 `basic: the checks could be run against the project` 하나뿐입니다. **점수가 아닙니다.** |
| `taskset-3/checkers/check.mjs` | `candidates/`가 없어 ENOENT로 멈춥니다. |
| `routing-exp/analyze.mjs`, `cost-exp/analyze.mjs` | 위 결과를 써서 모든 과제를 실패로 냅니다. |
| `routing-exp/make-verification.mjs` | `checkers/probes.mjs`가 없어 ENOENT로 멈추고 파일을 쓰지 않습니다. |
| 세 곳의 `checkers/selftest.mjs` | 실패합니다. taskset-2는 probe가 없어 검사 개수 확인에서, taskset-3은 `candidates/`, routing-exp는 `fixtures/`가 없어 ENOENT로 실패합니다. |
| `taskset-2`의 `freeze.mjs --check`·`split.mjs --check`·`build-main-prompt.mjs --check`, `routing-exp/freeze.mjs --check`, `cost-exp/posthoc-calibration.mjs`(`--transcripts`와 `--out`을 주었을 때) | 빠진 파일 때문에 ENOENT로 멈춥니다. `--check` 없이 돌린 `build-main-prompt.mjs`는 멈추기 전에 `main-prompt-dev.txt`를 다시 씁니다. |
| `cell-exp`·`cell-exp-ladder`의 `freeze.mjs --check`, `run-stage.mjs`, `run-cell.mjs`(`--dry-run` 포함) | "not as frozen" 또는 "give the benchmark a new version"으로 거부합니다. 벤치마크 지문에 숨겨진 검사와 후보 전체가 들어가기 때문입니다. **`benchmarkVersion`을 올릴 일이 아닙니다.** `--private-tasks`로 저장소 밖의 자기 세트를 주면 그 세트 기준으로 동작합니다. |
| 테스트: `cost-exp/analysis.test.mjs`, `cell-exp`·`cell-exp-ladder`의 `cell-tools`·`enforcement`·`outer-sandbox` 테스트 일부, `routing-exp/tools.test.mjs` | 실패합니다. `scripts/test-all.sh`는 자료가 없으면 cost-exp·cell-exp 테스트를 통째로 건너뛰고 그렇다고 출력합니다. orchestration 테스트(`orchestration/`의 `npm test`, `npm run check`)는 이 자료가 필요 없습니다. |

다음 문서는 비공개 자료가 모두 있는 checkout을 기준으로 쓰였습니다. 빠진 파일로 가는 링크와 확인 명령은 여기서 동작하지 않습니다.
- `README.md`, `README.en.md`(`scripts/test-all.sh`)
- `qa/kernel/SUMMARY.ko.md`, `REPORT.ko.md`
- `taskset-2/README.md`
- `routing-exp/README.md`·`PROTOCOL.md`
- `cost-exp/README.md`·`README.analysis.md`·`PROTOCOL.md`
- `cell-exp`·`cell-exp-ladder`의 `README.md`·`PROTOCOL.md`·`ADDING_A_MODEL.md`: 저장소에 검사와 답안이 있다고 적혀 있지만, 그 문장은 비공개로 돌리기 전에 쓴 것입니다.
- `results/cost-posthoc-20261126/README.md`

동결된 폴더(`taskset-2`, `routing-exp`, `cell-exp`)는 고치지 않는다는 규칙이 있어, 이 안내를 여기에 모았습니다.

## 새 과제 묶음

숨겨진 검사는 `taskset-*/checkers/probes/`에, 답안은 `taskset-*/fixtures/`에 두세요. held-out 목록과 프롬프트는 `taskset-*/tasks-heldout.json`과 `taskset-*/main-prompt-heldout.txt`로, 감사와 보정은 `taskset-*/audit-*.json`, `taskset-*/calibration/`, `taskset-*/CALIBRATION.md`로 두세요. 그러면 같은 규칙으로 git에서 빠집니다.

다음 경우는 글롭으로 잡히지 않으니 `.gitignore`에 경로를 직접 추가하세요.
- held-out 과제 글
- 비공개 세트의 과제 글
- `taskset-*` 밖에 있는 폴더
- `probes.mjs` 한 파일로 된 검사

`cell-exp`의 `--private-tasks`는 저장소 밖 폴더만 받습니다. 그러니 실행용 비공개 세트는 저장소 밖에 두세요. 실행 기록에 검사 이름을 남길 때는 위의 `check-<hash>` 형식을 쓰세요.
