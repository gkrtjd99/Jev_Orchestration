# 설치·환경·인증·이전

**ultracode에서 훅 없이 계획부터 Jev를 사용하는 새 경로는 [ULTRACODE.ko.md](ULTRACODE.ko.md)를 따르세요.** 아래 설치기는 기존 native hook용이며, 새 지침을 쓰기 위해 실행할 필요가 없습니다. 저장소의 `CLAUDE.md`·project skill은 다른 프로젝트나 사용자 HOME에 자동 배포되지 않습니다. 지침을 읽는 것과 실제 TypeSafe 전송 동의는 별개입니다.

## 1. 세 종류의 확인은 별개입니다

Claude/Codex의 기존 로그인은 native Main/worker 실행용입니다. **Jev는 TypeSafe API 키가 별도**입니다. API 키 존재, 모델 registry의 선언, 실제 native child 실행 확인도 서로 다릅니다. OAuth 토큰이나 `auth.json`을 오케스트레이션 env로 복사하지 마세요. production runtime은 native 인증 저장소를 읽거나 인증 자료를 수집하지 않습니다.

기존 Claude/Codex는 평소처럼 로그인하고 native 모델 접근을 확인합니다. 이 확장은 생성모델 API를 직접 호출하지 않습니다. 설치 후에도 Main 모델은 호스트에서 직접 선택합니다.

## 2. 모델 registry 준비

`orchestration/config/registry.example.json`을 개인 설정 파일로 복사하세요. JSON의 `models` 배열에서 각 항목을 편집합니다.

