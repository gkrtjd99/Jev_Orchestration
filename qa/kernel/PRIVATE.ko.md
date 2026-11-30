# 공개 저장소에 없는 평가 자료

이 저장소는 공개 저장소입니다. 아래 자료는 공개되는 순간 held-out이나 숨겨진 검사로서 가치를 잃습니다. 그래서 git에 넣지 않고 작성자의 로컬 디스크에만 둡니다. 루트 `.gitignore`가 이 경로들을 무시합니다.

| 경로 | 내용 |
| --- | --- |
| `taskset-2/tasks-heldout.json`, `taskset-2/main-prompt-heldout.txt` | held-out 과제 목록과 프롬프트 |
| `taskset-2/candidates/` 중 held-out 8개(`README.md`의 목록) | held-out 과제 글 |
| `taskset-2/audit-*.json`, `taskset-2/calibration/` | 후보 감사, 보정 실행 결과(held-out 과제 포함) |
| `taskset-*/checkers/probes/`, `routing-exp/checkers/probes.mjs` | 숨겨진 검사 |
| `taskset-*/fixtures/`, `routing-exp/fixtures/` | 참고 답안과 불완전 답안 |

공개된 것은 과제 틀(`template/`), dev 과제 글, 검사 틀(`checkers/*.mjs`), 프로토콜과 실행 기록입니다. 위 자료가 없는 checkout에서는 `checkers/check.mjs`, `checkers/selftest.mjs`와 실험 하네스의 채점 단계가 probe나 fixture를 찾지 못해 실패합니다. 이 실패는 정상입니다.

새 과제 묶음을 만들 때도 숨겨진 검사와 답안은 `taskset-*/checkers/probes/`, `taskset-*/fixtures/` 아래에 두세요. 그러면 같은 규칙으로 git에서 빠집니다.
