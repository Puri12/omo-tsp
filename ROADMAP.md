# omo-tsp Roadmap

이 문서는 omo-tsp의 구현 진행 상황과 남은 업무를 관리합니다.

English README: [README.md](README.md) · 한국어 README: [README.ko.md](README.ko.md)

## 현재 상태

Phase 1부터 Phase 4까지의 주요 구현과 `/sessions`·`/resume`·`/new`, Tern 탭 상태 보고는 완료되었습니다.
남은 업무는 [남은 업무](#남은-업무)에 우선순위별로 정리되어 있습니다. P0은 omo가 받는 입력이나 결과를
바꾸는 항목이라 가장 먼저 처리합니다.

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
- [x] 알 수 없는 extension UI metadata를 자동으로 버리지 않고 더 보존(P2-2에서 완료)

27개 회귀 테스트와 typecheck를 통과했습니다. 실제 작은 omo 세션에서 `compact`를 호출하면
`Nothing to compact`가 반환되며, 충분한 context가 있을 때의 이벤트 분기는 fixture와 테스트로 검증됩니다.

### Phase 4 — 호환성 범위 확대

- [x] 지원 RPC 이벤트와 extension UI method fixture 추가
- [x] compaction·retry·fallback fixture QA 시나리오 추가
- [x] dialog·widget·custom message snapshot 추가
- [x] support status 표와 fixture matrix 동기화

fake omo의 `lifecycle` 시나리오를 실제 Tern tab에서 실행해 widget, editor text, subagent cost,
compaction, retry, fallback, custom wake가 표시되는 것을 확인했습니다.

### Phase 5 — Tern 1.0.1 · omo 5.1.149 정렬 (완료)

- [x] Tern 1.0.1 맞춤: thought의 `collapsed` 제거(사용자 Fold thinking 설정 존중), 이미지 bound를 `ch`/`lines`로,
  inline picker `anchor.query`를 실제 token 범위로, `set_model`에 `scope:'session'`(capability 확인 시)
- [x] Tern 이벤트 처리: `error`(중복 제거 notice), `gone`(surface 재열기), `focus`, `features`(tray/jobs on·off)
- [x] omo 이벤트 보강: `commands_changed`·`loaded_surfaces_changed` 캐시 무효화, `extension_error`의 `notice` 사용,
  `retry_fallback_unavailable`·`transcript_write_failed`·`session_recovered`·`provider_wait`·복구 diagnostic,
  `compactionSummary`·`branchSummary` 복원, `bash_execution_update` id 매칭, `optionIds`, `toolcall_start` id/toolName
- [x] 구조화 `question` dialog(Tern `questions`), `grant_select`·`question`·`extension_events`·`background_set`
  client capability, `pendingQuestions` 복원, `question_resolved`
- [x] 백그라운드 job(`background_set`, `job_widget_state`)을 `omp.hud.jobs` 줄과 tray 카드로 표시, eval 셀은
  `eval_cells.stop`
- [x] Tern `omp.tray` subagent/job 카드(peek·open·stop·dismiss), `/agents`, Work Tape(`omp.overlay.tape`)
- [x] 완료된 최상위 block `settle`과 block node 캐시, 세션 목록을 마지막 활동 시각으로 정렬하고 긴 파일 끝의
  늦은 rename 읽기
- [x] QA 보강: tray 버튼 action의 Tern `act`/`value` 분리 처리, `widget:` 명령의 `=` 보존, 같은 task id 중복 시
  tray 카드 dedupe, multi question의 텍스트 답변 표시
- [x] Tern 재시작 resume(OSC 7577) 확인: 새 세션·`/new`·`/resume`·`--resume`마다 현재 세션을 보고하고,
  격리된 Tern daemon을 재시작했을 때 `--session <파일>`로 같은 세션이 복원됨
- [x] `/resume` 명령 picker 수정: `LOCAL_COMMANDS`에 `/resume` 별칭 추가(이전에는 `/goal`로 잘못 완성됨),
  일치하는 명령이 없을 때 Enter가 picker만 닫지 않고 입력을 전송
- 남은 것: `tray.retry`(omo에 대응 명령 없음), 셸 background job 하나만 중단(omo RPC에 없음),
  실제로 도는 subagent·background shell·eval cell 상태의 tray/Work Tape/jobs QA

### Phase 6 — 2차 리뷰 (이슈 #2~#8)

- [x] #2 모델 picker의 thinking slider가 선택(하이라이트) 모델의 `supportedThinkingLevels`를 따르고, 지원하지 않는
  level은 그 모델이 가진 바로 아래 level로 clamp. 다른 모델에서 고른 level은 그 모델을 적용할 때만 보내고, 지원하지
  않는 level은 보내지 않음. 행에 levels가 없으면 `get_available_thinking_levels`로 fallback
- [x] #3 `job_widget_state`의 `stage`·`blocks`·`lines` 보관, job 카드 Output 버튼(`tray.thread`), peek에 widget과
  `omp.tray.out`. fake omo `jobs` 시나리오에 blocks/lines 추가
- [x] #4 `set_model`·`set_thinking_level` 실패 시 이전 값으로 롤백하고 `get_state`로 재동기화,
  `model_change_cancelled`(superseded·context-budget·error)에 notice와 재조회
- [x] #5 턴 중 assistant `message_end`마다 세션 통계 재조회(400ms 디바운스)
- [x] #6 `skill_invocation` notice, `message_end.handoffs`를 접힌 `Handoff` 행으로, `question_resolved`의
  `timed_out`·`cancelled` notice, fast mode(`get_state.fastMode`·`get_fast_mode`·`service_tier_changed`) 표시,
  `/exit`·`/quit` 명령 picker 제안
- [x] #7 완료된 subagent를 Tern `done` 카드(`count`) 하나로 묶고 peek의 `omp.tray.done.item`으로 각각 열기.
  dismiss는 완료된 subagent 전체. 완료된 job은 출력이 보이도록 Output·peek이 있는 개별 카드, 실패·중단도 개별 카드 유지
- [x] #8 Work Tape `tray.retry`: 실패한 항목이면 omo에 재시도 명령이 없다는 warning notice(rpc.md에 retry·재실행,
  `kill_bash`·`bash_output` 없음 확인)
