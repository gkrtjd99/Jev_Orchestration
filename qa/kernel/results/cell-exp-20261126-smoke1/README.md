# 0단계 첫 시도 (2026-11-26): 모델 호출 없이 끝남

Claude 4칸(haiku-xhigh, sonnet-xhigh, opus-high, fable-high × h07)을 실행했지만 CLI가 로그인돼 있지 않아 네 실행 모두 모델 요청
0건으로 끝났습니다(`Not logged in`). 결과에 들어가는 실행이 아니며(0단계는 원래 집계하지 않음) 원장만 기록으로 남깁니다.

이 시도에서 알게 된 것:

- 명령줄 플래그 조합은 CLI가 그대로 받아들였습니다. init 이벤트에 `sandbox_enabled: true`, 도구 6개, MCP 서버 0, skill 0.
- `--safe-mode`에서도 CLI 내장 플러그인 5개가 init 이벤트에 나옵니다. 러너가 이것을 사용자 설정으로 보고 `misconfigured`로
  분류했습니다. `cells.json`의 `cli.claude.builtinPlugins`에 내장 플러그인 이름을 선언하고 그 밖의 플러그인만 문제로 보도록
  고쳤습니다(벤치마크 지문이 바뀜, 고정 전).
- init 이벤트에 `effort` 필드가 없습니다. effort 확인 방법은 로그인 뒤 실제 요청이 있는 실행에서 다시 봐야 합니다.
- 로그인 오류가 `infrastructure-failure`가 아니라 `misconfigured`로 적혔습니다(플러그인 문제가 먼저 걸림).
