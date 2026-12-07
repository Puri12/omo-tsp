# omo-tsp

> Tern Surface Protocol로 omo를 네이티브 Tern 채팅 화면에서 실행하는 클라이언트입니다.

![omo-tsp 아키텍처](docs/architecture.svg)

`omo-tsp`는 omo의 실제 런타임을 유지하면서 [Tern](https://tern.so)에 전용 채팅 화면을 제공합니다.
`omo --mode rpc`를 실행하고 JSONL 이벤트를 transcript로 접은 뒤,
[`@stencil-hq/tern`](https://github.com/stencil-hq/tern-sdk)을 통해 네이티브 TSP 노드로 렌더링합니다.

영문 문서: [README.md](README.md)

## 왜 필요한가

`omo-acp`는 omo를 Tern의 일반 ACP 채팅 안에 넣습니다. `omo-tsp`는 화면 전체를 직접 소유하는 방식입니다.
그래서 도구, thinking, diff, todo, dialog, 이미지와 모델 제어가 텍스트로 평탄화되지 않고 Tern의
네이티브 primitive로 표시됩니다.

## 동작 방식

1. **Tern이 입력을 보냅니다** — prompt, steer 텍스트, 키 입력, 붙여넣은 이미지와 UI 응답이 `main.ts`로 들어옵니다.
2. **RPC bridge가 omo와 통신합니다** — `rpc.ts`가 `omo --mode rpc`를 시작하고 JSONL 명령을 보냅니다.
3. **transcript가 이벤트를 접습니다** — `transcript.ts`가 메시지, 도구, diff, todo, agent와 notice를 안정적인 block으로 변환합니다.
4. **view가 네이티브 노드를 만듭니다** — `view.ts`가 block을 omp 호환 role, TSP card, Markdown, picker와 composer control로 매핑합니다.
5. **Tern이 live surface를 그립니다** — 스트리밍 출력과 완료된 turn이 하나의 채팅 화면에 나타납니다.

## omo 기능과 Tern 표시의 대응

| omo | Tern |
| --- | --- |
| prompt와 assistant 답변 | prompt bubble과 `reply` block, 실시간 Markdown |
| thinking | 소요 시간이 있는 접을 수 있는 `thought` section |
| 도구 호출 (`bash`, `read`, `grep`, `eval`, `todo` 등) | 상태·timer·target·output이 있는 tool card |
| `edit` / `write` | 단어 단위 `diff`, `+N −M` 통계와 파일 코드 |
| `task` subagent | 실행 중 timer, 완료 후 모델·도구·토큰·시간·최종 답변이 있는 agent row |
| todo list (`senpi.todo-state`) | composer 위 checklist와 todo card |
| `setStatus`와 모델 | composer status bar와 모델 picker |
| `select` / `confirm` / `input` dialog | composer 영역의 선택 chip, Yes/No 버튼, 입력창 |
| retry·compaction·extension error | transcript의 상태 notice |
| 모델과 thinking level | provider logo와 thinking slider가 있는 model picker |
| omo slash command와 skill | 입력 중 나타나는 `/` picker |
| `/eni`, `/eni-style` picker | 선택 picker 후 `/command <choice>` 실행 |
| 붙여넣은 이미지 | composer attachment pill과 prompt thumbnail |
| pi-eni status pill (`▐ AUTO ▌`) | composer bar의 상태 chip |

## 서식 지원

assistant 답변은 Tern의 네이티브 Markdown renderer를 사용합니다.

| 서식 | 지원 상태 | 화면 표시 |
| --- | --- | --- |
| 일반 텍스트와 문단 | 전체 지원 | 문단 구분이 유지된 텍스트 |
| 제목 | 전체 지원 | Markdown 제목 계층 |
| 굵게·기울임·인라인 코드 | 전체 지원 | 강조 텍스트와 고정폭 코드 |
| fenced code block | 전체 지원 | 펼칠 수 있는 구문 강조 코드 card |
| 순서 없는·순서 있는 목록 | 전체 지원 | 글머리 기호·번호 목록 |
| 인용문 | 전체 지원 | 인용 block |
| 링크 | 전체 지원 | 클릭 가능한 Markdown 링크 |
| Markdown 표 | 전체 지원 | header와 정렬이 적용된 표 |
| 도구 output과 log | 전체 지원 | tool card 내부의 ANSI·code output |
| edit diff | 전체 지원 | 단어 단위 diff와 추가·삭제 수 |
| 작성한 파일 | 전체 지원 | 파일 경로와 펼칠 수 있는 code card |
| 상대 경로 SVG | 지원 | 인라인 이미지 미리보기; SVG 텍스트는 Tern renderer에 의존 |
| PNG·JPEG·WebP | 전체 지원 | 확대 가능한 인라인 이미지 |
| 붙여넣은 이미지 | 전체 지원 | composer attachment pill과 prompt thumbnail |

## 지원 현황

`Partial`은 기본 경로는 동작하지만 일부 데이터가 줄어들거나 단순화된다는 뜻입니다.
특히 `--continue`로 세션을 다시 열 때 차이가 생길 수 있습니다.

| 영역 | 상태 | 현재 동작 | 남은 차이 |
| --- | --- | --- | --- |
| Prompt·답변·스트리밍 Markdown | 지원 | 텍스트, 목록, 표, 링크와 code가 실시간 렌더링됨 | 알려진 문제 없음 |
| Thinking block | 지원 | 실행 중 `Thinking…`, 완료 후 `Thought for Ns` 표시 | 복원된 과거 thinking은 원래 duration이 없음 |
| Tool card | 지원 | 상태, timer, target, output과 전용 card 표시 | 알 수 없는 도구는 일반 card로 표시 |
| `--continue` 후 tool history | 부분 지원 | tool 이름, 인자, 완료 상태 복원 | output·details·diff·timing은 저장 데이터에 따라 제한 |
| `read` output | 지원 | Read card 내부에 파일 내용 표시 | 없음 |
| Edit·write diff | 지원 | 단어 단위 diff와 `+N −M` 표시 | 오래된 세션의 정보는 저장 형식에 의존 |
| Todo 상태 | 지원 | HUD checklist와 펼칠 수 있는 todo card | 알려진 문제 없음 |
| Background subagent | 지원 | 실행 row와 모델·도구·토큰·시간·결과 표시 | 오래된 세션은 통계가 제한될 수 있음 |
| 질문과 dialog | 지원 | select, confirm, input, editor를 composer에서 표시 | 복잡한 다중 필드 editor는 단순화됨 |
| 모델과 thinking level | 지원 | 모델 picker와 thinking slider | fallback chain 상세는 별도 표시하지 않음 |
| Retry·fallback | 지원 | 시작·완료·실패·fallback 이유와 모델 전환 표시 | 알려진 문제 없음 |
| Compaction | 지원 | 시작·성공·취소·실패와 token 요약 표시 | 실제 이벤트는 context가 충분할 때 발생 |
| Status bar (`setStatus`) | 지원 | 상태 chip과 pi-eni mode pill 표시 | widget 전용 layout은 별도 보존하지 않음 |
| Extension widget (`setWidget`) | 지원 | 문자열 widget, 배치와 action button 표시 | component factory widget은 RPC에서 전달되지 않음 |
| Editor update (`set_editor_text`) | 지원 | omo가 composer/editor 텍스트를 변경 | 알려진 문제 없음 |
| Subagent cost | 지원 | composer usage footer에 subagent 비용 표시 | 알려진 문제 없음 |
| 이미지와 attachment | 지원 | pill, thumbnail, zoomable image 표시 | SVG 텍스트는 Tern SVG renderer에 의존 |
| Custom extension message | 부분 지원 | omo wake/completion 처리 | 다른 custom message는 표시하지 않음 |

## Roadmap

### Phase 1 — 세션 history 복원

- [x] `get_messages`의 tool output과 `details` 복원
- [x] `--continue` 후 edit diff와 write preview 복원
- [x] tool timing과 과거 subagent 통계 복원
- [x] 완료된 tool이 있는 resumed transcript 회귀 fixture 추가

실제 omo 세션에서 파일을 작성·수정하고 background task를 실행한 뒤 종료 및 `omo --continue`를
수행해 Edit diff, todo, subagent row와 최종 파일 내용을 확인했습니다.

### Phase 2 — live omo surface 완성

- [x] `setWidget`을 네이티브 composer/transcript node로 렌더링
- [x] `set_editor_text`를 활성 composer/editor에 반영
- [x] `setSubagentCost`를 composer usage footer에 표시
- [x] Read output을 펼칠 수 있는 전용 body로 표시

### Phase 3 — runtime 전환 표시

- [x] compaction 완료·취소·실패와 context 전후 token notice 표시
- [x] retry 완료와 fallback 이유 표시
- [x] fallback 모델과 chain 정보 표시
- [ ] 알 수 없는 extension UI metadata를 자동으로 버리지 않고 더 보존

### Phase 4 — 호환성 범위 확대

- [x] 지원 RPC 이벤트와 extension UI method fixture 추가
- [x] compaction·retry·fallback fixture QA 시나리오 추가
- [x] dialog·widget·custom message snapshot 추가
- [x] support status 표와 fixture matrix 동기화

## Fixture matrix

모델 token을 사용하지 않고 지원 이벤트를 재생하려면 다음 fixture를 사용합니다.

```sh
OMO_TSP_COMMAND=test/fixtures/fake-omo.ts bun src/main.ts
```

composer에 시나리오 이름을 입력합니다.

| 시나리오 | 검증 범위 |
| --- | --- |
| `tools` | todo, read, grep, edit, write, eval, bash, web search |
| `agents` | background task 시작·완료·통계 |
| `ask` | select, confirm, input dialog |
| `errors` | notify, extension error, retry start, failed tool |
| `stream` | thinking, Markdown 표, fenced code, 목록 |
| `lifecycle` | widget, editor text, subagent cost, compaction, retry, fallback, custom wake |

## 빠른 시작

```sh
bun install
bun src/main.ts [omo 옵션…]  # 예: --continue, --session <파일>, --model <id>
```

모든 인자는 `omo --mode rpc`로 전달됩니다. `--continue` 세션은 시작할 때 history를 복원합니다.
TSP handshake가 없는 환경에서는 같은 인자로 원래 omo를 실행합니다.

로컬 Tern shortcut에서는 `omo --continue` 같은 session option이 이 클라이언트로 연결됩니다.
일반 메시지, `omo update`, `-p`, `--resume`은 원래 omo CLI로 남아 있습니다.

| 키 | 동작 |
| --- | --- |
| Enter | 전송; omo 실행 중에는 현재 turn에 steer |
| Shift+Enter, Alt+Enter | 줄바꿈 |
| Esc | 실행 중인 turn 중단 |
| 빈 입력창에서 ↑ | 이전 prompt 불러오기 |
| `/` | command picker 열기 |
| Ctrl+L | model picker 열기 |
| Ctrl+C | 실행 중이면 중단, 아니면 draft 삭제, 다시 누르면 종료 |
| 빈 입력창에서 Ctrl+D, `/exit` | 종료 |

`OMO_TSP_COMMAND`로 omo 실행 파일을 바꿀 수 있으며 기본값은 `omo`입니다.
`TERN_TSP_RECORD=<파일>`을 지정하면 모든 TSP 메시지를 JSONL로 기록합니다.

## 개발과 테스트

```sh
bun test
bun run typecheck
```

주요 파일:

| 파일 | 책임 |
| --- | --- |
| `src/main.ts` | Tern 연결, omo lifecycle, 입력과 UI 응답 라우팅 |
| `src/rpc.ts` | omo child process와 JSONL RPC 명령 |
| `src/transcript.ts` | 이벤트 folding, 세션 복원과 block 상태 |
| `src/view.ts` | transcript/composer block을 TSP node로 변환 |
| `src/diff.ts` | edit·write 요약과 diff 변환 |
| `src/picker.ts` | command·model·thinking·choice picker |
| `src/paste.ts` | 이미지 paste와 attachment 처리 |
| `test/` | transcript·view·picker·diff·paste 테스트 |
| `test/fixtures/fake-omo.ts` | `tools`, `agents`, `ask`, `errors`, `stream`, `lifecycle` 시나리오 |

## 라이선스

MIT