- [x] #9 시작 시 `set_client_info { width, capabilities }`로 `interactive_user` role 선언(기존 4개 capability와 env
  `SENPI_/OMO_RPC_CLIENT_CAPABILITIES` 병합분 유지). 사람의 `prompt`/`steer`/`follow_up`이 `"user"` attribution이
  되어 omo.js `input` 훅의 `ulw`/`ultrawork`, `team`, `hyperplan`, `mass-ulw`, `ulw-loop/plan/research` 키워드 확장이 발동
- 미착수(2차 리뷰 잔여): tray elapsed age를 매 frame 재전송

### Phase 7 — 3차 리뷰 (이슈 #13~#17)

- [x] #13 `session_replaced`(확장의 `newSession`/`switchSession`/`fork`/`clone`, 다른 연결의 교체)를 따라 transcript·제목·
  resume 기록을 다시 읽고 notice를 남김. omo-tsp 자신의 교체 요청 중이거나 이미 그 세션이면 무시. fake omo `replaced` 시나리오
- [x] #14 구조화 `question`의 자유 텍스트 comment: 마지막 질문 뒤 comment 단계(답 요약 + editor). Enter는
  `answers`+`comment`(공백뿐이면 생략), Esc·Ctrl+C는 comment 없이 이미 준 답을 전송
- [x] #15 background subagent task log 증분 읽기: task별 byte offset 커서로 늘어난 부분의 완성된 줄만 파싱해
  누적(쓰다 만 줄은 다음 tick에 통째로 다시 읽음), 파일이 줄면 처음부터, 끝난 task의 커서 정리. 값이 바뀔 때만 다시 그림
- [x] #16 Tern `hour12`: 세션 picker 시각과 usage limit reset 시각을 12시간제(`2026-12-21 3:05 PM`)/24시간제로 표시
- [x] #17 Tern `reduceMotion`: 켜져 있으면 working 줄·live thought의 `spinner`를 빼고 `Working`을 `shimmer` 대신 `text`로.
  꺼져 있으면 기존과 동일

