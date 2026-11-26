# 비용 실험 (과제 세트 2, dev)

"같은 과제를 통과시키는 데 드는 비용이 라우팅으로 줄어드는가"를 실제 데스크톱 세션 3개(N: 라우팅 없음, R: 제품 그대로,
L: light 강제)로 재는 실험의 자료입니다. **세션은 아직 하나도 실행하지 않았습니다.**

| 문서 | 내용 |
|---|---|
| [PROTOCOL.md](PROTOCOL.md) | 사전 등록: 질문, arm, 결과 정의, 읽는 규칙, 한계 |
| [README.arm.md](README.arm.md) | arm 준비 순서와 명령 |
| [README.analysis.md](README.analysis.md) | 세션이 끝난 뒤의 분석 명령 |
| [prices.json](prices.json) | 정가(출처, 확인 날짜). 청구 금액이 아니라 모델 사이 비교 단위 |
| [../results/cost-posthoc-20261126/](../results/cost-posthoc-20261126/README.md) | 새 실행 없이 기존 기록을 환산한 사후 계산 |

- arm L은 제품을 그대로 쓰지 않습니다. `orchestration/`의 **사본**에 한 줄 패치를 적용해 설치합니다(`patch-arm-l.mjs`). 저장소의
  제품 코드는 바뀌지 않습니다.
- 이 폴더의 스크립트와 테스트는 네트워크를 쓰지 않고 API 키를 읽지 않습니다. 실제 세션은 judge를 호출합니다.
- 확인: `node --test *.test.mjs`, `node verify-arm-install.mjs`, `node freeze.mjs --check`. `scripts/test-all.sh`도 이 테스트를 돌립니다.
