# 비용 실험: arm 준비 (초안)

`PROTOCOL.md` 2~4절의 세 arm(N, R, L)을 준비하는 순서입니다. 여기의 스크립트는 네트워크를 쓰지 않고, 세션을 시작하지 않고,
API 키를 읽지 않으며, 실제 홈 디렉터리와 저장소의 `orchestration/`을 바꾸지 않습니다. 세션은 저장소 소유자 쪽에서 직접 엽니다.

| 파일 | 하는 일 |
|---|---|
| `patch-arm-l.mjs` | `orchestration/`을 작업 폴더에 복사하고 arm L 전용 패치(한 줄)를 사본에만 적용. 끈 규칙과 패치 전후 SHA-256을 `patch.json`에 기록 |
| `make-arm-config.mjs` | arm R / L의 registry 파일과 env 네 줄을 만들고 `summary.json`을 씀. `--verify`로 설치 결과 확인(L은 패치된 hook이 설치됐는지도 확인) |
| `project-hooks.mjs` | 일회용 설치의 hooks를 arm의 프로젝트 사본에 프로젝트 수준 hooks로 넣음(첫 실험의 도구 그대로) |
| `preflight.mjs` | 실행 전 점검(읽기 전용) |
| `verify-arm-install.mjs` | 아래 순서 전체를 임시 폴더에서 실제 설치기와 실제 hook으로 돌려 보는 오프라인 확인 |
| `session-prefix.txt`, `build-session-prompt.mjs`, `session-prompt.txt` | 세션 첫 메시지(문단 + 빈 줄 + `../taskset-2/main-prompt-dev.txt`) |
| `arm-tools.test.mjs` | 위 도구들의 테스트 |

## 실행 순서

### 0. 준비 전 확인

```bash
cd qa/kernel/cost-exp
node --test arm-tools.test.mjs            # 11 pass
node build-session-prompt.mjs --check     # session-prompt.txt matches ...
node verify-arm-install.mjs               # exit 0. arm별 hook 응답, protocolMismatches, armLNotLight를 JSON으로 출력
```

### 1. 작업 폴더

저장소와 worktree **밖**에 새 폴더를 하나 만들고 그 아래에 모두 둡니다. 홈 디렉터리 자체는 안 됩니다.

```bash
REPO=<이 worktree의 절대 경로>
EXP=$REPO/qa/kernel/cost-exp
BASE=$REPO/qa/kernel/routing-exp/base-registry.json
WORK=<저장소 밖의 새 폴더의 절대 경로>
mkdir -p "$WORK" "$WORK/home-r" "$WORK/home-l"
cp -R "$REPO/qa/kernel/taskset-2/template/" "$WORK/arm-n"
cp -R "$REPO/qa/kernel/taskset-2/template/" "$WORK/arm-r"
cp -R "$REPO/qa/kernel/taskset-2/template/" "$WORK/arm-l"
```

### 2. arm N

할 일이 없습니다. `$WORK/arm-n`에는 `.claude/` 폴더가 없어야 합니다(6번 점검이 확인합니다).

### 3. arm R (제품 그대로)

`<개인 env>`는 저장소 밖의 `chmod 600` 파일입니다(TypeSafe 키와 `JEV_ALLOW_EGRESS=true`). 도구는 이 파일을 읽지 않고 설치기에
경로만 넘깁니다. `--confirm-availability`는 "이 계정이 그 backend를 registry의 effort로 실행할 수 있다"는 실행하는 쪽의 진술입니다.

```bash
# 3-1) 기준 registry로 설치
node "$REPO/orchestration/scripts/install.mjs" --home "$WORK/home-r" --project "$WORK/arm-r" --runtime claude \
  --env-file <개인 env의 절대 경로> --registry "$BASE" --yes
# 3-2) arm 설정: $WORK/cost-exp-arm-R/{registry.json, env-lines.txt, summary.json}, 설치된 .env의 네 줄
node "$EXP/make-arm-config.mjs" --arm R --work "$WORK" \
  --config "$WORK/home-r/.config/jev-hooks/config.json" --env "$WORK/home-r/.config/jev-hooks/.env" \
  --confirm-availability sonnet --confirm-availability opus
# 3-3) 그 registry로 다시 설치
node "$REPO/orchestration/scripts/install.mjs" --home "$WORK/home-r" --project "$WORK/arm-r" --runtime claude \
  --registry "$WORK/cost-exp-arm-R/registry.json" --yes
# 3-4) 확인: ok가 true, hookRuntime이 "repository product"
node "$EXP/make-arm-config.mjs" --verify --arm R --work "$WORK" --config "$WORK/home-r/.config/jev-hooks/config.json"
# 3-5) 프로젝트 수준 hooks. 반드시 마지막 설치 뒤에 합니다
node "$EXP/project-hooks.mjs" --work "$WORK" --home "$WORK/home-r" --project "$WORK/arm-r"
```

