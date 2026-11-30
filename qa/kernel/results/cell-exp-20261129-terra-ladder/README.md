# Terra의 max와 ultra: 2026-11-29

모델이 만든 합성 자료입니다. 과제 묶음 2의 dev 과제 열 개를 [`../../cell-exp-ladder/`](../../cell-exp-ladder/)
(고정된 `cell-exp` 1.7.6의 사본에 effort `ultra`와 `terra2` 칸만 더한 것)로 한 번씩 돌렸습니다.

| 칸 | 통과 | 비용 | 시간 | 비고 |
|---|---|---|---|---|
| terra2-max | 10/10 | $2.68 | 109분 | |
| terra2-ultra | 9/10 | $1.00 | 24분 | h15 실패. ultra에서는 Codex가 하위 에이전트를 스스로 띄워 원장 `status`가 `misconfigured` |

같은 과제의 1단계 기준: terra-xhigh 8/10, sol-high 9/10, opus-high 10/10
([`../cell-exp-20261127-main-reread/`](../cell-exp-20261127-main-reread/README.md)).
표는 채점 결과만 읽은 것이고, 감사 판정은 다시 읽기도 눈가림 검토도 하지 않았습니다. 두 실행기를 동시에 돌렸습니다.
