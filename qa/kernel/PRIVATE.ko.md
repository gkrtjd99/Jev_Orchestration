# 공개 저장소에 없는 평가 자료

이 저장소는 공개 저장소입니다. 아래 자료는 공개되는 순간 held-out이나 숨겨진 검사로서 가치를 잃습니다. 그래서 git 기록 전체에서 지웠고, 작성자의 로컬 디스크에만 둡니다. 루트 `.gitignore`가 이 경로들을 무시합니다.

## 빠진 자료

| 경로 | 내용 |
| --- | --- |
| `taskset-2/tasks-heldout.json`, `taskset-2/main-prompt-heldout.txt` | held-out 과제 목록과 프롬프트 |
| `taskset-2/candidates/` 가운데 h02 h04 h06 h08 h10 h12 h14 h17 | held-out 과제 글(`taskset-2/README.md`의 held-out 목록) |
| `taskset-2/CALIBRATION.md`, `taskset-2/audit-*.json`, `taskset-2/calibration/` | 보정 규칙과 기록, 후보 감사, 보정 실행 결과(held-out 과제 포함) |
| `taskset-3/candidates/`, `taskset-3/AUTHORING.md`, `taskset-3/shortcut-scan.mjs` | 과제 묶음 3 전체가 비공개 세트입니다. 과제 글, 작성 지침, 사후 지름길 탐지기 |
| `taskset-*/checkers/probes/`, `routing-exp/checkers/probes.mjs` | 숨겨진 검사 |
| `taskset-*/fixtures/`, `routing-exp/fixtures/` | 참고 답안과 불완전 답안 |

공개된 것은 과제 틀(`template/`), 과제 묶음 2의 dev 과제 글, 검사 틀(`checkers/*.mjs`), 프로토콜, 그리고 실행 기록입니다.

**실행 기록의 검사 이름은 가렸습니다.** `results/*/ledger.jsonl`의 `failedChecks`와 `results/routing-exp-20261126/checker-*.json`의 `details[].name`은 이름 대신 `check-` 뒤에 이름의 sha256 앞 10자리를 붙인 값입니다. 비공개 세트 실행이 처음부터 쓰던 형식(`cell-exp/lib.mjs`의 `checkLabel`)과 같습니다. 통과 여부와 개수는 그대로입니다. 가리기 전 원본은 작성자 로컬에만 있습니다.

**이미 공개된 세트:** `pilot/`(검사와 답안 포함)과 `holdout-1/`(정답 포함)은 이 규칙을 정하기 전에 공개됐습니다. 두 세트는 소진된 것으로 봅니다. 다시 held-out이나 숨겨진 검사로 쓰지 않습니다.

`FROZEN.json`과 `cell-exp/version.json`의 해시에는 빠진 자료도 들어 있습니다. 이 해시는 작성자 디스크에서만 확인할 수 있는 약속값입니다.

## 공개 checkout에서 동작하지 않는 것

| 명령 | 공개 checkout에서 |
| --- | --- |
| `taskset-2`·`taskset-3`·`routing-exp`의 `checkers/check.mjs` | 오류 없이 종료(0)하지만 모든 과제를 실패로 냅니다. detail은 `basic: the checks could be run against the project` 하나뿐입니다. **점수가 아닙니다.** |
| 이 결과를 쓰는 채점: `routing-exp/analyze.mjs`·`make-verification.mjs`, `cost-exp/analyze.mjs`, `cell-exp`·`cell-exp-ladder`의 `run-cell.mjs` | 위와 같이 전부 실패합니다. `make-verification.mjs`는 끝에서 ENOENT로 멈춥니다. |
| 세 곳의 `checkers/selftest.mjs` | probe가 없어 실패합니다. |
| `taskset-2`의 `freeze.mjs --check`·`split.mjs --check`·`build-main-prompt.mjs --check`, `routing-exp/freeze.mjs --check` | 빠진 파일 때문에 ENOENT로 멈춥니다. |
| `cell-exp`·`cell-exp-ladder`의 `freeze.mjs --check`, `run-stage.mjs`, `run-cell.mjs` | "not as frozen" 또는 "give the benchmark a new version"으로 거부합니다. 벤치마크 지문에 숨겨진 검사와 후보 전체가 들어가기 때문입니다. **`benchmarkVersion`을 올릴 일이 아닙니다.** |
| 테스트: `cost-exp/analysis.test.mjs`, `cell-exp`·`cell-exp-ladder`의 `cell-tools`·`enforcement`·`outer-sandbox` 테스트 일부 | 실패합니다. orchestration 테스트(`orchestration/`의 `npm test`)는 이 자료가 필요 없습니다. |

다음 문서는 비공개 자료가 모두 있는 checkout을 기준으로 쓰였습니다. 빠진 파일로 가는 링크와 확인 명령은 여기서 동작하지 않습니다. `taskset-2/README.md`, `routing-exp/README.md`·`PROTOCOL.md`, `cost-exp/README.analysis.md`, `results/cell-exp-20261129-hard*/README.md`. 동결된 폴더(`taskset-2`, `routing-exp`, `cell-exp`)는 고치지 않는다는 규칙이 있어, 이 안내를 여기에 모았습니다.

## 새 과제 묶음

숨겨진 검사는 `taskset-*/checkers/probes/`에, 답안은 `taskset-*/fixtures/`에 두세요. held-out 목록과 프롬프트는 `taskset-*/tasks-heldout.json`과 `taskset-*/main-prompt-heldout.txt`로, 감사와 보정은 `taskset-*/audit-*.json`, `taskset-*/calibration/`, `taskset-*/CALIBRATION.md`로 두세요. 그러면 같은 규칙으로 git에서 빠집니다.

held-out 과제 글이나 비공개 세트의 과제 글은 글롭으로 잡히지 않습니다. `.gitignore`에 경로를 직접 추가하세요. 실행 기록에 검사 이름을 남길 때는 위의 `check-<hash>` 형식을 쓰세요.
