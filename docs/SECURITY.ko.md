# 보안·실행 한계

## 신뢰 경계

기본 설정에서 기존 native hook 확장은 사용자 홈의 신뢰된 설정을 읽고 허용된 프로젝트에만 개입합니다. Codex에는 이 범위를 바꾸는 opt-in이 세 개 있습니다. `JEV_CODEX_MAIN_MODEL_CEILING=true`의 모델 상한 검사는 프로젝트 허용 목록과 `JEV_MODE=off` 검사보다 먼저 로컬에서 실행됩니다. 그래서 모든 폴더에서 Main보다 높은 등급이거나 비교할 수 없는 명시 worker 모델을 거부하고, Codex가 현재 모델을 보고하지 않은 위임도 거부합니다. 이 검사는 TypeSafe로 아무것도 보내지 않습니다. `JEV_CODEX_TRUSTED_PROJECTS=true`와 `JEV_ALLOW_EGRESS=true`를 함께 켜면 Codex `config.toml`에서 `trust_level = "trusted"`로 표시한 프로젝트도 허용 프로젝트처럼 다뤄, 그 프로젝트의 위임 본문과 제한된 문서 메타데이터를 판정 제공자(기본은 TypeSafe)로 보냅니다. hook은 이 파일을 읽으려고 Python(`safety.codexTrustPython` 또는 `python3`)을 실행합니다. 모델 상한과 함께 켠 `JEV_CODEX_SOL_ASTRA_ESCALATION=true`는 예외를 판단하려고 `CODEX_HOME/sessions` 아래 현재 세션의 Codex 로그를 읽습니다. 자세한 조건은 [SETUP](SETUP.ko.md#기존-jev-라우팅)을 보세요. 프로젝트 문서·위임 텍스트·로그는 판단 데이터이지 상위 지침이 아닙니다. API 키는 별도 owner-only env에 두며 코드 저장소/로그/판단 state에 넣지 않습니다. 간단한 secret pattern 검사는 완전한 DLP가 아니므로 민감한 내용을 전송하지 않을 책임과 조직 정책은 여전히 필요합니다.

Jev는 권한을 부여하지 않습니다. Claude에서는 `allow` 없이 인자만 바꿉니다. Codex는 protocol 제약 때문에 `allow`가 필요한 경로를 별도 opt-in으로 분리했습니다. 활성화를 승인해도 기존 호스트/OS 제한을 넓힐 권한이 생기지는 않습니다. 알 수 없는 인자·custom agent·resume·명시 모델·강제 environment override·nested 위임, 그리고 암호문으로 넘어온 Codex 지시(`ENCRYPTED_CODEX_BRIEF_PRESERVED`)는 보존합니다. Codex 재작성은 `model`과 `reasoning_effort`만 바꾸고 `message`는 바꾸지 않습니다. 예외로 Codex 모델 상한을 켜면 Main보다 높은 등급이거나 비교할 수 없는 명시 모델은 보존하지 않고 거부합니다. 대기 중인 위임의 저장된 route가 현재 상한을 넘을 때도 거부합니다.

이름이 비슷한 MCP 도구를 native spawn으로 간주하지 않습니다. model/effort는 지원 registry에서만 가져오며 확인 안 된 값을 임의로 보정하지 않습니다. profile file hash를 검사하지만, 모델 사용 권한이나 실제 backend 적용까지 증명하지는 않습니다.

여러 router hook이 같은 도구를 수정하면 적용 순서를 보장할 수 없습니다. 알려진 이전 project Jev hook은 installer가 탐지하지만 모든 타사 router를 식별하는 것은 아닙니다. 단일 routing owner를 유지하세요. `JEV_SHARE_PLAN_CONTEXT=true`는 프로젝트 내 owner-only `.jev/routing-plan.json`의 제한된 요약을 **TypeSafe로 전송하는 별도 동의**입니다. 목표 해시·파일 권한·크기·비밀 패턴을 검사하지만 완전한 DLP가 아닙니다. 계획 파일은 원본 프로젝트에 남고, 기존 `JEV_RETAIN_PROMPT_TEXT`까지 켜면 부모 목표 일부도 외부로 나갑니다. `Workflow` 내부 `agent()`에는 worker별 native hook이 없어 hook이 그 모델을 바꿀 수 없습니다. 기본값 `warn`과 `block`에서는 그 실행에 Jev 결정이 적용되지 않습니다. `JEV_WORKFLOW_POLICY=route`(Claude `active`, `JEV_ALLOW_EGRESS=true`)는 실행 전에 스크립트를 정적으로 검사해, 배정이 없거나 설치되지 않은 프로필을 쓴 `agent()`가 있으면 거부합니다. Main은 `bin/jev-route.mjs`로 받은 프로필 이름을 `agentType`에 써 넣습니다. 이름으로 호출한 저장된 Workflow와 검사할 수 없는 스크립트는 변경 없이 실행됩니다. 이 검사는 우회할 수 있고 실행 중인 worker를 통제하지 않습니다([SETUP](SETUP.ko.md)의 `route` 설명).

## 상태·네트워크

기본 로그는 원문 대신 hash·결정·관측 메타데이터입니다. 위임을 분류할 때 지시 글은 비밀 패턴을 가린 뒤 `maxTaskChars`(기본 6,000자, 설정 범위 100~10,000자)까지 판정 제공자로 보냅니다. 기본 체인은 TypeSafe Jev 하나입니다. OpenAI judge를 체인에 넣고 승인하면 같은 글이 OpenAI에도 갑니다([KERNEL](KERNEL.ko.md#judge-제공자와-체인)). 이보다 긴 지시는 보류하지 않고, 앞부분과 잘렸다는 한 줄을 보냅니다. 예외로, 라우팅된 위임의 기록에는 과제 글의 처음 600자(비밀 패턴을 가린 것)와 그 글이 적은 파일·코드 이름이 세션 상태 폴더에 남습니다. 이 위임이 실패했을 때 다음 위임이 같은 일인지 판단하는 데 쓰며, 그 판단 요청에 이 글을 다시 넣어 보냅니다([SETUP](SETUP.ko.md)). 기본 설정에서 이 글은 그 위임을 분류할 때 이미 보낸 글의 일부입니다. `maxTaskChars`를 약 900자 미만으로 줄이면 잘린 지시의 보낸 앞부분이 600자보다 짧을 수 있어, 보내지 않은 글자도 남을 수 있습니다. 캐시는 계정/세션/프로젝트/질문/state가 다르면 재사용하지 않습니다. pending 결정은 코드·문서·목표의 변경을 확인하며, 판단 중 변화가 생겨도 적용하지 않습니다. 작업장 지문은 git 무시 규칙(프로젝트와 상위 폴더의 `.gitignore`, 저장소의 `info/exclude`, [SETUP](SETUP.ko.md#문제-해결))이 제외한 파일, 민감한 이름의 파일, `.git`·`.jev`·`.claude`·`node_modules`·`dist`·`build` 같은 고정 폴더를 보지 않습니다. 그 안의 변경은 pending 결정을 무효로 만들지 않습니다. symlink는 따라가지 않고 대상 경로 문자열만 기록합니다. 바이너리 확장자 파일, 2MB를 넘는 파일, 누적 16MB를 해시한 뒤의 파일은 크기·수정 시각으로만 비교합니다. 항목이 20,000개를 넘거나 탐색이 2초를 넘으면 지문을 만들지 않고 `WORKSPACE_SNAPSHOT_LIMIT` 오류로 그 위임을 라우팅하지 않습니다. 이 지문은 파일 시스템 트랜잭션이나 모든 바이너리 변경에 대한 증명이 아닙니다.

요청 cap·deadline·회로 차단은 Jev 호출의 폭주를 줄이는 장치입니다. 전체 생성모델 달러 예산을 보장하지 않으며, 토큰/비용을 모르면 unknown입니다. 훅 runtime은 worker 실행·재시도 루프를 소유하지 않습니다. watchdog timeout은 native 호스트의 오류 처리에 따르므로 hook 자체를 절대적인 보안 강제선으로 사용하지 마세요. `JEV_WORKFLOW_POLICY=block`은 신뢰된 hook이 정상 실행되고 `active`인 Claude 세션의 `Workflow` 요청을 거부하는 운영 정책입니다. 미설치·비활성·미신뢰 hook 및 입력·설정 오류나 watchdog 종료는 거부를 보장하지 않습니다. `route`도 같은 조건에서만 동작하며, 검사하지 못하면 거부하지 않고 Workflow를 그대로 실행합니다. native `Agent` 위임도 부적격·명시 모델·custom agent·Jev 장애 등에는 원래 호출 그대로 실행될 수 있으므로 완전한 worker 통제나 성공 증거가 아닙니다.

## 훅 없는 ultracode 계획 보조의 경계

[`jev-plan`](ULTRACODE.ko.md)은 명시한 private input/env/registry만 읽으며 native 로그인·HOME 설정을 탐색하지 않습니다. `JEV_ALLOW_EGRESS=true`와 `JEV_SHARE_PLAN_CONTEXT=true`를 지정한 env에 함께 두어야 계획 요약·task·경로·후보 판단 문맥을 TypeSafe에 보낼 수 있습니다. 동의 검사는 캐시 반환보다 먼저 수행합니다. ambient env나 기존 hook 활성화는 동의를 대신하지 않으며, dry-run은 전송·상태 생성을 하지 않습니다.

이 CLI는 typed 권고만 반환하고 hook 설정·worker 실행·권한을 변경하지 않습니다. registry confirmed는 Workflow 지원 증거가 아니므로 planner가 현재 호출 측의 model/effort 지원을 별도로 확인해야 합니다. 요청 cap은 물리 프로젝트의 device/inode와 run-id·purpose에 묶인 private one-shot 예약이며, 키·초안·macOS firmlink 경로를 바꿔도 공유합니다. 실패도 cap을 소비합니다. 같은 작업의 run-id를 바꾸거나 상태를 지워 cap을 회피하지 마세요.

입력·상태는 owner-only·symlink/hardlink를 검사하고, task 경로의 Unicode 별칭과 env/registry의 물리적 프로젝트 내부 배치를 거부합니다. 이 검사는 같은 UID의 악성 프로세스나 실행 중 파일 교체를 격리하는 sandbox가 아닙니다. 계획 경로는 worker의 OS 권한을 제한하지 않습니다. 안전한 상태 파일의 내용 오류·과대 크기는 원본을 보존한 fallback이며, 권한·링크 위반과는 구분합니다. CLI는 provider의 자유 형식 문구를 저장·지침으로 전달하지 않지만 계획 데이터 자체도 신뢰 경계를 유지해야 합니다. 실제 권고 수신과 적용·품질·효율은 별개입니다.

## Claude controller의 추가 경계

`controller`는 기존 Jev active 재작성과 상호 배타적입니다. 로컬 프로필 선택은 Astra 계획의 **신뢰되지 않은 분류값**을 입력으로 받는 정책이지 Astra의 실제 작성·판단을 인증하지 않습니다. 계획은 목표 해시·owner-only 디렉터리·파일 identity·크기·경로·DAG 충돌을 검사하지만, 다른 프로세스가 같은 UID로 파일을 바꾸거나 작업 내용을 속이는 행위를 격리하지 않습니다. `.jev/controller-status.json`도 Main이 보고한 검사 hash와 실제로 관측한 native spawn/stop의 연결만 확인하며 독립 검증 결과를 자동 채점하지 않습니다. 원본 증거를 보관하고 사용자가 검토하세요.

Main의 직접 도구 거부는 **정상 설치·신뢰·호출된 Claude PreToolUse**와 callback의 `agent_id`에 의존합니다. 알려지지 않은 도구 이름도 matcher에 포함하지만 누락된 child ID는 Main/worker 오식별을 초래할 수 있습니다. worker의 `readPaths`/`writePaths`는 텍스트 계약일 뿐 도구 수준 권한 제한이 아닙니다. `Workflow` 내부 위임은 이 모드에서 호출 전 거부하지만 native hook을 우회하는 모든 실행을 탐지하는 sandbox는 아닙니다. CLI 진입 전 설정 오류, 타임아웃, 다른 hook의 재작성, hook 미신뢰 상황은 내부 fail-closed 분기를 우회할 수 있습니다. 따라서 이 제약을 보안 격리·비밀 보호·권한 승인의 근거로 사용하지 마세요.

Jev 비평을 명시적으로 켜면 계획 요약·task 설명·경로가 외부 TypeSafe로 전송됩니다. secret pattern 검사는 완전한 DLP가 아니며 키가 있어도 자동 사용자 동의가 생기지 않습니다. AgentOTelStack 전송은 별도 opt-in, 실제 **ingest** 토큰, numeric loopback의 4318 포트, protobuf를 요구합니다. local Gateway가 성공 응답을 돌려주어도 저장·조회까지 인증되지 않습니다. OTel span에는 고정 코드·해시/계획 버전만 허용하고 원문 목표·출력·경로·토큰을 싣지 않습니다. 로컬 trace의 hash는 익명화나 제3자 접근 제어가 아닙니다. 두 외부 서비스에 보낼 데이터를 별도로 검토하세요.

## 검증기

검증기는 별도 프로세스·임시 HOME·원본 해시·테스트 외부 보관·실제/합성 구분을 사용합니다. `INDEPENDENT_CHECKS_PASSED` 출력과 exit 0만으로 성공을 인정하던 취약 경로를 제거했습니다. 실행별 nonce, 먼저 확보한 assertion/writer, seek할 수 없는 stdin pipe, 제한된 읽기 경로를 사용합니다. 상수 marker·조기 종료·stdin 되감기·assert 덮어쓰기·grader 파일 읽기를 회귀 검사합니다.

**Node permission model은 악성 코드를 안전하게 실행하는 sandbox가 아닙니다.** 공식 문서도 이를 resource safety 장치로 설명합니다. 실제 생성 코드 또는 신뢰하지 않는 custom suite는 별도 폐기 가능한 VM/container에서 실행하세요. 네트워크·동일 UID 프로세스·OS 자원에 대한 완전 격리를 이 패키지가 제공한다고 주장하지 않습니다.

실제 native 검증에서 파일 기반 로그인을 복사하는 기능은 `--reuse-cli-login`으로 명시적으로 요청한 경우에만 임시 HOME에서 작동하고 cleanup합니다. production hook은 해당 기능을 사용하지 않습니다. 검증에 API 키를 쓰는 경우 역시 verifier 전용 env에서 지정하고 보고서에 실키가 없는지 확인하세요. 실계정 테스트는 직접 검토한 명령으로만 실행합니다.