- `model`: 호스트에 요청할 실제 모델 ID 또는 명시적인 alias.
- `backend`: 확인된 실제 backend 모델. alias 이름으로 추측하지 않습니다.
- `supportedEfforts`: 해당 모델과 **실제 실행 경로**가 지원하는 값만 유지.
- `effortByIntent`: brief/balanced/deep/exhaustive를 지원 effort에 명시적으로 대응.
- `availability`: 확인 전 `declared`; 계정 접근/지원 설정을 확인한 것만 `confirmed`. 사용 불가는 `unavailable`.
- `capabilitySource`: 누가 언제 무엇으로 확인했는지. 이것은 실제 worker 실행 증거와 다릅니다.
- `resolvesTo`(선택): 이 항목이 host에서 **어떤 구체 모델 id로 기록되는지** 사용자가 확인해 적는 목록입니다. `model`/`backend`에 별칭(`opus`, `sonnet`)을 쓰면 host는 대화 기록에 자기가 풀어 낸 id를 적기 때문에, 이 선언이 없으면 그 항목의 평가 자료는 가져올 수 없습니다. 항목의 다른 키와 같은 층에 적습니다.

  ```json
  { "id": "claude-standard", "runtime": "claude", "slot": "standard", "model": "opus", "backend": "opus",
    "resolvesTo": ["<host가 기록한 id를 확인해서 적기>"], "...": "나머지 키는 그대로" }
  ```

  예제 파일에는 `claude-micro` 항목에 자리 표시 값(`EXAMPLE-ONLY.replace-with-the-id-your-host-records`)만 들어 있습니다. **실제 id가 아니므로 그대로 쓰지 말고**, 필요 없으면 줄을 지우세요. 넣을 값은 세션을 한 번 돌린 뒤 결과 수집기의 `--dry-run` 요약(`modelMatch.undeclared`)에서 확인합니다. 1~8개, 와일드카드 불가, 완전히 같은 문자열만 인정됩니다. `backend`가 구체 id이고 host가 같은 id를 기록하면 필요 없습니다. 이 필드를 추가·변경·삭제하면 그 항목의 프로필 fingerprint가 바뀌므로 **다시 설치**해야 하고, 그 전에 가져온 평가 자료는 세지 않게 됩니다. 순서와 규칙 전체는 [KERNEL의 "평가 행이 만들어지려면"](KERNEL.ko.md#평가-행이-만들어지려면)에 있습니다.

기본 registry는 runtime마다 네 계층입니다(2026-11-27 계층표): micro=Haiku/Luna, light=Sonnet/Terra, standard=Opus/Sol, strategic=Fable/Astra. micro는 읽기 전용 근거 탐색(`research`)에만 쓰이고 effort는 하나뿐입니다(Haiku `xhigh`, Luna `max`). 값이 매우 싼 모델은 낮은 effort로 나눠 쓰지 않는다는 결정입니다. 실제로 xhigh를 지원하지 않으면 그 값을 제거하고 모든 intent mapping도 일치하게 수정하세요. 조용히 effort를 낮추는 보정은 하지 않습니다.

**effort 사다리 (2026-11-27).** 모델마다 시작 effort는 하나이고, 과제를 보고 effort를 고르지 않습니다. `effortByIntent`의 순서(`brief` → `balanced` → `deep` → `exhaustive`)가 사다리입니다. `brief`가 시작 effort이고, 뒤의 값은 실패한 뒤에만 쓰입니다.

| 등급 | 시작 effort | 실패하면 |
|---|---|---|
| micro (Haiku / Luna) | Haiku `xhigh`, Luna `max` | 다음 모델로 |
| light (Sonnet / Terra) | Sonnet `high`, Terra `xhigh` | Sonnet은 `xhigh`, `max`; Terra는 `max`; 그다음 다음 모델 (2026-11-29: Sonnet 시작을 `high`로 낮추고, `max`보다 나은 적이 없던 Terra `ultra`를 뺌) |
| standard (Opus / Sol) | `high` | `xhigh`, 그다음 다음 모델 |
| strategic (Fable / Astra) | `medium` | `high`, 그다음 `xhigh` |

실패한 작업을 다시 위임하면 한 칸만 올라갑니다. 같은 모델에 다음 effort가 있으면 그 effort(`more_effort_same_model`), 없으면 다음 등급 모델의 시작 effort(`escalate_to_next_tier`)입니다. 사용자가 넣은 registry도 같은 규칙으로 읽습니다: 첫 값이 시작 effort입니다. 등급 사이에서 고르는 두 번째 Jev 판단은 기본으로 꺼져 있고 `optimization.jevSelectProfile`로 켭니다. ultracode 계획 보조(`jev-plan`)는 기계적 작업을 가리지 못하므로, 기본 Sonnet `high`를 포함해 light 후보를 `xhigh`·`max`로만 냅니다. `controller`는 light를 `xhigh`로만 요청하므로, light에 `xhigh`가 없는 registry에서는 일반 근거 탐색이 `confirmed_profile_unavailable`로 보류됩니다. 이미 설치된 config는 저장된 registry를 그대로 유지합니다. 설치기는 light 항목이 기본 시작 effort보다 낮은 effort를 선언하면 결과의 `notices`(`LIGHT_EFFORT_BELOW_XHIGH`)로 그 항목 id만 알리고 바꾸지 않습니다. 허용되는 값은 Claude light(Sonnet)가 `high`·`xhigh`·`max`, Codex light(Terra)가 `xhigh`·`max`·`ultra`입니다. 코드 이름에는 `XHIGH`가 들어 있지만 Sonnet `high`는 알리지 않습니다. 새 기본값을 쓰려면 갱신한 registry 파일을 `--registry`로 지정해 다시 설치하세요.

가용성 확인이 없으면 자동 후보가 생기지 않습니다. 이름을 공식 문서에서 보았다는 사실만으로 모든 항목을 confirmed로 바꾸지 마세요.

### 스스로 조정하는 시작 등급

훅이 직접 본 결과(보고가 완료로 판정됨, 또는 실패한 시도로 기록됨)를 **프로필과 작업 종류별로** 쌓고, 첫 시도가 시작하는 등급을 거기에 맞춥니다. 모델마다 손으로 정하지 않습니다.

- **기록**: 위임마다 한 번, `(프로필, 역할|크기)`에 통과·실패를 남깁니다(크기는 Jev의 예/아니오 답에서 나오는 small·bounded·broad 셋입니다). 최근 40건만 보관합니다. 통과·실패는 보고 판정의 **"작업이 끝났는가" 예/아니오 답**으로 정합니다(0.7 이상 통과, 0.3 이하 실패, 그 사이는 세지 않음). 끝나지 않은 보고라도 작업자가 막혔거나(`blocked`) 과제를 다시 짜야 하는(`reframe`) 경우는 모델 탓이 아니므로 세지 않습니다. 이 셋은 모두 예/아니오로 묻습니다. 예전에는 `complete/retry/replan/escalate` 넷 중 하나를 고르게 했는데, 실제 세션에서 분명히 미완료인 보고의 확신이 0.25~0.59로 갈려(끝나지 않은 보고는 `retry`·`replan`·`escalate`에 모두 걸칩니다) 표본이 쌓이지 않았습니다.
- **올림**: 어떤 등급이 그 종류의 작업에서 10건 이상 쌓였고 통과율이 0.5 미만이면, 그 종류는 한 등급 위에서 시작합니다.
- **내림**: Jev가 정한 등급보다 한 등급 아래가 그 종류에서 10건 이상, 통과율 0.8 이상이면 그 아래 등급에서 시작합니다.
- **탐색**: 아래 등급의 기록이 아직 10건이 안 되면, 보통 위험이고 분류가 확실한 작업의 10%를 그 등급으로 보내 봅니다(과제 글로 정해지는 고정 추첨이라 같은 과제는 늘 같은 결과). 실패하면 effort 사다리가 한 칸씩 다시 올립니다.
- **새 모델**: 프로필은 registry 항목 전체의 fingerprint로 구분하므로, 항목의 모델을 바꾸면 기록 없이 새로 시작하고 같은 방식으로 측정됩니다.
- 민감하거나 분류가 불확실한 작업은 내리지 않습니다(올리는 것은 항상 가능). 계획처럼 아래 등급이 그 역할을 맡지 못하면 내릴 곳이 없습니다.
- effort는 조정하지 않습니다. 움직이는 것은 시작 등급뿐입니다.

설정은 `optimization.adaptive`(`mode`: `off`·`record`·`active`, 기본 `off`; `exploreRate`, `minimumSamples`, `passFloor`, `failCeiling`, `window`)이고, `.env`의 `JEV_ADAPTIVE_MODE`로 mode만 바꿀 수 있습니다. `record`는 기록만 하고 라우팅은 그대로입니다. 기록은 상태 폴더의 `evaluations/observed.json`에 있고 과제 글이나 보고 글은 들어가지 않습니다. 현재 기록과 그 의미는 `node orchestration/scripts/observed.mjs --config <설치된 config.json>`으로 봅니다.

기본 구성은 줄인 구성이다(2026-11-28 실제 세션 비교: 합성 과제 12개, Main Opus high, 훅 없음 평균 $3.33 대 줄인 구성 평균 $2.58, 모두 12/12 통과; 과제가 쉬운 편이고 조건당 2~3회뿐이다). `optimization.keepNativeFrom`(기본 `standard`, `.env`의 `JEV_KEEP_NATIVE_FROM`; `off`로 끔)은 첫 시도에서 그 등급 이상으로 판정된 작업을 훅이 아예 손대지 않고 원래 호출 그대로 지나가게 한다. 즉 라우팅은 더 싼 등급으로 내리는 일만 한다(재시도는 그대로 라우팅된다). 손대지 않은 호출은 Main의 모델을 물려받으므로, Main이 Opus보다 큰 모델이면 그 작업은 그 모델에서 돈다. `optimization.raiseOnUncertainty`(기본 `false`, `JEV_RAISE_ON_UNCERTAINTY=true`로 켬)를 켜야 판정이 망설일 때 등급을 올린다. 시작 등급 자동 조정(`JEV_ADAPTIVE_MODE`)과 보고 판정(`JEV_SUPERVISOR_MODE`)도 기본은 꺼져 있다. 이미 설치된 설정 파일에는 예전 값이 적혀 있으므로 다시 설치하거나 `.env`로 바꿔야 적용된다.

이 기록은 훅 자신의 보고 판정에서 나온 것이지 독립 채점이 아닙니다. 독립 채점 결과를 가져와(`node orchestration/scripts/feedback.mjs`) 후보가 측정돼 있으면 그쪽이 우선합니다. 판정 정확도는 [합성 보고 측정](../qa/kernel/results/judge-eval-20261127/README.md)을 보세요.

### 작업별 시작 등급

| 작업 | 시작 |
|---|---|
| 범위가 정해진 읽기 전용 조회 | Haiku xhigh / Luna max |
| 읽기·문서·범위가 정해진 구현 | Sonnet high / Terra xhigh |
| 여러 모듈에 걸친 구현, 검토, 민감하거나 판단이 불확실한 작업 | Opus / Sol high |
| 계획 | Fable / Astra medium |

실제 모델명과 지원 effort는 사용자가 확인한 registry를 따릅니다. 동일 effort 이름을 모델 간 동일 성능으로 간주하지 않습니다. `max`를 고르기 위해 이전 설정으로 먼저 실패할 의무가 없고, max로 실패해야 상위 모델을 고를 수 있는 것도 아닙니다. 가격·성공률을 만들어 넣지 않았습니다.

### 지원 운영체제

macOS/Linux/WSL 대상입니다. Windows native shell 설치는 검증하지 않았습니다. 런타임 외부 npm 패키지 의존성은 없습니다.

## 3. env 준비

저장소 밖의 파일에 아래 형태로 저장하고 `chmod 600`을 적용합니다. `export`, 중복 key, 셸 명령 치환은 지원하지 않습니다.

```dotenv
TYPESAFE_API_KEY=YOUR_ACTUAL_KEY
JEV_MODEL=jev-latest
JEV_MODE=shadow
JEV_ALLOW_EGRESS=false
JEV_CONTROLLER_CRITIQUE=false
JEV_OTEL_ENABLED=false
JEV_OTEL_ENDPOINT=http://127.0.0.1:4318
JEV_CODEX_REWRITE_APPROVED=false
JEV_CODEX_COLLABORATION_REWRITE_APPROVED=false
JEV_CODEX_MAIN_MODEL_CEILING=false
JEV_CODEX_TRUSTED_PROJECTS=false
JEV_CODEX_SOL_ASTRA_ESCALATION=false
JEV_RETAIN_PROMPT_TEXT=false
JEV_SHARE_PLAN_CONTEXT=false
# JEV_WORKFLOW_POLICY: warn | block | route
JEV_WORKFLOW_POLICY=warn
JEV_MAX_EFFORT_ALLOWED=true
JEV_ALLOW_ECONOMY_CANDIDATES=false
JEV_READ_ADVICE=false
JEV_OBJECTIVE=balanced
JEV_EVALUATION_CONTEXT=native-default-unvalidated
# JEV_ADAPTIVE_MODE: off | record | active
JEV_ADAPTIVE_MODE=off
JEV_KEEP_NATIVE_FROM=standard
JEV_RAISE_ON_UNCERTAINTY=false
```

`TYPESAFE_API_KEY` 이외는 이 확장의 설정입니다. 위 값은 모두 기본값입니다. 본문에서 따로 다루지 않는 세 값은 다음과 같습니다.

- `JEV_MAX_EFFORT_ALLOWED`(기본 `true`): `false`이면 `max` effort 프로필을 후보에서 빼고(`max-not-authorized`), controller도 `max`를 요청할 자리에서 `xhigh`를 요청합니다.
- `JEV_ALLOW_ECONOMY_CANDIDATES`(기본 `false`): 값은 읽고 검사하지만 현재 코드에서는 라우팅에 쓰이지 않습니다.
- `JEV_READ_ADVICE`(기본 `false`): `true`이고 `JEV_ALLOW_EGRESS=true`이면 Claude `Read` 호출에도 문서 권고 hook이 실행됩니다. `Read` matcher는 설치할 때 등록되므로 이 값을 바꾸면 다시 설치하세요.

`JEV_OBJECTIVE`는 비교 가능한 실제 자료가 없으면 가격/속도 최적화를 증명하지 않습니다. `JEV_EVALUATION_CONTEXT`는 평가 환경 식별자이며 기본 상태에서는 학습 자료를 사용하지 않습니다. 평가 자료를 모으려면 **세션을 돌리기 전에** 기본값이 아닌 이름으로 바꿔야 합니다. 기본값으로 돌린 세션은 나중에 이름을 붙여도 자료가 되지 않습니다.

이 설치기는 입력 env를 **`~/.config/jev-hooks/.env`로 복사**합니다. v2.3처럼 원래 외부 파일을 계속 참조하는 방식이 아닙니다. 설치 후에는 설치된 env를 바꾸거나, 원본 env를 변경한 뒤 재설치하세요. 셸 환경 변수가 같은 이름으로 설정돼 있으면 설치된 파일보다 우선합니다. 단 `TYPESAFE_API_KEY`는 반대입니다. 설치된 `.env`의 키가 우선하고, 그 파일에 키가 없을 때만 셸의 값을 씁니다. 셸에 남은 옛 키 때문에 라우팅된 위임이 모두 HTTP 401로 끝난 일이 있었기 때문입니다. `source`는 불필요합니다.

기본 endpoint는 TypeSafe의 공식 HTTPS origin만 허용합니다. custom gateway는 신뢰된 config에서 allowlist를 명시적으로 수정해야 하며, 일반 OpenAI chat-completions 주소를 대체 입력으로 넣지 않습니다.

## 4. 설치

```bash
node orchestration/scripts/install.mjs \
  --project /absolute/project --runtime both \
  --registry /absolute/models.local.json \
  --env-file /absolute/private-setup.env --mode shadow
# 위 명령은 계획만 출력합니다. 확인 후 --yes 추가:
node orchestration/scripts/install.mjs \
  --project /absolute/project --runtime both \
  --registry /absolute/models.local.json \
  --env-file /absolute/private-setup.env --mode shadow --yes
```

`--runtime claude` 또는 `codex`로 한 호스트만 설치할 수 있습니다. 설치 위치는 다음과 같습니다.

```text
~/.config/jev-hooks/config.json        # 프로젝트 allowlist, registry, 검증 조건
~/.config/jev-hooks/.env               # 비밀키, 동작 모드: owner-only
~/.config/jev-hooks/installation.json  # 소유 파일·hash
~/.local/share/jev-hooks/3.3.0/        # 작고 단일한 JS hook runtime
~/.local/state/jev-hooks/             # 캐시·메타데이터·명시적 평가 자료
~/.claude/settings.json + agents/    # 선택한 호스트만
~/.codex/hooks.json + agents/        # 선택한 호스트만
```

기존 Main 모델, 권한, 로그인, CLAUDE.md/AGENTS.md, `.codex/config.toml`은 바꾸지 않습니다. 기존 hooks는 병합하고 소유 파일이 편집돼 있으면 덮어쓰지 않습니다. 이전 project-local Jev hooks는 자동 삭제하지 않고 이전 절차를 요구합니다.

호스트를 재시작하고 `/hooks`에서 등록된 command를 검토/신뢰하세요. hook을 신뢰하는 것과 프로젝트를 신뢰하는 것은 별개일 수 있습니다. 설치기는 trust bypass를 등록하지 않습니다. 새 agent 정의도 호스트가 읽었는지 확인하세요.

## 5. 활성화 순서

### Claude controller (기존 active와 다른 opt-in)

`--runtime claude --mode controller`로 **설치 계획을 검토한 뒤** `--yes`를 선택하면, 모든 Claude `PreToolUse`를 관찰하는 matcher와 confirmed native 프로필이 설치됩니다. Main은 직접 구현/탐색/테스트를 하지 않고 native worker만 배정합니다. 프로젝트의 `.jev`를 owner-only(0700)로 **직접 준비**하고 [controller 계획·수용 규약](CONTROLLER.ko.md)을 따르세요. 기존 설정의 `JEV_MODE` 값만 `controller`로 바꾸면 설치된 matcher가 Main의 도구를 관찰하지 못할 수 있습니다. **반드시 재설치**하고 `/hooks` 등록을 확인하세요. Codex에는 이 모드의 프로필 자동 선택이 적용되지 않습니다.

Jev 보조 검사는 기본 꺼짐입니다. `JEV_CONTROLLER_CRITIQUE=true`, `JEV_ALLOW_EGRESS=true`, `JEV_SHARE_PLAN_CONTEXT=true`를 동시에 명시하면 계획·task 요약이 TypeSafe로 전달됩니다. `JEV_OTEL_ENABLED=true`는 별도의 선택적 로컬 OTLP 전송이며 실제 UUIDv4·ingest 자격증명 또는 `obs run`의 OTEL 환경이 필요합니다. 두 연결은 native 모델 로그인과 무관합니다. 빈 키·가상의 프로젝트 ID로 수집 성공을 주장하지 마세요.

### 기존 Jev 라우팅

설치된 env에서 먼저 `JEV_ALLOW_EGRESS=true`, `JEV_MODE=shadow`로 판단 로그만 확인할 수 있습니다. **이때부터 사용자 위임 텍스트와 제한된 문서 메타데이터가 TypeSafe로 전송됩니다.** 소스 본문 전체나 전체 대화를 자동 업로드하지 않습니다. 위임에 직접 넣은 코드는 위임 텍스트의 일부입니다.

`advisory`로 바꾸면 Main에 권고가 전달되지만 pending call은 바뀌지 않습니다. 그 호출이 이미 실행되는 상황에서 같은 일을 중복 worker로 다시 시작하지 않도록 권고에 명시했습니다.

Claude에서 적용을 원하면 `JEV_MODE=active`로 전환합니다. 확인된 registry와 설치 profile hash, 현재 revision이 일치하는 지원 호출만 변경합니다.

Codex `active`는 위임 `message`와 `agent_type`을 보존하고 `model`과 `reasoning_effort`만 재작성합니다. 그래서 필수 문서나 단계 목표 같은 라우팅 안내는 worker에게 가지 않고 Main에게 보여 줍니다. 선택된 skill도 Codex worker에는 넣지 않습니다. `updatedInput`에는 `permissionDecision: allow`가 필요하므로 **`JEV_CODEX_REWRITE_APPROVED=true`를 별도로 설정하기 전에는 active에서도 권고만** 합니다. 실제 0.156.1에서 관측된 `collaborationspawn_agent`는 별도 `JEV_CODEX_COLLABORATION_REWRITE_APPROVED=true`까지 요구합니다. 이 값은 `JEV_CODEX_REWRITE_APPROVED=true`와 함께만 쓸 수 있습니다. 이것만 켜면 설정 검증이 `COLLABORATION_REWRITE_REQUIRES_CODEX_APPROVAL`로 실패해 설치와 hook 실행이 모두 오류로 끝납니다. 이름과 입력 필드 관측은 native 응답의 권한 의미를 증명하지 않으므로 격리된 실제 실행에서 검증하기 전에는 켜지 마세요. 두 값은 모델 접근 확인이나 일반적인 sandbox 권한을 대신하지 않습니다. 알려지지 않은 입력이 있으면 변경하지 않습니다.

Codex가 `spawn_agent`의 지시(`message`)를 암호문으로 넘기면, 그 위임은 라우팅하지 않고 그대로 둡니다(`ENCRYPTED_CODEX_BRIEF_PRESERVED`). 판정 모델은 암호문을 읽을 수 없어서, 그런 판정은 작업을 보지 않고 고른 것과 같습니다. 기록에 남은 Codex 판정 87건 중 81건이 이런 암호문을 보고 내린 것이었습니다. 예전 방식은 라우팅 안내를 `message` 뒤에 붙였는데, 그러면 암호문이 깨졌습니다. 그래서 2026-11-30과 12-03에 라우팅된 Codex 위임 12건이 모두, 하위 에이전트가 일을 시작하기 전에 `invalid_encrypted_content` 오류로 끝났습니다. 지금은 `message`를 건드리지 않습니다. 그래도 지시가 암호문인 동안에는 Codex 위임이 사실상 라우팅되지 않습니다. 아래 모델 상한은 라우팅과 별개로 그대로 적용됩니다.

아래 세 Codex 값(`JEV_CODEX_MAIN_MODEL_CEILING`, `JEV_CODEX_TRUSTED_PROJECTS`, `JEV_CODEX_SOL_ASTRA_ESCALATION`)은 모두 기본 `false`입니다. `safety.codexTrustPython`의 기본은 `null`이고, 이때는 `python3`를 씁니다.

`JEV_CODEX_MAIN_MODEL_CEILING=true`를 켜면 Codex 훅이 위임을 요청한 턴의 `model`을 기준으로 Jev 후보를 해당 티어 이하로 제한합니다. 명시한 `tool_input.model`이 더 높은 티어이거나 비교할 수 없는 모델이면 `JEV_MODE`, 프로젝트 allowlist, 전송 동의를 검사하기 전에 로컬에서 거부합니다. 같은 모델은 허용합니다. Codex가 훅 입력에 현재 턴의 `model`을 보내지 않으면 상한을 검사할 수 없으므로 모든 위임을 거부합니다. 티어는 레지스트리의 `micro`, `light`, `standard`, `strategic` 순서를 사용합니다. Codex에서 이후 적용하는 커스텀 역할이나 기본 worker 모델의 효과는 별도 호스트 정책의 범위입니다. 이 옵션은 TypeSafe 전송 범위를 넓히지 않습니다.

`JEV_CODEX_TRUSTED_PROJECTS=true`와 `JEV_ALLOW_EGRESS=true`를 함께 켜면 사용자 Codex `config.toml`에서 `trust_level = "trusted"`로 등록한 프로젝트에도 Jev 라우팅과 위임 본문·제한된 문서 메타데이터 전송이 적용됩니다. 새로 신뢰하거나 신뢰를 해제한 경로는 다음 훅부터 반영됩니다. 기존 Jev allowlist도 사용할 수 있습니다. 전역 범위의 신뢰 설정을 읽으려면 Python 3.11 이상이 필요하며, `safety.codexTrustPython`으로 실행 파일의 절대 경로를 지정할 수 있습니다.

모델 상한과 `JEV_CODEX_SOL_ASTRA_ESCALATION=true`를 함께 켜면 Sol Main이 선택한 예외 요청을 확인합니다. 같은 Main 턴이 **5분 이상** 진행됐고 Codex 로그에 **명령 또는 패치 실패가 한 건 이상** 있으면, 레지스트리에서 확인된 Astra를 명시한 위임을 허용합니다. 로그가 없거나 현재 턴에 연결할 수 없으면 기본 상한이 적용됩니다. 예외 판단은 로컬에서 하며 Main이 직접 요청하는 시점에 실행됩니다.

실제로 쓰는 방법은 원래 `claude` 또는 `codex`를 해당 프로젝트에서 실행하는 것입니다. 매번 Jev 명령은 필요 없습니다. Main이 native Agent/Task 또는 Codex spawn 위임을 제안하면 hook이 실행됩니다. 모든 프롬프트를 반드시 위임하거나 모든 도구 호출마다 Jev를 부르지는 않습니다.

계획 문맥은 기본적으로 **전송하지 않습니다**. 원한다면 `JEV_SHARE_PLAN_CONTEXT=true`를 명시하고, Main이 해당 프로젝트에 다음 JSON을 `.jev/routing-plan.json`으로 **권한 600**으로 작성하게 하세요. `goalHash`는 해당 부모 `UserPromptSubmit` 문장의 SHA-256입니다. 동의한 모드에서 hook이 Main에게 현재 해시와 작성 힌트를 제공합니다. 예시는 형태만 보여 주며, 해시를 추측해서 채우면 안 됩니다.

```json
{"schema":1,"goalHash":"<현재 부모 목표의 SHA-256>","summary":"작업 분해 및 판단 근거 요약","acceptance":"검증 조건","delegations":["worker별 예상 역할"]}
```

### 단계와 완료 목표 (선택)

계획에 `steps`를 넣으면 단계마다 "무엇이 되면 끝난 것인지"를 적을 수 있습니다.

```json
"steps":[
  {"id":"toggle","task":"토글과 저장 설정 구현","doneWhen":["새로고침 뒤에도 설정이 유지된다","단위 테스트가 통과한다"]},
  {"id":"toggle.ui","parent":"toggle","task":"토글 화면 표시","doneWhen":["설정 화면에 토글이 보인다"]}
]
```

- 단계는 16개 이하, `id`는 소문자·숫자·`.`·`_`·`-` 32자 이하, `task` 200자 이하, `doneWhen`은 1~3개(각 200자 이하)입니다.
- **깊이는 2까지입니다.** 단계 하나를 하위 단계로 한 번 나눌 수 있고(`parent`), 하위 단계는 더 나눌 수 없습니다(`PLAN_STEP_TOO_DEEP`). 폭(한 단계 아래 하위 단계 수)에는 따로 제한이 없습니다. 작업자가 스스로 만든 위임은 이 hook이 등급을 정하지 않으므로, 나누는 것은 Main이 합니다.
- 단계를 수행하는 위임의 과제 글에 **`JEV-STEP: <id>` 한 줄**을 넣습니다. 그러면 (1) 작업자 프롬프트에 그 단계의 완료 목표가 붙고, (2) `supervisor.outcome`이 `active`일 때 보고를 목표별로 판정하며, (3) 실패와 재시도가 과제 글이 아니라 단계 id로 묶입니다.
- 판정은 목표마다 "보고가 이 목표의 달성을 근거와 함께 보여 주는가"의 확률입니다. 어느 하나가 0.3 이하이면 **실패**, 모두 0.7 이상이면 **충족**, 그 사이는 **불명확**입니다. 실패만 기록되고, 그 단계를 같은 `JEV-STEP` 줄로 다시 위임하면 사다리의 한 칸 위로 갑니다. 보고가 재계획(`replan`)이나 결정 요청(`escalate`)으로 분류되면 등급을 올리지 않고 보류합니다. 불명확은 기록하지 않고 Main에게 알리기만 합니다.
- **계획 없이 작업자 하나에게 바로 맡긴 위임**(`JEV-STEP` 줄 없음)에는 대조할 목표가 없습니다. 이때는 같은 판정 요청에서 **"작업이 끝났는가"를 예/아니오로 따로 묻고**, 그 답이 0.3 이하이면 실패로 기록합니다(작업자가 막혔다거나 과제를 다시 짜야 한다는 답이 더 크면 기록하지 않습니다). 기록된 뒤 **같은 과제 글**로 다시 위임하면 사다리의 한 칸 위로 갑니다. 이 묶음은 과제 글만으로 정해지므로, 같은 세션에서 사용자가 새 프롬프트로 다시 시킨 뒤에도 이어집니다. 과제 글이 달라도 됩니다: 실패가 기록된 뒤에는 그 작업이 완료로 판정될 때까지, 다음 위임마다 분류 요청에 "이것이 끝나지 않은 그 일의 재시도이거나 남은 부분인가"라는 질문 하나가 더 붙고(Jev 호출 수는 그대로), 확률 0.7 이상이면 그 작업의 재시도로 보고 한 칸 올립니다. 실패한 과제 글 전체는 저장하지 않습니다. 대신 그 일이 무엇이었는지 알려 주는 세 가지를 실패 기록과 함께 상태 폴더에 남기고 이 질문에 같이 보냅니다. (1) **짧은 설명**: Main이 위임에 붙인 한 줄 `description`, 없으면 과제 글 앞부분, 비밀 패턴을 가린 뒤 최대 160자. (2) **대상 목록**: 과제 글이 적은 파일 경로와 백틱 이름, 최대 8개. (3) **과제 글 앞부분**: 비밀 패턴을 가린 뒤 처음 600자. 같은 일을 여러 번 시도했으면 처음 시도의 것을 남깁니다. 비밀 키 모양이 남아 있으면 이 앞부분은 버립니다. Jev는 이것과 새 위임을 비교해 **같은 일**(같은 함수·파일·기능·검사)일 때만 이어받기로 봅니다. 앞부분이 없을 때는 같은 파일의 새 요구나, 이름이 비슷한 다른 파일의 같은 수정도 이어받기로 보는 경우가 남았습니다. 합성 평가에서 앞부분을 넣자 이런 오판이 624건 중 16건에서 2건으로 줄었습니다. 나중에 만든 두 세트(각 196건)에서는 6건이 0건으로, 33건이 8~10건으로 줄었습니다. 처음에는 300자였는데, 작업 글이 마지막 문장에서 범위("도움말 검색에만 해당")를 말하면 그 문장이 잘려 같은 수정을 다른 영역에 하는 위임을 이어받기로 봤습니다. 600자로 늘리자 그런 세트에서 오판이 192건 중 12건에서 3건으로 줄었고, 다른 세트에서 나빠진 것은 없었습니다. 그래도 작업 글이 범위를 말하지 않으면, 같은 수정을 말로만 가리킨 다른 영역에 하는 위임("관리자 콘솔", "상호대차 대출")은 여전히 이어받기로 보는 경우가 있습니다. 같은 기능 위에 쌓는 후속 작업(평가 스크립트에 보정 그래프 추가, 이전이 끝난 뒤 옛 cron 삭제처럼)도 "앞선 작업이 있다"고 말하므로 재시도로 보는 경우가 있었습니다. 그래서 같은 요청에 신호를 좁힌 두 번째 질문(앞선 작업이 실패했거나 목표 일부가 남았으면 재시도, 작업 전체를 끝난 것으로 보고 목표 밖을 요청하면 다른 작업)을 함께 묻고, 두 확률의 평균이 0.7 이상일 때만 이어받기로 봅니다. 두 번째 질문만 쓰면 "남은 부분" 위임을 놓쳤고, 평균은 둘 다 지켰습니다. 결과를 보기 전에 고정한 블라인드 세트 두 개(오판 종류를 알려 주지 않고 만든 것)에서 오판이 4~5건에서 0건, 2건에서 1건으로 줄었고, 다른 세트에서 늘어난 것은 없었습니다. Jev 호출 수는 그대로이고 입력이 이어하기를 물을 때만 약 20% 늘어납니다. 그래서 이어받기로 본 위임에는 Main에게 한 줄을 알립니다: 어느 미완료 작업의 재시도로 봤는지(그 위임의 `description`)와 올라간 effort입니다. 다른 작업이라면 그 판단은 틀린 것이고, 영향은 높아진 effort와 그 보고가 완료로 판정되면 앞선 작업의 실패도 닫힌다는 것뿐입니다. 이어받기로 본 위임의 보고를 판정할 때는 같은 요청에 "이 보고가 그 미완료 작업의 목표(짧은 설명과 과제 글 앞부분)를 채웠다고 보여 주는가"를 하나 더 묻고, 확률이 0.3 미만이면 보고가 끝남으로 판정돼도 앞선 작업의 실패를 닫지 않고 Main에게 그렇게 알립니다. 위임 시점의 판단은 과제 글만 보지만, 보고에는 실제로 고친 파일이 나오기 때문입니다. 보고 112건(라벨을 모르는 다른 모델이 쓰고 결과를 보기 전에 고정)으로 4회 돌린 평가에서 같은 작업의 실패는 68건 중 62~64건이 닫혔고, 과제 글에 파일 이름이 있는 잘못된 이어받기는 6건 중 4~5건이 열린 채 남았습니다. 파일 이름이 없는 잘못된 이어받기 5건 중 4건은 보고 작성자도 원래 작업의 파일을 고쳤다고 써서 닫혔습니다(같은 코드로 본 것이므로 닫는 것이 맞습니다). 작업을 확실히 나누려면 계획 단계와 `JEV-STEP` 줄을 쓰세요. 그 경우에는 이 추정을 하지 않습니다. 설명이 없던 실제 세션에서는 틀만 같은 다른 작업 세 건이 실패한 작업의 재시도로 잘못 분류되어 필요 없이 높은 등급으로 올라갔습니다. 그래서 설명이 없는 실패 기록(설명을 남기기 전에 기록된 것)에는 이 질문을 하지 않고, 같은 과제 글로 다시 위임할 때만 재시도로 봅니다. 끝났는지가 불분명한 보고(0.3~0.7)와 막혔거나 다시 짜야 하는 보고는 기록하지 않습니다.
- **보고가 도착하는 세 경로를 모두 봅니다.** 위임 호출의 결과로 바로 오는 보고, `SubagentHandback` 이벤트로 오는 보고, 그리고 백그라운드 작업자의 보고가 `<task-notification>` 프롬프트로 오는 경우(Claude Code 2.1.332 headless에서 관찰)입니다. 마지막 경우는 hook이 직접 본 기록(그 호출에 그 agent를 붙인 launch 확인, 같은 보고 해시를 가진 `SubagentStop`)과 맞을 때만 작업자 보고로 인정합니다. 맞지 않으면 이전과 같이 출처를 모르는 프롬프트로 처리합니다.
- 보고 글에 대한 판정이지 작업에 대한 판정이 아닙니다. 검증 명령을 hook이 실행하지 않습니다. `supervisor.outcome`이 `off`(기본값)이거나 `shadow`이면 실패를 기록하지 않습니다.

파일은 12 KiB 이하, `summary` 1,200자 이하, `acceptance` 600자 이하, 위임 항목 8개·각 160자 이하이며 목표 해시가 일치해야 합니다. native 호스트는 후속 내부 worker 프롬프트에서 부모/child 구분자를 제공하지 않을 수 있습니다. 이 경우 첫 프롬프트만 부모 후보로 유지하고 후속 출처가 불명확해지면 **계획·부모 텍스트 전송을 중지**합니다. 같은 세션의 다음 사용자 턴을 자동으로 새 부모 목표로 채택하지 않으므로, 새 목표의 계획 판단이 필요하면 새 native 세션을 시작하세요. 원문 계획이나 비밀값을 그대로 붙이지 마세요. 계획 파일은 hook이 직접 작성하지 않으며 기본 세션 상태에는 원문이 기록되지 않습니다. 해당 파일은 프로젝트에 남으므로 필요 없을 때 직접 관리하세요. `JEV_RETAIN_PROMPT_TEXT=true`도 함께 **명시적으로** 선택하면 저장된 부모 프롬프트 중 가림 처리된 최대 700자를 Jev 판단에 추가합니다. 간단한 가림 처리는 완전한 비밀정보 차단이 아닙니다.

Claude `Workflow`의 내부 `agent()`에는 worker별 `PreToolUse`가 없어 Jev가 해당 모델·effort를 바꿀 수 없습니다. 기본 `JEV_WORKFLOW_POLICY=warn`은 `Workflow`를 변경 없이 관측하고 그 한계를 고지합니다. **Claude `active` 모드에서만** 설치된 개인 env에 `JEV_WORKFLOW_POLICY=block`을 명시하면 모든 `Workflow` 호출(이름 있는 저장된 workflow 포함)의 `PreToolUse`를 거부하고 Main에 native `Agent`/`Task` 위임을 요청합니다. Workflow 스크립트를 자동 변환하거나 내부 worker를 라우팅하는 기능은 아닙니다. 해당 workflow가 worker를 전혀 사용하지 않아도 거부합니다. 다른 모드와 Codex에는 이 차단 정책이 적용되지 않습니다.

세 번째 값 `JEV_WORKFLOW_POLICY=route`(**Claude `active` 모드, `JEV_ALLOW_EGRESS=true`일 때만**)는 Workflow를 막지 않고 배정을 요구합니다. hook은 모델을 바꿀 수 없지만, `agent(prompt, {agentType: '<설치된 Jev 프로필 이름>'})`로 띄운 에이전트는 그 프로필의 모델로 실행됩니다(2026-11-30 실제 실행에서 확인). 그래서 배정을 스크립트가 실행되기 **전에** 써 넣게 합니다.

- `Workflow`의 `PreToolUse`에서 inline `script` 또는 `scriptPath` 파일(512 KiB 이하)을 읽어 `agent()` 호출마다 배정을 검사합니다. 스크립트를 실행하거나 고치지 않습니다.
- 통과: 설치된 Jev 프로필 `agentType`(model·effort 없이), 호출 옵션 안의 `/* jev:native */` 주석(Jev가 native 유지로 판단한 작업), Jev도 내장도 아닌 custom `agentType`, 계산식 `agentType`, `agentType` 없는 명시 `model`. 뒤의 셋은 native `Agent`의 custom agent·명시 모델과 같은 취급입니다.
- 거부: 옵션 없음, `agentType`·`model` 없음(빈 값·`undefined`·`null` 포함), spread나 변수로 만든 옵션(검사 불가), 내장 `agentType`(`general-purpose`, `claude`, `Explore`, `Plan`: native에서는 hook이 라우팅하는 종류라 배정이 아님), Jev 프로필에 `model`·`effort`나 spread·계산 키·getter를 같이 준 호출(프로필 설정을 덮어쓸 수 있음), 설치되지 않은 Jev 프로필 이름, 호출하지 않고 값으로 넘긴 `agent`(`pipeline(xs, agent)`, `.then(agent)`, 별칭, `agent.call`). 같은 이름의 지역 변수·매개변수(`agent => agent.name`)는 호출로 보지 않습니다. 거부 사유에 줄 번호와 배정 받는 방법이 들어갑니다.
- 배정 받기: Main이 호출마다 작업 하나(`{"tasks":[{"id","description","prompt","agentType"?}]}`, 최대 32개, 반복문은 대표 프롬프트; `Explore`·`Plan` 같은 내장 타입으로 쓴 호출은 `agentType`에 그 타입을 적어 native처럼 역할이 고정되게 함)를 비공개 파일로 쓰고 `node <설치본>/bin/jev-route.mjs --session <세션 id> --input <파일>`을 실행합니다. 각 작업은 같은 세션의 native `Agent` 호출과 똑같은 hook 경로(분류, keep-native, 재시도 상향, 설치 프로필 검사)로 판단되고, Workflow용 배정에는 adaptive 모드의 '한 단계 낮은 tier 시험'을 쓰지 않습니다(결과가 돌아오지 않아 바로잡을 수 없음). 결과는 프로필 이름, `native`, 또는 `blocked`(엄격한 실패 정책에서 Jev를 쓸 수 없음; native로 표시하지 말 것)입니다. Main이 프로필을 직접 고르지 않습니다. Workflow 안 에이전트의 실패는 Agent Post hook을 거치지 않아 기록되지 않으므로, 같은 작업을 다시 배정받아도 재시도 상향은 일어나지 않습니다.
- 그대로 통과(검사 안 함): 이름으로 부르는 저장된 workflow, 읽을 수 없거나 tokenizer가 따라가지 못한 스크립트, hook 오류. `block`과 달리 실패하면 열어 둡니다. 중첩 `workflow()`의 자식 스크립트도 검사하지 않습니다.
- 기록: `workflow_scan`(분류별 개수, 거부 여부; 프롬프트 원문 없음). CLI가 요청한 배정은 `wf-`로 시작하는 `route` 기록으로 남지만 세션 projection과 결과 수집기의 위임 집계에는 들어가지 않습니다. 실행된 에이전트는 `SubagentStart` 기록의 `agentType`으로 배정대로 돌았는지 대조할 수 있습니다. effort가 실제로 적용됐는지는 관측하지 않습니다.
- 정적 검사이므로 우회가 가능합니다(예: `agent`를 다른 이름으로 감싼 호출). 통제 수단이 아니라 빠뜨림을 막는 장치입니다.

`block` 사용 전: 신뢰한 hook 등록, 확인된 model registry, `JEV_ALLOW_EGRESS=true`, native profile 파일의 정상 설치를 각각 검증하세요. native 호출 자체는 Jev 분류/선택이 보류되거나 명시 모델·custom agent·resume·강제 모델 환경변수·nested 위임이 있으면 변경 없이 실행될 수 있습니다. `block`은 전체 worker가 Jev 통제 아래 있다는 보장이 아닙니다. `Workflow` 거부 후 Main이 재위임했는지도 실제 `Agent`/`Task` 이벤트로 확인해야 합니다. 해제하려면 `JEV_WORKFLOW_POLICY=warn`으로 되돌리거나 `JEV_MODE=off`로 중단하고 새 세션에서 확인하세요. 기본 차단 동작을 켜거나 사용자 권한을 우회하지 않습니다.

## 6. 연결과 실행을 따로 확인

```bash
node orchestration/scripts/doctor.mjs
# 고정된 작은 예문으로 실제 Jev 요청 1회. 유료 사용량 발생 가능:
node orchestration/scripts/doctor.mjs --live --yes
```

doctor의 HTTP 성공은 인증/응답 확인이며 native child 성공이 아닙니다. profile manifest도 실제 모델 적용의 증거가 아닙니다. 최종 확인은 `hook → Jev 응답 → native 요청 → child 관측 → 외부 검증` 순서입니다. `verification/verify.py`의 paid native suite는 이 구분을 검사합니다.

## 7. 이전·중단·해제

v2.3의 기존 패키지에서 `python3 scripts/uninstall.py`로 project hooks를 분리하고, 기존 `.jev`·env·사용자 파일을 백업/보존하세요. 새 설치기는 프로젝트의 `.claude/settings.json`, `.claude/settings.local.json`, `.codex/hooks.json` 중 어디에든 Jev command가 남아 있으면 `COMPETING_PROJECT_JEV_HOOKS_REQUIRE_MIGRATION`으로 중단합니다. `mkdir`나 여러 ZIP 덮어쓰기로 업데이트하지 않습니다.

optimized 0.4의 사용자-home 설치는 동일 installer manifest를 활용하되, 새 registry와 env를 명시적으로 검토하세요. 기존 설정을 그대로 가용성/동의 증거로 인정하지 않습니다. 이전 버전의 저-effort registry가 남으면 품질 후보가 줄어들 수 있습니다.

즉시 중단은 설치된 env의 `JEV_MODE=off`입니다. `off`는 라우팅과 Jev 전송을 멈추지만, `JEV_CODEX_MAIN_MODEL_CEILING=true`의 로컬 거부는 mode와 프로젝트 allowlist에 상관없이 계속 적용됩니다. 상한까지 멈추려면 그 값도 `false`로 바꾸세요. 해제 계획은 `node orchestration/scripts/uninstall.mjs`, 실제 해제는 같은 명령에 `--yes`입니다. 키·상태·백업은 지우지 않으며 사용자가 편집한 agent 파일도 보존합니다.

## 문제 해결

권고가 없으면 순서대로 확인하세요: 프로젝트 allowlist → hook trust/실행 경로 → mode/egress → confirmed 모델 → 지원 effort → profile hash → API 키/네트워크 → 실제 native 위임 여부. API 401을 native 로그인으로 해결하려 하지 마세요. hook이 무시되면 실제 설치 호스트 버전과 지원 이벤트를 확인하세요.

**긴 지시:** 위임 지시가 `maxTaskChars`(기본 6,000자)보다 길면 앞부분만 판정 모델에 보냅니다. 줄이나 단어 경계에서 자르고, 끝에 몇 자 중 몇 자를 보냈는지 한 줄로 덧붙입니다. 전에는 이런 위임을 판정하지 않고 보류했는데, 보류된 위임 142건 중 76건이 길이 때문이었습니다. 길이는 비밀값을 가린 뒤의 지시로 잽니다. 가리면 길이가 늘거나 줄 수 있기 때문입니다. 뒷부분은 판정에 쓰이지 않으므로, 잘린 지시는 가장 낮은 등급(micro)과 기계적 작업의 빠른 경로를 받지 않고, 관측 기반 조정(adaptive)이 켜져 있어도 한 등급 낮춰 시작하지 않습니다. route 기록의 `briefTruncated`에 보낸 글자 수와 가린 뒤의 전체 글자 수가 남습니다. skill 선택은 지시 전체를 볼 수 있을 때만 합니다.

**명령이 필요한 조사:** research·plan·review 프로필은 읽기 전용입니다(Claude는 Read·Grep·Glob·WebSearch·WebFetch만, Codex는 `sandbox_mode = "read-only"`). 역할은 결과가 무엇인지로 정해지므로, 임시 테스트를 쓰고 빌드와 기기 명령을 돌려 화면을 찍는 일처럼 산출물을 바꾸지 않는 작업도 research로 분류될 수 있습니다. 2026-12-22 실제 세션에서 이런 위임이 읽기 전용 프로필을 받아 아무것도 하지 못했습니다. 그래서 분류 요청에 작업이 명령 실행이나 파일 생성·수정·삭제를 요구하는지 묻는 예/아니오 질문(`acts`)을 함께 보냅니다. Claude의 읽기 전용 프로필(micro 제외)마다 도구 제한만 없는 쌍둥이 프로필 `jev4_<역할>_<등급>_<effort>_tools_<해시>`가 함께 설치됩니다. 모델·effort·역할·fingerprint는 원래 프로필과 같고, 지시에는 필요한 명령과 임시 파일은 써도 되지만 작업이 요구하지 않은 프로젝트 파일 변경은 남기지 말라는 문장이 붙습니다. 쌍둥이는 후보에 들지 않습니다. 후보 선정, 자격 필터(`allowMaxEffort`, `requireConfirmedAvailability`, `requiredContextTokens`), `keepNativeFrom`, 사다리와 selector까지 모두 끝난 뒤, 다음 경우에 고른 프로필을 그 쌍둥이로 바꿉니다.

- `acts` 답이 0.3 이상일 때. 망설인 아니오도 예로 칩니다. 잘못된 예는 Main의 원래 호출이 가진 도구를 줄 뿐이지만, 잘못된 아니오는 작업을 불가능하게 만들기 때문입니다.
- Main이 쌍둥이를 직접 골랐을 때(`delegation_profile_has_tools`).
- 도구를 받은 시도가 실패해 다시 위임될 때. 재시도의 판정이 달라도 도구를 유지합니다(`retry_of_attempt_with_tools`).

그래서 바뀌는 것은 도구뿐입니다. route의 `role`·`taskClass`·`profileFingerprint`·`evidence`는 원래 프로필의 것이고, 쌍둥이의 관측과 가져온 평가 근거는 원래 프로필의 것으로 셉니다. 평가를 가져올 때도 쌍둥이를 원래 프로필과 같은 단위로 봅니다. 같은 작업의 행은 둘 중 하나만 받고, 다른 하나는 거부합니다(`CONFLICTING_EVALUATION_UNIT`). route 기록의 `toolsKept`에 바꾸기 전 프로필과 이유가 남고, Main에게 보이는 안내에 `with command and file tools`가 붙습니다. micro는 읽기 전용 research에만 쓰므로 쌍둥이가 없습니다. 도구가 필요한 일은 micro로 시작하지 않고 light부터 시작합니다. 도구를 받은 시도의 재시도도 micro로 가지 않습니다. 자동 조정(adaptive)도 이런 일을 쌍둥이가 없는 읽기 전용 프로필(micro)로 내리지 않습니다. 아래 등급이 도구를 가진 경우(예: implement standard에서 light로)는 전처럼 내릴 수 있습니다. 사용자 registry에 쌍둥이 없는 읽기 전용 프로필이 있는 드문 경우에는 원래 호출을 그대로 둡니다(`readonly_role_needs_tools`). Main이 `Explore`·`Plan`이나 읽기 전용 `jev4_*` 프로필을 직접 골랐으면 `acts`를 쓰지 않습니다. 그 호출은 전처럼 읽기 전용 프로필로 라우팅되며(모델은 바뀔 수 있음), 도구는 늘어나지 않습니다. Main이 고른 `jev4_*` 프로필과 같은 이름의 정의가 프로젝트에 있으면 프로젝트 정의가 우선하므로, 호출을 그대로 둡니다(`shadowed_managed_identity_preserved`). 다른 프로필로 바꾸면 프로젝트가 뺀 도구를 worker에게 줄 수 있기 때문입니다. Codex는 재작성이 `agent_type`을 바꾸지 않아 프로필의 읽기 전용 sandbox가 적용되지 않으므로, 쌍둥이도 이 처리도 없습니다. 합성 지시 16개(필요 8, 불필요 8)로 실제 Jev에 물었을 때 16개 모두 맞게 답했습니다(2026-12-22).

위임마다 hook은 작업 폴더의 지문(revision scan)을 로컬에서 만듭니다. Jev가 판정하는 동안 파일이 바뀌면 그 판정을 적용하지 않기 위해서입니다. 파일 내용은 보내지 않습니다.

- **훑는 범위:** 이름이 정해진 항목(`.git`, `.jev`, `.claude`, `.codex`, `.venv`, `venv`, `node_modules`, `__pycache__`, `.pytest_cache`, `.next`, `.nuxt`, `dist`, `build`, `coverage`, `.cache`, `.turbo`, `target`)과 비밀 파일 이름(`.env`, `credentials*`, `secret*`, 키 파일 등)은 어느 깊이에 있든, git이 추적하더라도 훑지 않습니다. 따라서 `.claude/` 안의 변경은 지문에 나타나지 않습니다. git이 무시하는 것도 훑지 않습니다. git을 실행하지 않고 규칙을 직접 읽으며, 읽는 규칙은 다음과 같습니다.
  - 프로젝트와 하위 폴더의 `.gitignore`
  - 프로젝트가 저장소의 하위 폴더이면, 저장소 최상위부터 프로젝트까지 사이 폴더의 `.gitignore`
  - 저장소 git 폴더의 `info/exclude` (linked worktree이면 공용 git 폴더의 것)
  - 같은 git 폴더 `config`의 `core.ignorecase`(macOS의 대소문자 무시)와 `core.precomposeunicode`(macOS에서 이름을 NFC로 비교)
  - 프로젝트 안에 있는 다른 저장소(중첩 저장소)의 `info/exclude`

  규칙 해석은 git과 같게 맞췄습니다. 파일 앞의 BOM, 줄 끝 CR, 끝 공백 처리, 대괄호 식, `**`, 그리고 대소문자 무시에서 escape된 글자와 대괄호 안 글자를 접지 않는 것까지 포함합니다. 비교는 UTF-8 바이트 단위입니다. 무작위 패턴·경로 조합 약 7만 건과 시험용 트리 67개를 `git check-ignore`·`git ls-files`와 비교해 차이가 없었습니다. 아래 세 경우만 일부러 git과 다르게 합니다.
  - 저장소 최상위 쪽 규칙이 프로젝트 폴더 자체를 무시할 때. 예를 들어 홈 폴더 저장소의 `/*` 규칙이 그렇습니다. git이라면 아무것도 나열하지 않지만, 그러면 지문이 변화를 보지 못합니다. 그래서 바깥 규칙은 버리고 프로젝트 자신의 규칙만으로 훑습니다.
  - 중첩 저장소. git은 항목 하나로 나열하지만, 여기서는 안으로 들어가 훑습니다.
  - git이 이미 추적 중이면서 무시 규칙에도 걸리는 파일. hook은 git의 index를 읽지 않아서 이런 파일은 빠집니다. 실제 저장소 두 곳에서 약 2,000개 중 1개였고, 나머지 목록은 `git ls-files`와 같았습니다.

  사용자 전역 제외 파일(`core.excludesFile`)은 읽지 않습니다. 256 KiB를 넘는 규칙 파일(`.gitignore`, `info/exclude`, git `config`)도 읽지 않고, 한 파일에서는 처음 2,000개 규칙만 씁니다. 그 밖의 규칙은 알림 없이 버려지므로, 그 규칙이 무시하던 항목은 지문에 들어가 아래의 항목 수 한도에 걸릴 수 있습니다. 여러 파일의 많은 규칙에 복잡한 `**` 패턴이 섞인 경우처럼 비정상적으로 무거운 규칙은 아래의 시간 한도에 걸려 보류될 수 있습니다. 일반 템플릿 규칙(약 300개)은 경로 1,000개를 확인하는 데 10 ms가 걸리지 않습니다.
- **symlink:** 따라가지 않고, 가리키는 경로 글자를 지문에 넣습니다.
- **큰 파일과 바이너리:** 2 MiB를 넘는 파일과, 내용 16 MiB를 해시한 뒤의 파일은 크기와 수정 시각으로 대신합니다. 이미지·음성·영상·PDF·압축·폰트·실행 파일 같은 바이너리 확장자는 크기와 상관없이 크기와 수정 시각만 씁니다.
- **보류:** 다음 두 한도에 걸리면 자동 라우팅을 보류합니다.
  - 제외하고 남은 항목이 20,000개를 넘을 때
  - 한 번 훑는 데 2초가 넘을 때. hook은 위임마다 지문을 두 번 만들고, hook 전체 제한 시간은 8초입니다.

  훑는 도중 파일 크기나 수정 시각이 바뀌거나(`WORKSPACE_CHANGED_DURING_SNAPSHOT`) 폴더를 읽을 수 없을 때도 `hook_error`로 보류합니다. 보류된 위임은 원래 native 경로로 진행합니다. 단 `failureMode`가 `block`이면 active 모드의 위임은 거부됩니다(기본은 `native`).

  한도로 보류하면 `hook_error`에 이유(`entries` 또는 `time`)와 한도, 항목이 가장 많은 최상위 폴더 이름과 그 항목 수를 기록합니다. 폴더 이름은 영문·숫자·`_`·`.`·`-`·공백으로 된 64자 이하일 때만 기록되고, 그 밖의 이름(예: 한글 이름)은 `null`로 남습니다.

예전에는 `.gitignore`를 따르지 않고 항목 2,500개에서 멈췄습니다. 또 symlink 하나만 있어도 멈췄습니다. 그래서 무시된 로컬 데이터베이스 폴더(약 35만 개)가 있는 프로젝트에서는 2026-12-10~12-21 위임 947건 중 776건이 라우팅되지 않았습니다. 파일 내용도 이제 바이트를 직접 해시합니다. 예전에는 내용을 JSON 숫자 배열로 풀어 쓴 뒤 해시해서, 그 프로젝트에서 지문 한 번에 2.4초가 걸렸습니다. 지금은 0.13초입니다. 훅은 OS 보안 경계가 아닙니다.
