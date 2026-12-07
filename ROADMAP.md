# omo-tsp Roadmap

이 문서는 omo-tsp의 구현 진행 상황과 남은 업무를 관리합니다.

English README: [README.md](README.md) · 한국어 README: [README.ko.md](README.ko.md)

## 현재 상태

Phase 1부터 Phase 4까지의 주요 구현과 `/sessions`·`/resume`·`/new`는 완료되었습니다. 남은 업무는
아래 [남은 업무](#남은-업무)에 있습니다: 알 수 없는 extension UI metadata 보존, 남은 omo TUI 전용 명령,
입력창 기능(문장 중간 `/` 명령 포함), pi 플러그인 화면 지원, 환경·연동 항목입니다.

## 완료된 Phase

### Phase 1 — 세션 history 복원

- [x] `get_messages`의 tool output과 `details` 복원
- [x] `--continue` 후 edit diff와 write preview 복원
- [x] tool timing과 과거 subagent 통계 복원
- [x] 완료된 tool이 있는 resumed transcript 회귀 테스트 추가

실제 omo 세션에서 파일 작성·수정, background task 실행, 종료 후 `omo --continue`를 수행해
Edit diff, todo, subagent row와 최종 파일 내용을 확인했습니다.

### Phase 2 — live omo surface 완성

- [x] `setWidget`을 네이티브 composer/transcript node로 렌더링
- [x] `set_editor_text`를 활성 composer/editor에 반영
- [x] `setSubagentCost`를 composer usage footer에 표시
- [x] Read output을 펼칠 수 있는 전용 body로 표시

25개 회귀 테스트, typecheck와 실제 omo Read QA를 통과했습니다.

### Phase 3 — runtime 전환 표시

- [x] compaction 완료·취소·실패와 context 전후 token notice 표시
- [x] retry 완료와 fallback 이유 표시
- [x] fallback 모델과 chain 정보 표시
- [ ] 알 수 없는 extension UI metadata를 자동으로 버리지 않고 더 보존

27개 회귀 테스트와 typecheck를 통과했습니다. 실제 작은 omo 세션에서 `compact`를 호출하면
`Nothing to compact`가 반환되며, 충분한 context가 있을 때의 이벤트 분기는 fixture와 테스트로 검증됩니다.

### Phase 4 — 호환성 범위 확대

- [x] 지원 RPC 이벤트와 extension UI method fixture 추가
- [x] compaction·retry·fallback fixture QA 시나리오 추가
- [x] dialog·widget·custom message snapshot 추가
- [x] support status 표와 fixture matrix 동기화

fake omo의 `lifecycle` 시나리오를 실제 Tern tab에서 실행해 widget, editor text, subagent cost,
compaction, retry, fallback, custom wake가 표시되는 것을 확인했습니다.

## 남은 업무

### 1. 알 수 없는 extension UI metadata 보존

현재 `setStatus`, `setWidget`, `set_editor_text`, `setSubagentCost`, dialog 계열 등 알려진 UI method는
처리합니다. 알 수 없는 `extension_ui_request`는 omo가 응답을 기다리는 dialog가 아닌 경우에도 안전하게
취소 응답하거나 무시될 수 있습니다.

남은 작업:

- [ ] 알 수 없는 fire-and-forget UI request의 metadata를 notice 또는 debug block으로 보존
- [ ] 알 수 없는 dialog request를 자동 취소하기 전에 사용자에게 안전한 fallback 제공
- [ ] method별 payload를 기록하는 compatibility fixture 추가
- [ ] 지원 상태 표와 fixture matrix 자동 동기화 검토

### 2. 남은 omo TUI 전용 명령

omo 5.1.101의 rpc 모드는 TUI 내장 명령 26개를 모두 `interactive_only`로 거절합니다(실제 rpc로 하나씩 보내
확인). omo-tsp가 직접 처리하는 것은 `/model`, `/sessions`, `/resume`, `/new`, `/exit`, `/quit`뿐이고, 나머지는
입력하면 "Sending the prompt failed"만 표시됩니다.

rpc에 대응 명령이 있어 omo-tsp에서 구현할 수 있는 것:

| 명령 | 하는 일 | rpc 대응 |
| --- | --- | --- |
| `/compact [지시]` | context 수동 compaction | `compact` |
| `/rename`, `/name <이름>` | 세션 이름 변경 | `set_session_name` |
| `/thinking [단계]` | thinking 단계 변경 | `set_thinking_level` (지금은 Ctrl+L picker로만 가능) |
| `/session` | 세션 파일·ID·메시지·토큰·비용 표시 | `get_state` + `get_session_stats` |
| `/tree` | 세션 트리에서 원하는 지점으로 이동 | `get_tree` + `navigate_tree` |
| `/fork` | 이전 질문에서 새 세션 만들기 | `get_fork_messages` + `fork` |
| `/clone` | 현재 branch를 새 세션으로 복제 | `clone` |
| `/copy` | 마지막 답변 복사 | `get_last_assistant_text` |
| `/export [파일]` | 세션을 HTML로 내보내기 | `export_html` |
| `/trust` | 프로젝트 신뢰 결정 저장 | `get_project_trust` + `set_project_trust` |
| `/hotkeys` | 단축키 목록 | omo-tsp 자체 표시 |

rpc에 대응 명령이 없어 원래 omo TUI에서 써야 하는 것(omo-tsp에서는 안내 notice만 띄우는 방향):

- [ ] `/login`, `/logout`, `/settings`, `/scoped-models`, `/reload`, `/changelog`, `/import`, `/share`, `/keybindings`
- [ ] `/help`는 실행되지만 omo가 "Interactive /help is available in TUI mode" notice만 보냅니다.

### 3. 입력창 기능

omo TUI 입력창에는 있지만 omo-tsp composer에는 없는 기능입니다.

- [ ] 문장 중간의 `/` 명령: 지금 `/` picker는 입력 전체가 `/단어` 하나일 때만 열림(`commandQuery`).
  `이 파일 /skill:git 로 커밋해줘`처럼 글 중간에서 `/`를 치면 picker가 안 뜨고, 골라도 입력 전체가
  `/명령 `으로 바뀜. omo는 앞자리 `/skill:name`과 문장 중간 `$skill:name`만 펼치므로, 중간에서 고른
  skill은 커서 위치에 `$skill:name`으로 넣어야 함
- [ ] `@`로 프로젝트 파일 fuzzy 검색 후 참조 넣기
- [ ] Tab으로 경로 자동완성
- [ ] `!명령` / `!!명령` 셸 실행(rpc `bash`로 처리해야 함; 지금은 일반 prompt로 모델에 그대로 전달됨)
- [ ] Alt+Enter follow-up 큐: omo-tsp는 Alt+Enter를 줄바꿈으로 쓰고, 작업 중 Enter는 steer로만 보냄
- [ ] 대기 중인 steer·follow-up 메시지 표시(`queue_update`), Alt+Up으로 되돌리기, 중단 시 입력창으로 복원
- [ ] Shift+Tab thinking 단계 순환, Ctrl+P 모델 순환
- [ ] Ctrl+G 외부 편집기로 입력
- [ ] 빈 입력창에서 `?` 단축키 overlay

### 4. pi 플러그인 화면 지원

pi-eni 같은 pi 플러그인은 자기 화면을 TUI 전용 `ctx.ui.custom()` 컴포넌트로 그립니다. omo rpc
모드에서는 `custom()`이 `undefined`를 돌려주고 컴포넌트 widget·`setHeader`·`setFooter`·`setEditorComponent`도
no-op이라, 이런 화면은 omo-tsp에 전혀 오지 않습니다.

지금은 `/eni`와 `/eni-style`만 `src/picker.ts`의 `COMMAND_CHOICES`에 선택지를 직접 적어 두고, 고르면
`/명령 <선택>`을 보내는 우회 방식입니다. 새 플러그인이나 pi-eni가 선택지를 바꾸면 따라가지 못합니다.

- [ ] 플러그인이 제공하는 명령 인자 목록을 읽어 선택지를 만들기(하드코딩 제거). omo rpc에 인자 자동완성을
  주는 명령이 없어 omo 쪽 지원 또는 플러그인 설정 파일을 읽는 방식 검토 필요
- [ ] `custom()` 화면을 쓰는 플러그인 명령 목록 조사(현재 설치된 pi 플러그인 기준)
- [ ] 플러그인별 TSP native 화면 매핑(예: eni 상태·spell inspect를 카드로), 또는 Tern 터미널 pane에서
  원래 omo TUI로 그 명령만 여는 fallback

### 5. 환경·연동

- [ ] `~/.zshrc`의 `omo` 함수는 `--resume`을 원래 omo TUI로 보냄. omo-tsp에 `/resume`이 생겼으므로
  `omo --resume`도 omo-tsp에서 세션 picker를 여는 방향 검토
- [ ] SVG 안의 `<text>` 글자가 Tern 이미지 미리보기에서 빠짐(Tern SVG renderer 쪽 문제로 보임, omp에서도 같은지 확인 필요)
- [ ] `.svg`·`.png`를 만드는 Write 카드에 코드 대신 이미지 미리보기 표시

### 6. 선택적 후속 개선

현재 Phase 1~4 범위 밖이지만 필요하면 다음을 검토할 수 있습니다.

- [ ] 실제 context가 충분한 세션에서 compaction end-to-end QA
- [ ] fallback chain의 전체 실패 목록을 접을 수 있는 상세 block으로 표시
- [ ] custom message 유형별 native card 매핑
- [ ] resumed session의 widget·dialog 상태 복원 지원

## Fixture matrix

모델 token을 사용하지 않고 지원 이벤트를 재생합니다.

```sh
OMO_TSP_COMMAND=test/fixtures/fake-omo.ts bun src/main.ts
```

Tern composer에 시나리오 이름을 입력합니다.

| 시나리오 | 검증 범위 |
| --- | --- |
| `tools` | todo, read, grep, edit, write, eval, bash, web search |
| `agents` | background task 시작·완료·통계 |
| `ask` | select, confirm, input dialog |
| `errors` | notify, extension error, retry start, failed tool |
| `stream` | thinking, Markdown 표, fenced code, 목록 |
| `lifecycle` | widget, editor text, subagent cost, compaction, retry, fallback, custom wake |

## 검증 기준

```sh
bun test
bun run typecheck
```

Phase 4 기준 결과:

- 28개 테스트 통과
- snapshot 1개 통과
- `tsc --noEmit` 통과
- fake omo lifecycle 실제 Tern QA 통과
- QA 후 소유 프로세스 정리 및 작업 트리 clean
