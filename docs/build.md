# 빌드와 버전 호환성

일반 사용자는 [릴리스](https://github.com/rp0927/t3-topic-desk/releases)에서 설치 ZIP을 받으면 됩니다. 아래는 코드를 바꾸거나 다른 호스트 버전을 지원하려는 분을 위한 절차입니다.

## 구성

- [주제 사이드바](../desktop/TopicSidebar.tsx)는 기존 T3의 대화 범위, 상태, 검색과 키보드 탐색을 사용합니다. [분류기](../src/core/topic-index.js)는 로컬 데이터만 처리합니다.
- [대시보드](../dashboard/Dashboard.tsx)는 기본 창 안에서 열립니다. React 컴포넌트와 Shadow DOM의 역할은 [연결 규격](../dashboard/bridge.md)에 정리했습니다.
- [버전 목록](../release/compatibility.json)은 T3 릴리스의 커밋과 두 연결 지점의 SHA-256을 기록합니다. 릴리스 0.1.18의 웹·데스크톱 하위 패키지에는 0.1.17이 적혀 있습니다. 패키지 버전 하나로 호환성을 판단하지 않습니다.
- [공개 빌드 설정](../scripts/public-frontend.mjs)은 빌드 전에 원본 파일을 대조합니다. 독립 아이콘과 제품명을 적용하고 웹 자산과 시작 화면을 검사합니다. [원본의 상표 정책](https://github.com/pingdotgg/t3code/blob/54edf6af83e72fefa86c2977afdd762b9075101c/TRADEMARK.md)을 따릅니다.

## 원본에서 재현하기

검증 환경은 macOS Apple Silicon, Node.js 26.15.1, pnpm 12.26.0입니다. 압축 파일을 직접 만들 때는 Python 3.10 이상도 필요합니다. 아래 명령은 이 저장소 루트에서 실행합니다. 빌드용 T3 복사본 두 파일과 전용 폴더가 변경되고 그 안의 apps/web/dist가 교체됩니다. 사용 중인 애플리케이션 폴더는 지정하지 마세요.

```sh
set -e
BUILD_ROOT="$(mktemp -d)"
export T3_RELEASE_SOURCE="$BUILD_ROOT/t3code"
git clone --depth 1 --branch v0.1.18 https://github.com/pingdotgg/t3code.git "$T3_RELEASE_SOURCE"
git -C "$T3_RELEASE_SOURCE" rev-parse HEAD
node scripts/desktop-release.mjs check "$T3_RELEASE_SOURCE"
pnpm --dir "$T3_RELEASE_SOURCE" --filter '@t3tools/web...' --filter '@t3tools/monorepo' install --ignore-scripts --frozen-lockfile
node --test tests/*.test.mjs
node scripts/desktop-release.mjs public "$T3_RELEASE_SOURCE" > "$BUILD_ROOT/build.json"
node scripts/desktop-release.mjs verify "$T3_RELEASE_SOURCE/apps/web/dist"
python3 scripts/package-release.py "$T3_RELEASE_SOURCE" "$BUILD_ROOT/build.json" "$BUILD_ROOT/output"
cd "$BUILD_ROOT/output"
shasum -a 256 -c SHA256SUMS
```

고정한 [원본 커밋](https://github.com/pingdotgg/t3code/tree/54edf6af83e72fefa86c2977afdd762b9075101c)은 `54edf6af83e72fefa86c2977afdd762b9075101c`입니다. 빌드할 때는 새 Git 복사본을 권합니다. 소스 아카이브는 Git HEAD를 대조할 수 없어 패키지 정보와 지정된 파일의 해시만 대조합니다. 검사 결과는 파일의 출처 전체를 증명하지 않습니다.

테스트는 T3 원본 경로를 주면 실제 호스트 컴포넌트까지 검사합니다. 경로가 없으면 원본 의존 테스트를 건너뜁니다. 입력·조회·전송은 합성 데이터로 검사하며 운영 계정에 명령을 보내지 않습니다. 별도 화면을 재현하려면 빌드 뒤 아래 명령을 실행하고 생성된 host.html을 여세요.

```sh
node tests/dashboard-lab.mjs "$T3_RELEASE_SOURCE" "$BUILD_ROOT/demo"
```

## 업데이트할 때

1. T3의 기본 화면으로 돌아간 다음 새 버전의 원본을 별도 폴더에 받습니다. 이미 사용 중인 폴더는 보존합니다.
2. 사이드바, 대화 목록 범위, 이전 기록 읽기, 답변 렌더러, 입력기와 명령·승인 API를 대조합니다. 해시만 바꾸면 통과하도록 만들지 않습니다.
3. 버전별 연결부와 호환성 목록, 공개 브랜딩 입력을 함께 갱신합니다. 기본 채팅과 하위 작업 탐색, 프로젝트 전환, 초안, 한글 입력과 취소를 회귀 시험합니다.
4. 새 출력 폴더에서 공개 빌드를 만들고 압축 해제본의 파일 수와 해시를 확인합니다. 태그에 ZIP과 SHA256SUMS를 함께 첨부합니다.
5. 문제가 있으면 View → Restore Bundled Frontend를 누릅니다. 이전 호스트 버전으로 돌아왔다면 보관한 폴더에서 이전 dist를 선택할 수 있습니다.

공개 패키지는 public 명령으로 생성한 빌드만 받습니다. 개인 그룹을 지정한 로컬 빌드는 개인 사용 범위에 보관하세요. 배포 스크립트는 해당 설정이 확인되면 패키지 생성을 중단합니다. 릴리스를 지우거나 바꾸는 자동 업데이트 작업은 없습니다.