### 4. arm L (light 강제: 패치된 사본에서 설치)

L은 **두 번의 설치 모두** 저장소의 `orchestration/`이 아니라 패치된 사본 `$WORK/cost-exp-orchestration-L`의 설치기를 씁니다.

```bash
# 4-0) 사본을 만들고 패치. $WORK/cost-exp-arm-L/patch.json에 끈 규칙 3개와 optimizer.mjs의 패치 전후 해시가 남습니다.
#      바꿀 줄이 정확히 한 번 나오지 않으면 exit 1로 멈추고 사본을 지웁니다(제품이 바뀐 것이니 패치를 다시 검토).
node "$EXP/patch-arm-l.mjs" --work "$WORK"
node "$EXP/patch-arm-l.mjs" --verify --work "$WORK"        # ok: true
PATCHED=$WORK/cost-exp-orchestration-L
# 4-1) 기준 registry로 설치(패치된 사본의 설치기)
node "$PATCHED/scripts/install.mjs" --home "$WORK/home-l" --project "$WORK/arm-l" --runtime claude \
  --env-file <개인 env의 절대 경로> --registry "$BASE" --yes
# 4-2) arm 설정. patch.json이 없거나 사본이 기록과 다르면 아무것도 쓰지 않고 멈춥니다. summary.json의 patch에 패치가 기록됩니다
node "$EXP/make-arm-config.mjs" --arm L --work "$WORK" \
  --config "$WORK/home-l/.config/jev-hooks/config.json" --env "$WORK/home-l/.config/jev-hooks/.env" \
  --confirm-availability sonnet --confirm-availability opus
# 4-3) 그 registry로 다시 설치(패치된 사본의 설치기)
node "$PATCHED/scripts/install.mjs" --home "$WORK/home-l" --project "$WORK/arm-l" --runtime claude \
  --registry "$WORK/cost-exp-arm-L/registry.json" --yes
# 4-4) 확인: ok가 true, hookRuntime이 "patched copy"(설치된 optimizer.mjs의 해시가 patch.json의 sha256After와 같음)
node "$EXP/make-arm-config.mjs" --verify --arm L --work "$WORK" --config "$WORK/home-l/.config/jev-hooks/config.json"
# 4-5) 프로젝트 수준 hooks
node "$EXP/project-hooks.mjs" --work "$WORK" --home "$WORK/home-l" --project "$WORK/arm-l"
```

- 패치는 `orchestration/src/optimizer.mjs`의 `eligibleProfiles`에서 한 줄만 바꿉니다. 꺼지는 규칙: "불확실한 분류 → 최소 standard",
  "위험이 normal이 아님 → 최소 standard", "broad한 implement → 최소 standard". plan → strategic, review → standard, effort 규칙,
  가용성 규칙은 그대로입니다.
- L의 registry는 R의 registry와 `enabled` 값만 다릅니다(`claude-standard`, `claude-strategic`이 꺼짐). light 항목의 역할은
  research·documentation·implement뿐이므로, **judge가 위임의 역할을 review나 plan으로 분류하면 L은 여전히 보류합니다**
  (`no_compatible_profile`, 기본 모델로 실행). 같은 답에서 R은 review standard / plan strategic 프로필로 보냅니다.
  subagent type이 `general-purpose`라는 것은 역할을 정하지 않습니다(역할은 judge가 과제 글을 보고 정합니다). 그래서 이 실험의
  과제에서도 일어날 수 있습니다. 앞선 결과의 route 41개는 모두 implement였지만 보장은 아닙니다. 일어나면 PROTOCOL.md 규칙 15대로
  분석에서 "light로 실행되지 않은 위임"으로 처리됩니다. `verify-arm-install.mjs`가 이 경우를 직접 돌려 `armLNotLight`에 적습니다.
- L은 제품의 동작이 아닙니다. `summary.json`의 `patch`와 `patch.json`을 결과에 함께 적습니다(PROTOCOL.md 2절).

### 5. 사용자 수준 agent 파일 (세션을 돌리는 쪽이 직접)

L의 프로필 파일 9개는 R의 27개 중 light 프로필과 이름·내용이 같습니다(테스트와 6번 점검이 확인). **arm R의 집합만** 복사합니다.

```bash
cp "$WORK/home-r/.claude/agents"/jev4_*.md ~/.claude/agents/      # 이 폴더의 스크립트는 하지 않습니다
# 세 세션이 모두 끝난 뒤, 복사한 이름만 지웁니다:
for f in "$WORK/home-r/.claude/agents"/jev4_*.md; do rm -f ~/.claude/agents/"$(basename "$f")"; done
```

