# 비용 실험 (과제 세트 2, dev)

"같은 과제를 통과시키는 데 드는 비용이 라우팅으로 줄어드는가"를 실제 데스크톱 세션 3개(N: 라우팅 없음, R: 제품 그대로,
L: light 강제)로 재는 실험의 자료입니다. 실행 1은 끝났고 질문에 답하지 못했습니다(judge 인증 실패로 라우팅 0건,
[결과](../results/cost-exp-20261126/README.md)). 실행 2(R과 L만, 제품 3.3.0)는 준비 중이고 **세션은 아직 실행하지 않았습니다.**

| 문서 | 내용 |
|---|---|
| [PROTOCOL.md](PROTOCOL.md) | 사전 등록: 질문, arm, 결과 정의, 읽는 규칙, 한계. 실행 1의 설정과 편차 |
| [RUN2.md](RUN2.md) | 실행 2의 사전 등록 추가 문서: 실행 1과 다른 것, 기준선(실행 1의 arm N), 읽는 법 |
| [README.arm.md](README.arm.md) | arm 준비 순서와 명령(실행 2의 순서는 맨 아래 절) |
| [README.analysis.md](README.analysis.md) | 세션이 끝난 뒤의 분석 명령 |
| [prices.json](prices.json) | 정가(출처, 확인 날짜). 청구 금액이 아니라 모델 사이 비교 단위 |
| [../results/cost-posthoc-20261126/](../results/cost-posthoc-20261126/README.md) | 새 실행 없이 기존 기록을 환산한 사후 계산 |

- arm L은 제품을 그대로 쓰지 않습니다. `orchestration/`의 **사본**에 한 줄 패치를 적용해 설치합니다(`patch-arm-l.mjs`). 저장소의
  제품 코드는 바뀌지 않습니다.
- 이 폴더의 스크립트와 테스트 가운데 `judge-check.mjs`의 실제 모드만 네트워크와 키를 씁니다(운영자가 세션 전에 직접 실행).
  그 밖의 스크립트와 테스트는 네트워크를 쓰지 않고 API 키를 읽지 않습니다. 실제 세션은 judge를 호출합니다.
- 기준 registry는 실행마다 다릅니다. 실행 1은 `../routing-exp/base-registry.json`(제품 3.2.0의 예제 registry에서 만든 것, light
  `high`·`xhigh`·`max`), 실행 2는 `base-registry-run2.json`(light `xhigh`·`max`만)입니다. `make-arm-config.mjs`는 설치된 registry를
  내용으로 알아봅니다. 실행 1의 기준은 첫 실험의 규칙 그대로, 현재 예제 registry에서 다시 만든 것과 같을 때만 받아들이므로 제품
  3.3.0에서는 거부됩니다. 그래서 지금의 제품으로는 실행 2만 준비할 수 있고, `arm-tools.test.mjs`의 전체 준비 검사는 실행 2의
  기준으로 돕니다(skip 없음). `../routing-exp/tools.test.mjs`는 제품 3.3.0에서는 파일을 읽어 들이는 단계에서 멈춥니다(fixture가
  light `high` 프로필을 이름으로 찾는데 그 프로필이 없음). 그래서 그 파일의 테스트 15개는 하나도 돌지 않습니다. 실행 1의 커밋(제품
  3.2.0)에서는 15개 모두 통과했습니다. 고정된 기록이라 고치지 않고, `scripts/test-all.sh`도 그 파일을 돌리지 않습니다.
- 고정 기록도 실행마다 있습니다. `FROZEN.json`은 실행 1의 기록이고 다시 쓰지 않습니다. `FROZEN.run2.json`은 실행 2의 기록입니다
  (`node freeze.mjs --run 2`). 한 번만 쓰고, 있으면 다시 쓰지 않습니다. `RUN2.md`의 사전 등록 부분과 `PROTOCOL.md` 전체의 해시가
  들어갑니다. 실행 1이 끝난 뒤 실행 2를 위해 바꾸거나 더한 도구 셋(`make-arm-config.mjs`,
  `verify-arm-install.mjs`, `judge-check.mjs`)은 `node freeze.mjs --check`가 이름을 알려 주기만 하고, `--check --strict`는 실패로
  봅니다. 실행 1이 쓴 도구는 `PROTOCOL.md` 3절의 커밋에 있습니다.
- 확인: `node --test *.test.mjs`, `node verify-arm-install.mjs --run 2`, `node judge-check.mjs --self-test`, `node freeze.mjs --check`, `node freeze.mjs --run 2 --check`(기록을 쓴 뒤). `scripts/test-all.sh`도 이 테스트를 돌립니다.
