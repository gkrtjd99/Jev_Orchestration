# GitHub 연결과 게시 경계

대상: `https://github.com/gkrtjd99/Jev_Orchestration.git`.

2026-09-26 프로젝트 루트의 단일 Git 저장소에 `origin`을 위 주소로 연결했습니다. `orchestration/`과 `verification/`은 같은 저장소의 형제 디렉터리이며, 독립된 Git 저장소 두 개가 아닙니다. 이후 `main`과 작업 브랜치가 `origin`에 push되었습니다. 2026-09-26 기록에는 그 전에 integration 권한으로 `LICENSE`를 만들려다 403 `Resource not accessible by integration`을 받은 일이 남아 있습니다. 다른 인증으로 push할 때는 쓰기 권한을 먼저 확인하세요. 로컬 Git 연결만으로 쓰기 권한이 생기지는 않습니다.

## 공개 자료 범위

`reports/`의 원본 로그, 모델 transcript, 프롬프트, 브라우저 캡처, 검증기 artifact 및 raw JSON은 로컬 보관 대상입니다. 일부에는 개인 경로·프롬프트가 있으므로 일괄 추가하지 않습니다. `.gitignore`의 `reports/` 허용 목록은 검토된 Markdown 요약만 담습니다. 예외로 `reports/REPOSITORY_PILOT_20260926.md`는 허용 목록에 없지만 이미 추적 중인 파일입니다. `qa/kernel/`의 비공개 평가 자료(held-out 과제, 숨은 검사, 정답·결함 풀이, 후보 감사, calibration 실행)도 공개 저장소에 넣지 않습니다. 목록은 `.gitignore`와 [qa/kernel/PRIVATE.ko.md](../qa/kernel/PRIVATE.ko.md)에 있으며, `git add -f`로 이 자료를 추가하지 않습니다. `orchestration/.env`, 개인용 `.jev/`, `*.local.json`은 절대 강제 추가하지 않습니다. 공개 요약의 수치와 링크는 원본 artifact를 함께 공개했다는 의미가 아닙니다.

게시할 정확한 파일을 확인할 때에는 `git status --short`, `git diff --cached --name-only`, `git diff --cached --check`로 목록과 변경 사항을 검토하고, 필요하면 `git check-ignore -v <path>`로 제외 여부를 확인하세요. `git check-ignore`는 이미 추적 중인 파일을 보고하지 않습니다. 추적 중인 파일 가운데 제외 규칙에 걸리는 것은 `git ls-files -ci --exclude-standard`로 확인합니다. `git add .`나 `git add -f reports/`로 원자료를 일괄 포함하지 않습니다. 게시 직전에는 staged 자료에서 자격증명과 개인정보를 별도로 점검하세요.

## 원격 게시

로컬 커밋은 외부 게시가 아닙니다. 공개 저장소로 push하려면 별도로 승인된 게시 범위와 GitHub 인증을 확인한 뒤, 게시할 브랜치 하나를 정해 `git push -u origin <브랜치>`로 push합니다. `--all`이나 `--mirror`로 모든 ref를 한꺼번에 push하지 않습니다. 원격에 다른 커밋이 생겼다면 먼저 fetch 후 차이를 검토하고, force push하지 않습니다. 토큰을 URL이나 채팅에 붙이지 마세요. 현재 저장소에는 CI workflow가 없습니다. 나중에 `.github/workflows/`를 추가해 게시하려면 인증 방식에 workflow 쓰기 권한이 필요할 수 있습니다.

로컬 기능 검사: `bash scripts/test-all.sh`. 합성 HTTP와 오프라인 검사 통과는 실제 controller 모델 품질·총비용이나 GitHub 업로드 성공의 증거가 아닙니다.