3차 리뷰 결과: 136개 테스트 통과, snapshot 1개 통과, `tsc --noEmit` 통과. 실제 omo/Tern QA는 리뷰어 몫

### Phase 8 — 4차 리뷰 (이슈 #19~#22)

- [x] #19 복원된 세션의 thought에 원래 소요 시간 표시: `get_messages`의 thinking part `startedAt`·`endedAt`(omo 5.1.169,
  `docs/rpc.md`에는 없음)으로 `Thought for Ns`. 둘 중 하나라도 없으면 기존처럼 `Thought`
- [x] #20 복원된 세션의 handoff block 접기: omo 5.1.169의 handoff 파서(claude `Ask,[wanted,]For you,Now,Next`·gpt
  `You need,Now,Next` shape, 코드 펜스 안·펜스가 있는 문단과 `audience: 'model'` part 제외)를 옮겨 live `foldHandoffs`와
  같은 answer 텍스트 + `Handoff` 행으로 접음
- [x] #21 `@` 파일 피커의 `projectFiles`에서 작업 트리에서 지운 추적 파일 제외(`git ls-files --deleted`를 뺌). git이
  아니거나 실패하면 기존 탐색 폴백
- [x] #22 Tern picker windowing: 모든 picker(세션·명령·모델·choice)가 `shown()`이 고른 보이는 행(최대 200개)만 `items`로
  보내고 `total`은 전체 개수 유지. 항목이 많은 picker도 매 frame 전체 목록을 직렬화하지 않음

4차 리뷰 결과: 143개 테스트 통과, snapshot 1개 통과, `tsc --noEmit` 통과. 실제 omo/Tern QA는 리뷰어 몫

### Phase 9 — omo 5.1.180 점검

- [x] 5.1.149와 5.1.180의 `rpc.md`·`extensions.md`·CHANGELOG 비교: omo-tsp가 쓰는 명령·이벤트 중 없어지거나 이름이 바뀐 것 없음.
  `todo` 도구는 `op`만으로도 호출되지만(`{"op":"done"}`) 결과의 `phases`가 그대로라 카드와 HUD에 영향 없음
- [x] 질문 창에서 숫자로 시작하는 글의 첫 숫자가 선택지를 골라 버리던 문제: 숫자는 바로 고르되 다음 입력이 글이면 고르기 전으로
  되돌리고 숫자를 글 앞에 넣음(시간으로 판단하지 않음). 없는 번호와 붙여넣은 숫자는 글로 받음
- [x] 탭 이름이 실행 명령(`zsh -ic omo`)으로 남던 문제: 제목이 처음부터 없으면 OSC 2를 보내지 않았고, 이름은 첫 턴이 끝나야 생겼음.
  시작할 때 `omo`, 첫 prompt를 보내면 바로 그 이름을 표시. omo가 받지 않은 prompt는 이름으로 남기지 않음
- [x] omo가 거둔 job widget(`skipped`)의 마지막 출력이 끝난 셸 카드에 계속 남던 문제
- [x] Write 카드가 파일 끝 줄바꿈을 한 줄로 세던 문제

## 남은 업무

우선순위 기준:

| 우선순위 | 기준 |
| --- | --- |
| **P0** | 지원하지 않으면 omo가 받는 입력이나 결과가 달라짐. 사용자가 모르는 사이에 omo의 판단이 바뀜 |
| **P1** | omo 동작은 같지만 사용자가 그 기능을 쓸 수 없음 |
| **P2** | 표시만 빠지거나 덜 보임. omo 동작과 사용자가 할 수 있는 일은 같음 |

### P0 — omo 동작에 영향