### 6. 실행 전 점검

세션을 열기 직전에, 데스크톱 앱을 띄우는 것과 같은 환경에서 실행합니다. 읽기만 합니다. `ok`가 `true`여야 합니다.

```bash
node "$EXP/preflight.mjs" --work "$WORK" \
  --settings <사용자 수준 settings.json의 절대 경로> --agents <사용자 수준 agents 폴더의 절대 경로>
```

보는 것: arm N에 `.claude`가 없는지, 이름을 준 settings 파일에 jev-hook 명령이 없는지, R·L의 프로젝트 hooks가 자기 설치를
가리키는지, 세 프로젝트 사본이 템플릿 그대로인지, `JEV_*`/`TYPESAFE_*` 환경 변수가 없는지, **L에 패치된 hook이, R에 저장소의
hook이 설치돼 있는지**, agents 폴더가 arm R의 파일과 같은지.

hook 확인의 범위: 설치된 runtime(`<home>/.local/share/jev-hooks/<버전>/`의 `src/`, `bin/` 아래 모든 파일)을 저장소의 파일과 하나씩
비교합니다. L은 패치된 파일만 `patch.json`의 `sha256After`이고 나머지는 저장소와 같아야 하며, R은 전부 저장소와 같아야 합니다.
저장소에 없는 파일이 있어도 문제로 봅니다. 그리고 `patch-arm-l.mjs --verify`(점검에 포함)는 패치된 파일뿐 아니라 **저장소의
`orchestration/` 전체**가 사본을 만들 때의 tree(`patch.json`의 `repositoryTree`)와 같은지 봅니다. 사본을 만든 뒤 제품이 바뀌었으면
R과 L이 패치 말고도 달라지므로 사본을 지우고 4-0부터 다시 합니다.

### 7. 세션 시작

세 세션 모두 첫 메시지는 `session-prompt.txt` 전체입니다(각각 `$WORK/arm-n`, `$WORK/arm-r`, `$WORK/arm-l`에서, 권한 모드 `auto`).

## 설치 확인이 보여 주는 것 (`verify-arm-install.mjs`)

위임 prompt는 `tasks-dev.json`의 첫 과제(h01) 글 그대로이고, judge 대역(127.0.0.1)이 아홉 가지로 답합니다. (a)~(e)는 implement
역할, (f)~(i)는 judge가 고를 수 있는 나머지 역할입니다(확실, 보통).

| judge의 답 | arm R (제품) | arm L (패치) | 패치 없는 제품 + L의 registry |
|---|---|---|---|
| (a) 확실, 보통 | light xhigh | light xhigh | light xhigh |
| (b) 불확실(정보 확신 0.5 < 0.55) | standard high | light xhigh | 보류 `no_compatible_profile` |
| (c) 위험 sensitive | standard xhigh | light xhigh | 보류 `no_compatible_profile` |
| (d) 추론 deep | **light xhigh** | light xhigh | light xhigh |
| (e) 복잡도 broad | standard xhigh | light xhigh | 보류 `no_compatible_profile` |
| (f) 역할 review | review standard high | **보류 `no_compatible_profile`** | 보류 `no_compatible_profile` |
| (g) 역할 plan | plan strategic high | **보류 `no_compatible_profile`** | 보류 `no_compatible_profile` |
| (h) 역할 research | research light xhigh | research light xhigh | research light xhigh |
| (i) 역할 documentation | documentation light xhigh | documentation light xhigh | documentation light xhigh |

마지막 열이 첫 실험의 arm L에서 일어난 일이고, 가운데 열과의 차이가 패치입니다.

**L이 light로 가지 않는 경우 둘.** (f)와 (g)에서 L은 패치가 있어도 보류합니다(위 4절의 설명). 도구는 이것을 기대값으로 두고
(exit 0), 출력의 `armLNotLight`와 stderr의 `note:` 줄로 알립니다. PROTOCOL.md 2절에도 적혀 있습니다.

**R의 (d).** 제품은 추론 deep만으로는 최소 slot을 올리지 않습니다(위험, 불확실, review, broad한 implement만 올림). 그래서 R도
(d)에서는 light xhigh로 갑니다. PROTOCOL.md 2절의 표가 이 동작을 적고 있고, 도구는 문서와 설치된 hook이 다르면 그 차이를
출력의 `protocolMismatches`에 적습니다(지금은 비어 있음).

대역은 프로필 선택 질문에 항상 첫 후보를 고릅니다. 실제 judge는 후보가 둘 이상일 때(L에서는 light xhigh와 light max) 다른 후보를
고르거나 기권할 수 있습니다. 그 경우는 PROTOCOL.md 규칙 15가 다룹니다.
