# 근거 탐색 진입점

이 파일은 문서·코드의 **위치**만 안내합니다. 작업 지시, 도구 허가, 자동 라우팅 정책의 정본이 아닙니다. 링크가 맞는지 확인하고 해당 원문을 읽으세요. 기존 문서와 사용자 편집 영역은 자동으로 교체하지 않습니다.

- 제품 범위와 실행 경로: [README.md](README.md)
- 훅 없는 ultracode 계획 보조: [docs/ULTRACODE.ko.md](docs/ULTRACODE.ko.md)
- `controller` 계획 규약·실패/보류·계측: [docs/CONTROLLER.ko.md](docs/CONTROLLER.ko.md)
- 설치·동의·native 프로필: [docs/SETUP.ko.md](docs/SETUP.ko.md)
- 보안 경계와 누출 주의: [docs/SECURITY.ko.md](docs/SECURITY.ko.md)
- 실행 검증의 의미와 재현: [docs/VERIFICATION.ko.md](docs/VERIFICATION.ko.md)
- native hook 판단 계층: [docs/KERNEL.ko.md](docs/KERNEL.ko.md), 구현 [orchestration/src/hooks.mjs](orchestration/src/hooks.mjs), [orchestration/src/router.mjs](orchestration/src/router.mjs), [orchestration/src/kernel/kernel.mjs](orchestration/src/kernel/kernel.mjs)
- 라우팅 근거와 구조: [docs/ROUTING_EVIDENCE.ko.md](docs/ROUTING_EVIDENCE.ko.md), [docs/ROUTING_STRUCTURE.ko.md](docs/ROUTING_STRUCTURE.ko.md)
- Workflow `route` 정책 구현·회귀: [orchestration/src/workflow-scan.mjs](orchestration/src/workflow-scan.mjs), [orchestration/test/workflow-route.test.mjs](orchestration/test/workflow-route.test.mjs)
- ultracode 계획 보조 구현·회귀: [orchestration/src/ultracode-advisor.mjs](orchestration/src/ultracode-advisor.mjs), [orchestration/bin/jev-plan.mjs](orchestration/bin/jev-plan.mjs), [orchestration/test/ultracode-advisor.test.mjs](orchestration/test/ultracode-advisor.test.mjs)
- `controller` 구현: [orchestration/src/controller-plan.mjs](orchestration/src/controller-plan.mjs), [orchestration/src/controller-hooks.mjs](orchestration/src/controller-hooks.mjs)
- `controller` 근거 예제·회귀: [orchestration/test/controller.test.mjs](orchestration/test/controller.test.mjs)
- 이전 Jev 판단 감사: [reports/DECISION_AUDIT_20260925.md](reports/DECISION_AUDIT_20260925.md)

Reporivet의 **기존 근거로 향하는 얇은 진입점** 원칙만 참고했습니다. Reporivet CLI 자체를 설치·실행하거나 이 파일을 그 도구의 managed block으로 가장하지 않습니다.
