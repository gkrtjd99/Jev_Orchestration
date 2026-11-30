# 0단계 두 번째 시도 (2026-11-26): 실제로 실행됐지만 집계 가능한 칸 없음

8칸 × h07. 채점까지 간 6칸은 모두 통과했습니다. 0단계는 원래 집계하지 않으며, 이 원장은 당시 도구(하네스 1.0.0)가 적은 그대로입니다.

- sol-high, astra-high는 시작 전에 거부됐습니다. 앞의 두 Codex 실행 중에 CLI가 빈 Codex 홈에 플러그인 캐시를 스스로 만들었고,
  러너가 이를 사용자 설정으로 봤습니다.
- Claude 4칸: 스트림의 응답 행에는 최종 출력 토큰이 없어 비용을 읽지 못했고, CLI가 effort를 어디에도 적지 않으며, 로그인 상태에서는
  내장 플러그인이 하나 더 나옵니다.
- luna-max, terra-xhigh: 모델과 effort는 기록에서 확인됐지만, 세션에 홈 폴더의 사용자 skill이 들어 있었습니다(Codex는 Codex 홈과
  상관없이 홈의 `.agents/skills`를 읽음). 같은 조건이 아니므로 `misconfigured`가 맞습니다.
- 유출 감사가 낸 `contaminated` 두 건(haiku, terra)은 기록을 다시 읽어 보니 오탐이었습니다(거부된 도구 호출, 파일 내용으로 쓴
  here-document 안의 상대 경로). 실제로 밖을 읽은 실행은 없었습니다.

이 기록을 근거로 도구를 고쳤습니다(하네스 1.2.0, `../../cell-exp/PROTOCOL.md` 4절). 고친 도구로 저장된 기록을 다시 읽으면
opus-high와 fable-high는 passed, haiku-xhigh와 sonnet-xhigh는 needs-review, luna-max와 terra-xhigh는 misconfigured입니다.
