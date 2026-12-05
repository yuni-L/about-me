<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## about-me 코딩 컨벤션

새 코드와 직접 수정하는 부분에 우선 적용한다. 관련 없는 코드까지 일괄 변경하지 않는다.

- **주석**은 주요 기능과 함수의 의도, 지켜야 할 제약, 호출 순서 또는 중요한 상태 전이를 설명한다. 예를 들어 `// 패널은 같은 주소의 기록을 사용해 브라우저 뒤로에서 먼저 닫힌다.`처럼 코드만 읽어서는 알기 어려운 이유를 적는다.
- **이름**은 역할을 드러내는 온전한 단어를 사용한다. `req`, `res`, `idx` 대신 `request`, `response`, `index`를 쓴다. URL 매개변수나 응답 필드처럼 외부 계약이 정한 키는 해당 이름을 유지한다.
- **함수 인자**가 세 개 이상이면 이름이 붙은 속성을 가진 객체 하나로 받는다. 예를 들어 `resolveArchiveRoute({ pathname, searchParams, availableDiscoveries })`로 호출한다. 기존 외부 콜백의 시그니처는 라이브러리 계약을 따른다.
- **책임**이 함께 바뀌는 로직은 한곳에 둔다. 예를 들어 주소 판정은 라우팅 함수에서, 질문 결과를 구분해 보여주는 일은 화면 컴포넌트에서 맡는다. 화면의 관련 상태와 렌더링은 함께 유지해도 된다. 파일이나 함수 크기만 줄이기 위한 분리는 피한다.
