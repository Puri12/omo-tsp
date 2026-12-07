# omo-tsp Roadmap

이 문서는 omo-tsp의 구현 진행 상황과 남은 업무를 관리합니다.

English README: [README.md](README.md) · 한국어 README: [README.ko.md](README.ko.md)

## 현재 상태

Phase 1부터 Phase 4까지의 주요 구현은 완료되었습니다. 현재 남은 업무는 Phase 3에서 이월된
알 수 없는 extension UI metadata 보존입니다.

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

omo의 rpc 모드는 TUI 전용 명령을 `interactive_only`로 거절합니다. `/sessions`·`/resume`·`/new`·`/model`은
omo-tsp가 직접 처리하지만, 다음 명령은 아직 omo-tsp 화면에서 실행되지 않습니다.

- [ ] `/compact` → rpc `compact`
- [ ] `/name <이름>` → rpc `set_session_name`
- [ ] `/fork`, `/tree` → rpc `fork` / `get_fork_messages`

### 3. 선택적 후속 개선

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