1. **작업 중 입력: steer와 follow-up 구분** (완료)
   - [x] 작업 중 Alt+Enter는 follow-up(일이 다 끝난 뒤 처리), Enter는 steer. 작업 중이 아닐 때 Alt+Enter는 줄바꿈 그대로
   - [x] 대기 중인 메시지를 입력창 위에 Steer / After turn으로 표시(`queue_update`), ×로 지우기(`dequeue_message`)
   - [x] Alt+Up으로 대기 메시지를 입력창으로 되돌리기, Esc·Ctrl+C로 중단하면 대기 메시지를 입력창으로 복원(`clear_queue`)
   - [x] 대기 메시지 텍스트 직접 고치기(`edit_queued_message`): 대기 행의 ✎를 누르면 입력창에서 고치고 Enter로 제자리
     교체(순서·모드 유지). 이미 omo가 가져간 뒤라면 고친 내용을 새 메시지로 보냅니다. 실제 omo QA: 20초 eval 턴 중
     follow-up을 고치자 고친 내용만 턴 뒤에 전달됨
   - 실제 omo QA: steer는 진행 중인 턴에, follow-up은 턴이 끝난 뒤 순서대로 전달됨. Alt+Up과 Esc로 되돌린
     메시지는 omo에 전달되지 않고 입력창에 남음. × 버튼 클릭은 단위 테스트와 rpc 계약으로만 확인
2. **모르는 질문 창의 자동 "취소"** (완료)
   - [x] omo-tsp는 더 이상 질문 창에 대신 답하지 않음. 그릴 수 없는 질문 창(모르는 method, 선택지가 빈 select)은
     제목·메시지·선택지를 보여주고 "omo가 답을 기다리는 중" 안내와 Dismiss 버튼을 표시. 사용자가 누를 때만 취소 응답
   - [x] 취소한 경우 "Dismissed the … request" notice를 transcript에 남김
   - [x] 답이 필요 없는 모르는 요청은 내용을 notice로 남김(예전에는 조용히 버림)
   - [x] 세션을 열 때 `get_state.pendingDialogs`에 남아 있던 질문 창도 다시 표시
   - [x] fake omo `unsupported` 시나리오로 실제 Tern에서 QA: 두 질문 창 모두 사용자가 Dismiss할 때까지 기다렸고,
     탭 상태는 "사용자 입력 대기 중"으로 표시됨
3. **`!명령` / `!!명령` 셸 실행** (완료)
   - [x] `!명령`은 rpc `bash`로 실행하고 출력은 다음 prompt에 모델에게 전달, `!!명령`은
     `excludeFromContext`로 실행해 모델에게 보내지 않음
   - [x] "Shell" / "Shell (not sent to omo)" run box에 출력이 실시간으로 흐르고(`bash_execution_update`), Esc·Ctrl+C로
     취소(`abort_bash`), 종료 코드가 0이 아니면 오류 표시
   - [x] `--continue`·`/sessions`로 다시 열어도 `bashExecution` 기록에서 복원
   - 실제 omo QA: `!echo SHARED-…`, `!!echo HIDDEN-…` 뒤 모델에게 물었더니 SHARED만 보인다고 답함.
     10초 루프는 4초째에 Esc로 취소됨
4. **문장 중간의 `/` 명령** (완료)
   - [x] 커서 위치의 `/단어`에서 picker 열기(`commandToken`). 고르면 그 단어만 바꾸고 나머지 입력은 유지
   - [x] 문장 중간에서는 skill만 보여주고 `$skill:name`으로 넣음. 일반 명령은 앞자리에서만 보임
   - [x] 목록 정렬: 이름이 입력으로 시작하는 항목 → 이름의 단어가 시작하는 항목 → 이름에 포함 → 설명에만 포함
   - 실제 omo QA: 문장 끝에 `/gi`를 치면 `$skill:git`이 맨 위에 뜨고, Tab으로 넣은 뒤 보내면 omo가 git
     skill을 펼쳐(`skill-instruction name="git"`) 모델이 SKILL-SEEN으로 답함
5. **pi 플러그인 화면 명령이 조용히 아무것도 안 함** (완료)
   - [x] 조사: `~/.omo/agent/extensions`에서 `ctx.ui.custom()`을 쓰는 것은 pi-eni의 `showPicker`뿐이고, 인자 없는
     `/eni`와 `/eni-style`이 이것을 부름. 둘 다 omo-tsp의 선택 picker가 이미 대신함
   - [x] 일반화된 안내: omo가 확장 명령을 실행(`command_invocation`)했는데 prompt 응답이 올 때까지 아무것도
     보여주지 않으면 "이 명령은 omo 터미널 화면이 필요할 수 있음" notice를 띄움. omo가 두 이벤트 사이에 명령의
     출력을 보낸다는 순서를 실제 rpc로 확인함
   - QA: fake omo `/screen-only`(출력 없음)는 안내가 뜨고 `/notify-me`(출력 있음)는 안 뛸. 실제 omo에서
     `/eni status`는 결과만 보이고 안내가 잘못 뜨지 않음

