# 칸 실험 1단계: 실행기가 쓴 원장 그대로

- 벤치마크 `ts2dev-cell-1`, 도구 `1.7.6`, 고정 기록 `../../cell-exp/FROZEN.json`. 2026-11-27, 8칸 × dev 과제 10개 = 80회.
- `ledger.jsonl`은 실행기가 쓴 그대로이고, 검토 줄도 다시 읽은 것도 없습니다. 이 원장만 읽으면 80회 가운데 41회만 집계됩니다
  (`passed` 39, `failed` 2, `needs-review` 17, `contaminated` 21, `misconfigured` 1).
- `contaminated` 21회 가운데 20회는 감사가 글자를 경로로 읽은 것이었습니다. 그것을 다시 읽고 눈가림 검토한 결과는
  [`../cell-exp-20261127-main-reread/`](../cell-exp-20261127-main-reread/README.md)에 있고, 무엇이 달라졌는지는
  `../../cell-exp/PROTOCOL.md` 10절에 편차로 적었습니다. 결과 표는 그쪽을 봅니다.
- 2026-11-29에 2단계의 두 칸만 이 원장에 덧붙였습니다(검토·다시 읽기 없음, 채점 결과만): `sonnet-high` 9/10(h18 실패;
  그 앞의 두 줄은 로그인 만료로 생긴 `infrastructure-failure`), `luna-xhigh` 7/10(h13, h15, h16 실패).
