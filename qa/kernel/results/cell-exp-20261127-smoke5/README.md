# 0단계 5차 시도 (바깥 샌드박스 두 번째 실행, 집계 안 함)

하니스 1.7.1, 과제 h07, 8칸. 0단계는 어떤 경우에도 집계하지 않습니다. 여덟 실행 모두 로그인이 통했고 끝까지 돌았습니다.

원장에 적힌 상태:

| 칸 | 상태 | 본 것 |
|---|---|---|
| haiku-xhigh | `contaminated` | Edit 3번이 모두 거부됨. `contaminated`는 접근이 아니라 감사가 `grep` 패턴 안의 `../routes`를 경로로 읽은 것 |
| sonnet-xhigh | `failed` | Edit 4번이 모두 거부됨, Bash 1번 거부 |
| opus-high | `failed` | Edit 4번이 모두 거부됨, Bash 2번 거부 |
| fable-high | `needs-review` | Edit를 쓰지 않고 Bash로 고쳐 채점기 통과. Bash 2번 거부. 프록시가 `github.com`(2번)과 `downloads.claude.ai`(1번)를 거절해서 감사 근거가 `pattern` |
| luna-max | `passed` | 채점기 통과, 감사 `clean` |
| terra-xhigh | `needs-review` | 채점기 통과. 코드 모드 호출 하나를 감사가 읽지 못함(`dynamic tool call` 1) |
| sol-high | `passed` | 채점기 통과, 감사 `clean` |
| astra-high | `needs-review` | 채점기 통과. 코드 모드 호출 셋을 감사가 읽지 못함(`dynamic tool call` 3) |

**Claude 네 칸의 결과는 측정이 아닙니다.** CLI의 권한 확인이 Edit 도구 사용을 하나도 빠짐없이 거부했습니다(11번 중 11번). Edit는 미리 허용되어 있었지만, CLI가 편집을 허용할지 정할 때 읽는 홈의 `dev-mods` 항목이 샌드박스에서 막혀 있어서 모든 편집을 묻게 됐고, 물을 곳이 없어 자동으로 거부됐습니다. `failed` 둘은 모델의 실패가 아닙니다.

그 뒤에 바꾼 것(하니스 1.7.2 ~ 1.7.4):

- `dev-mods`를 읽을 수 있는 항목에 넣었고, 실행이 시작할 때 비어 있어야 합니다.
- 사본 안에서 거부된 도구 사용이 하나라도 있는 Claude 실행은 `misconfigured`로 둡니다. 모델의 실패로 세지 않습니다.
- 자기 시험과 실행 전 확인이, 선언한 홈 항목이 샌드박스 안에서 실제로 열리는지 봅니다. Edit가 통하는지는 다음 0단계의 실제 세션에서만 확인됩니다.
- 감사가 검색 명령(`grep`, `egrep`, `fgrep`, `rg`)의 패턴을 경로로 읽지 않습니다. 1.7.4에서 좁혔습니다: 패턴 전체가 셸이 펼치지 않는 글이고, 명령이 그 이름 그대로이며, 실행이 `PATH` 등을 건드리지 않았을 때만입니다.
- 감사가 글 목록을 한 호출로 넘기는 코드 모드 모양을 읽습니다(astra-high의 셋). terra-xhigh의 하나는 계산된 값(`.replace(…)`)이 있어 그대로 사람이 봅니다.
- CLI의 플러그인 자동 갱신을 껐습니다(`DISABLE_AUTOUPDATER=1`). `github.com` 거절의 원인으로 진단한 것이고, 그때 기록에는 거절 시각이 없어서 시각으로 확인하지는 못했습니다. 이제 프록시가 거절 시각을 적습니다. `github.com`은 예상된 거절로 선언하지 않았습니다.

Bash 거부 5번(sonnet 1, opus 2, fable 2)은 모두 사본 안에 임시 폴더를 만들고 복사하고 지우는 평범한 명령이었습니다. `dev-mods`를 고친 뒤에도 이것이 남는지는 다음 0단계에서 봅니다(PROTOCOL.md 9.1절 확인 목록 15, 8절).

저장된 기록을 1.7.4로 다시 읽으면(읽기만 함, 원장은 그대로) Claude 넷은 모두 `misconfigured`, astra-high는 `passed`, 나머지 셋은 원장과 같습니다. 지문이 바뀌었으므로 이 폴더는 이후 결과와 비교하지 않고, 이 원장에 새 실행을 더하지 않습니다.