### P1 — 기능을 쓸 수 없음

1. **남은 omo TUI 전용 명령**

   omo 5.1.101의 rpc 모드는 TUI 내장 명령 26개를 모두 `interactive_only`로 거절합니다(실제 rpc로 하나씩
   보내 확인). omo-tsp가 직접 처리하는 것은 `/model`, `/sessions`, `/resume`, `/new`, `/exit`, `/quit`뿐이고,
   나머지는 입력하면 "Sending the prompt failed"만 표시됩니다. omo는 아무 일도 하지 않으므로 동작에는 영향이
   없습니다. 자주 쓰는 순서로 정리했습니다.

   | 순서 | 명령 | 하는 일 | rpc 대응 |
   | --- | --- | --- | --- |
   | 1 | `/compact [지시]` | context 수동 compaction | `compact` |
   | 2 | `/rename`, `/name <이름>` | 세션 이름 변경 | `set_session_name` |
   | 3 | `/thinking [단계]` | thinking 단계 변경 | `set_thinking_level` |
   | 4 | `/copy` | 마지막 답변 복사 | `get_last_assistant_text` |
   | 5 | `/session` | 세션 파일·ID·메시지·토큰·비용 표시 | `get_state` + `get_session_stats` |
   | 6 | `/fork` | 이전 질문에서 새 세션 만들기 | `get_fork_messages` + `fork` |
   | 7 | `/tree` | 세션 트리에서 원하는 지점으로 이동 | `get_tree` + `navigate_tree` |
   | 8 | `/clone` | 현재 branch를 새 세션으로 복제 | `clone` |
   | 9 | `/export [파일]` | 세션을 HTML로 내보내기 | `export_html` |
   | 10 | `/trust` | 프로젝트 신뢰 결정 저장 | `get_project_trust` + `set_project_trust` |
   | 11 | `/hotkeys` | 단축키 목록 | omo-tsp 자체 표시 |

   - [x] 위 표의 명령을 순서대로 구현. `/fork`·`/tree`·`/trust`는 Tern 목록 picker로 고르고, `/fork`와 `/tree`는
     고른 질문을 입력창에 되돌려 줍니다. `/copy`는 OSC 52로 클립보드에 씁니다(Tern 설정 "Programs copy to the
     clipboard" 필요). 실제 omo QA: rename·session·copy(wl-paste 확인)·export·thinking·fork·tree·clone·trust·compact
   - [x] rpc 대응이 없는 `/login`, `/logout`, `/settings`, `/scoped-models`, `/reload`, `/changelog`, `/import`,
     `/share`, `/keybindings`는 "원래 omo에서 실행" 안내 notice 띄우기
   - [x] `/help`는 omo-tsp 단축키·명령 도움말(`/hotkeys`)로 대체
2. **pi 플러그인 화면 전체 지원**
   - [x] 플러그인이 제공하는 명령 인자 목록을 읽어 선택지 만들기(하드코딩 제거). omo rpc에는 인자 자동완성 명령이
     없어서, 인자 없이 보낸 플러그인 명령(`get_commands`의 user·project scope 파일)은 `src/completion-host.ts`가
     그 플러그인을 짧게 뜨는 별도 Bun 프로세스에서 불러 해당 명령의 `getArgumentCompletions`만 실행합니다. omo 바이너리
     안에만 있는 `@earendil-works/*` 패키지는 빈 모듈로 대신합니다. 목록 끝에는 인자 없이 실행하는 행이 항상 있습니다.
     실제 omo QA: `/eni`, `/eni-style`(lime 적용 후 default 복원), `/eni-import` 목록, `/todo`는 그대로 omo로 전달
   - [x] Tern 터미널 pane에서 원래 omo TUI로 그 명령만 여는 fallback: 플러그인 명령이 rpc에서 아무것도
     보여 주지 않으면(`ctx.ui.custom()` 화면) 아래 split에 `omo '/명령'`을 띄워 그 플러그인의 원래 화면을 엽니다.
     별도 세션이라 설정·파일로 저장되는 결과만 공유된다는 안내를 함께 띄웁니다. 실제 QA: `/eni-style`의 "인자 없이
     실행" 행 → pi-eni spell style 화면이 split에 열림. 플러그인마다 전용 native 카드를 만드는 것은 플러그인 코드를
     따라가야 해서 만들지 않기로 했습니다
3. **여러 subagent·foreground subagent 확인**
   - [x] 백그라운드가 아닌(foreground) `task` 호출을 실제 omo로 확인하고 agent 행으로 표시. 실행 중에는
     `tool_execution_update`의 progress로 `turn 2 (3 tools)` 같은 진행 상황을 agent 행 둘째 줄에 보여 주고, 끝나면
     도구 호출 수·토큰·걸린 시간과 최종 답을 표시
   - [x] `tasks: [...]` batch는 child마다 agent 행을 만들고, 각 행에 자기 요약·모델·진행 상황·최종 답을 표시.
     실제 omo QA: 2개 batch 실행 중 화면, 완료 화면, `--continue` 복원
4. **입력 보조**
   - [x] `@`로 프로젝트 파일 검색 후 참조 넣기. git이 추적하거나 무시하지 않는 파일과 그 폴더를 보여 주고(git이
     아니면 `.git`·`node_modules`를 뺀 탐색), 폴더를 고르면 한 단계 아래 목록을 이어서 엽니다
   - [x] Tab으로 경로 자동완성: `/`가 들었거나 `.`·`~`로 시작하는 단어에서, 후보가 하나면 바로 완성하고 여럿이면
     목록을 엽니다. 실제 omo QA: `@pick`, `@sr` 폴더 진입, `./RE`·`test/`·`src/` Tab, `@README.md`를 넣은 질문에 모델이
     파일 내용으로 답함
5. **셸 연동**
   - [x] `omo -r`/`omo --resume`도 omo-tsp로 열고, 시작하자마자 세션 picker를 띄웁니다. omo-tsp는 `-r`/`--resume`을
     omo rpc에 넘기지 않고, Tern 밖에서는 원래 omo가 그대로 받습니다. `~/.zshrc`의 `omo` 함수도 같은 옵션을 omo-tsp로
     보내도록 바꿨습니다. 실제 QA: `zsh -ic 'omo --resume'` → picker → 세션 열기

### P2 — 표시만 빠짐

1. **Subagent 상세 표시**
   - 백그라운드 `task` 하나는 실제 omo로 확인됨: 실행 중 agent 행, 끝나면 ✓와 도구 호출 수·토큰·걸린
     시간·최종 답, `--continue` 후 복원
   - [x] subagent 내부 진행 과정을 실행 중에 표시. foreground는 `tool_execution_update`의 progress를, background는
     omo가 rpc로 보내지 않으므로 omo가 쓰는 task log(`projects/<project>/senpi-task/logs/<task id>.jsonl`)를 1.5초마다
     읽어 `bash · 3 tool calls`처럼 마지막 도구와 호출 수를 agent 행 둘째 줄에 보여 줍니다
   - [x] `task_send`, `task_output`, `task_cancel` 전용 카드: 대상 agent의 요약을 제목 옆에 보여 주고, 보낸 메시지를
     표시하며, 취소된 child는 agent 행을 취소 상태(■)로, 상태 조회는 그 결과로 바꿉니다
   - [x] subagent 시나리오를 fake omo fixture(`agents`)에 추가: background, steer, 취소, foreground batch(성공·실패)
2. **알 수 없는 fire-and-forget UI 정보 보존**
   - [x] 모르는 fire-and-forget UI request의 내용을 notice로 남기기. message·options 외의 필드도 `key: value`로 보여
     주고, 같은 종류가 다시 오면 notice를 쌓지 않고 마지막 내용으로 바꿔 끝으로 옮깁니다(fake omo `unsupported`로 QA)
   - [x] 지원 상태 표와 fixture matrix 자동 동기화 검토: 하지 않기로 결정. 두 표는 사람이 읽는 설명이고, 문서 문구를
     테스트로 고정하면 동작이 아닌 문장을 검사하게 됩니다. 시나리오 이름의 기준은 `test/fixtures/fake-omo.ts`의
     `SCENARIOS`이고, 시나리오를 바꾸는 커밋에서 표도 함께 고칩니다
3. **키 단축**
   - [x] Shift+Tab thinking 단계 순환(`cycle_thinking_level`), Ctrl+P 모델 순환(`cycle_model`). omo TUI와 같이
     Ctrl+P는 scoped model(`/scoped-models`, `enabledModels`)만 돌며, 없으면 그 이유를 notice로 알림
   - [x] Ctrl+G 외부 편집기로 입력: `$VISUAL`/`$EDITOR`를 Tern 오른쪽 split에서 열고(없으면 `tern open --wait`),
     닫히면 파일 내용을 입력창에 넣습니다. 실제 QA: nvim에서 고친 내용이 입력창에 반영, 임시 파일 삭제 확인
   - [x] 빈 입력창에서 `?` 단축키 overlay(`/hotkeys`, `/help`도 같은 목록)
4. **그림 표시**
   - [x] SVG 안의 `<text>` 글자 누락 확인: Tern의 파일 블록 미리보기(`tern open`, 사이드바에서 파일 열기)에서만
     빠집니다. omo-tsp가 보내는 TSP `image` 노드(SVG blob을 실제 SVG 요소로 마운트)는 글자를 그립니다. 같은
     `docs/hello.svg`를 나란히 띄워 비교했고, Tern 파일 미리보기 renderer 쪽 문제라 omo-tsp에서 고칠 수 없습니다
   - [x] Write 카드에 이미지 미리보기: `.svg`를 쓰면 그림을 코드 위에 보여 줍니다. Write는 텍스트만 쓰므로 PNG는
     이미지를 돌려주는 도구 결과(Read로 PNG를 열 때 등)의 이미지를 그 카드에 표시합니다. 실제 omo QA 통과
5. **선택적 개선**
   - [x] 실제 context가 충분한 세션에서 compaction end-to-end QA: 큰 문서를 두 번 읽힌 뒤 `/compact` →
     `Context compacted (125K → 19K tokens)`. 수동 `/compact`는 turn이 끝나지 않아 context meter가 그대로였던 것을
     `compaction_end`에서 통계를 다시 읽도록 고침(13% → 2% 확인)
   - [x] fallback chain의 전체 실패 목록(`failures`)을 접힌 section(`N models failed`)으로 표시
   - [x] custom message: omo TUI가 보여 주는 `display: true` 메시지(loop guard 경고, terminal restore digest 등)를
     notice로 표시하고 길면 나머지를 접습니다. 나머지는 model context라 표시하지 않음(최근 세션 200개에서 유형 집계)
   - [x] 세션을 바꿔도(`/sessions`, `/new`, `/fork`) extension widget을 status처럼 유지. 대기 중 dialog는 P0-2의
     `pendingDialogs` 복원으로 이미 유지되고, 새 프로세스의 widget·status는 extension이 `session_start`에서 다시 보냅니다
     (`get_state`에는 widget 상태가 없음)

## Fixture matrix

모델 token을 사용하지 않고 지원 이벤트를 재생합니다.

```sh
OMO_TSP_COMMAND=test/fixtures/fake-omo.ts bun src/main.ts
```

Tern composer에 시나리오 이름을 입력합니다.

| 시나리오 | 검증 범위 |
| --- | --- |
| `tools` | todo, read, grep, edit, write, eval, bash, web search |
| `agents` | background task 시작·완료·통계, `task_send`·`task_cancel`, foreground batch 진행·성공·실패 |
| `ask` | select, confirm, input dialog |
| `question` | 구조화 question dialog(여러 질문, multi-select, Other)와 응답 |
| `jobs` | `background_set`, `job_widget_state`, `omp.hud.jobs` 줄과 job tray 카드 |
| `errors` | notify, extension error, retry start, failed tool |
| `unsupported` | 빈 select·모르는 dialog의 Dismiss, 모르는 fire-and-forget 요청 notice 갱신 |
| `stream` | thinking, Markdown 표, fenced code, 목록 |
| `lifecycle` | widget, editor text, subagent cost, compaction, retry, fallback, custom wake |
| `replaced` | 확장이 세션을 바꾼 `session_replaced` 방송 |

## 검증 기준

```sh
bun test
bun run typecheck
```

omo 5.1.180 / Tern 1.0.1 QA(2026-12-22) 결과:

- 151개 테스트 통과, snapshot 1개 통과, `tsc --noEmit` 통과
- 격리된 Tern(`tern serve`, 별도 `TERN_DAEMON_SOCKET`)과 실제 모델: 스트리밍, todo·read·edit·write·eval 카드, 펼친 diff, 백그라운드
  subagent batch 2개, 구조화 질문(숫자 선택, 숫자로 시작하는 글), 모델 전환(`scope: session`), `--continue`, `/resume`, 백그라운드 셸
- 질문 창 붙여넣기는 fake omo와 `tern send paste`로 확인. 이미지는 `tern serve`가 붙여넣기를 전달하지 않아 문서의 OSC 5522 packet을
  직접 넣어 첨부 → 썸네일 → 모델 답까지 확인
- 확인하지 않음: compaction, 모델 fallback, foreground subagent, subagent 중단, `/fork`·`/tree`·`/clone`, 플러그인 화면, Tern 재시작 resume

### Phase 10 — omo 플러그인과 종료 문제

- [x] omo 플러그인: Tern에서 `omo`를 실행하면 시작 중인 omo 프로세스가 omo-tsp로 바뀜(`src/plugin.ts`, `src/handoff.ts`).
  저장된 세션은 omo가 남긴 `start.claim`을 풀고 그 세션 파일로 엶
- [x] omo가 `timeout … zsh -ic …` 같은 대화형 셸을 돌리면 omo-tsp가 `SIGTTIN`으로 멈추고 창이 닫히던 문제: omo를 별도 터미널
  세션에서 실행

실제 omo 5.1.180·5.1.188과 가짜 모델, Linux QA(2026-12-23): 새 대화, `-c`, `-r`, Tern 밖, `OMO_TSP=0`. 5.1.180에서만 확인: `-p`,
메시지, 창 닫기·강제 종료 뒤 남는 프로세스 없음. 확인하지 않음: macOS, Windows, 첫 번째로 보고된 종료의 원인(재현되지 않음)

로드맵 완료 시점(2026-12-08) 결과:

- 58개 테스트 통과
- snapshot 1개 통과
- `tsc --noEmit` 통과
- 항목마다 실제 omo 또는 fake omo fixture로 Tern QA 통과(각 항목에 기록)
- QA 후 소유 프로세스 정리 및 작업 트리 clean

Tern 1.0.1 / omo 5.1.149 정렬 QA(2026-12-21) 결과:

- 93개 테스트 통과, snapshot 1개 통과, `tsc --noEmit` 통과
- fake omo `tools`·`agents`·`ask`·`question`·`jobs`·`stream`·`errors`·`lifecycle`을 실제 Tern 1.0.1에서 실행: Tern `error` 0건,
  tray 카드/버튼(`tray.thread`, `tray.kill`), `/agents` focus bump, Work Tape 열기·닫기 확인
- 실제 omo 5.1.149 QA: `/qa-question` 구조화 질문 왕복, `!echo` 셸, `/model` 세션 범위 전환(기기 기본 모델 유지),
  `/qa-notify`·`/qa-silent`(plain omo split), `/task-kill` 안내 확인
- `question` capability가 없을 때의 순차 select fallback은 기존 `ask` 시나리오로 확인
- Tern 재시작 resume QA: 격리된 Tern daemon에서 omo-tsp를 띄우고 daemon을 stop/start → `--session <파일>`로
  같은 세션과 transcript가 복원됨. `/resume`과 `--resume` picker로 고른 세션도 record에 반영되어 재시작 후 그 세션으로 복원됨
- `/resume` picker QA: 실제 Tern에서 `/resume` → Enter(완성) → Enter(picker) → 선택으로 세션 전환, `/goal`로 잘못 완성되지 않음
