# omo-tsp 표시 방식과 지원 현황

[README로 돌아가기](../README.ko.md). English: [support.md](support.md)

## 지원 현황

`Partial`은 기본 경로는 동작하지만 일부 데이터가 줄어들거나 단순화된다는 뜻입니다.
특히 `--continue`로 세션을 다시 열 때 차이가 생길 수 있습니다.

마지막 확인 기준은 omo 5.1.180입니다. 실제 모델로 prompt와 스트리밍, 도구 카드, diff, 백그라운드 subagent batch, 구조화 질문,
모델 picker, `--continue`와 `/resume`, 이미지, 백그라운드 셸을 확인했습니다. omo-tsp가 보내는 명령은 5.1.149 이후 `rpc.md`에
모두 그대로 있고, 추가된 `quiescence`, `cancel_for_run`, `list_session_spawns`, `retryReasons`, worktree/branch 필드는 쓰지 않습니다.
compaction, 모델 fallback, `/fork`, `/tree`, `/clone`, 플러그인 화면, Tern 재시작 후 재개는 5.1.149 또는 그 이전 버전에서 마지막으로
실제 확인했습니다.

| 영역 | 상태 | 현재 동작 | 남은 차이 |
| --- | --- | --- | --- |
| Prompt·답변·스트리밍 Markdown | 지원 | 텍스트, 목록, 표, 링크와 code가 실시간 렌더링됨. 답변의 handoff block(`message_end.handoffs`)은 now·next를 보여 주는 접힌 `Handoff` 행으로 바꾸고 answer는 본문으로 유지. 복원된 세션도 omo 파서 규칙으로 같은 block을 접음. 연결을 `set_client_info`로 `interactive_user` role로 선언(omo 5.1.149+)해 사람이 입력한 `prompt`/`steer`/`follow_up`이 user 입력이 되고, omo.js input 훅의 `ulw`/`ultrawork`, `team`, `hyperplan`, `mass-ulw`, `ulw-loop`/`ulw-plan`/`ulw-research` 키워드 확장이 omo TUI처럼 발동 | 알려진 것 없음 |
| Thinking block | 지원 | 실행 중 `Thinking…`, 완료 후 `Thought for Ns` 표시. 복원된 세션의 thought도 원래 duration(`startedAt`/`endedAt`)을 표시 | 알려진 것 없음 |
| Tool card | 지원 | 상태, timer, target, output과 전용 card 표시 | 알 수 없는 도구는 일반 card로 표시 |
| `--continue` 후 tool history | 부분 지원 | tool 이름, 인자, output, details와 timing 복원 | 저장 형식에 없는 필드는 복원할 수 없음 |
| `read` output | 지원 | Read card 내부에 파일 내용 표시 | 알려진 문제 없음 |
| Edit·write diff | 지원 | 단어 단위 diff, `+N −M`와 복원 patch 표시 | 알려진 문제 없음 |
| Todo 상태 | 지원 | HUD checklist와 펼칠 수 있는 todo card | 알려진 문제 없음 |
| Subagent | 지원 | background·foreground·`tasks: [...]` batch 모두 child마다 row, 모델·실시간 진행(background는 task log에서, 늘어난 부분만 읽음)·도구·토큰·시간·결과 표시, `task_send`·`task_output`·`task_cancel` 카드는 대상 subagent를 표시하고 그 row 상태를 갱신 | 알려진 문제 없음 |
| 질문과 dialog | 지원 | select, confirm, input, editor와 구조화 `question`을 composer에서 표시(`grant_select`, `question` capability 광고). 그릴 수 없는 질문 창도 내용을 보여주고 사용자가 닫을 때까지 기다림(대신 답하지 않음). 숫자 키는 선택지를 바로 고르고, 바로 이어서 글을 입력하면(`2번으로 진행해줘`) 선택을 되돌리고 숫자를 직접 쓴 답의 첫 글자로 넣음. 시간 초과·취소된 질문은 notice를 남김. 마지막 질문 뒤에 답과 함께 보낼 자유 텍스트 comment를 받음(Enter는 comment와 함께, Esc는 comment 없이 답만 전송) | 알려진 문제 없음 |
| 백그라운드 작업 | 지원 | `background_set`과 `job_widget_state`를 `omp.hud.jobs` 줄과 tray 카드로 접음. job 카드의 Output 버튼으로 여는 peek에 widget(stage, meter, spark/bars, stat, grid, text)과 출력(`omp.tray.out`) 표시, omo가 widget을 거두면(`skipped`) 함께 지움. eval 셀은 `eval_cells.stop`으로 중단 | 셸 작업 하나만 멈추는 omo RPC 명령은 없음 |
| Subagent tray와 Work Tape | 지원 | 실행 중·실패·중단된 subagent·job의 `omp.tray` 카드(peek·open·stop·dismiss), 완료된 subagent는 `done` 카드 하나로 묶고 peek에서 각각 열기(완료된 job은 Output이 있는 개별 카드 유지). `/agents`, 레인과 span이 있는 Work Tape overlay | `tray.retry`에 대응하는 omo 명령 없음(실패 레인의 Retry는 그 사실을 알림) |
| 복구 diagnostic | 지원 | long-context, resume fallback, session continuity diagnostic을 omo TUI와 같은 notice로 표시 | 그 밖의 diagnostic 종류는 숨김 |
| Tern retention | 지원 | 완료된 최상위 block을 settle하고 표시 내용이 바뀔 때까지 node를 캐시 | Tern이 오래된 settled block을 budget에 따라 버릴 수 있음 |
| 모델과 thinking level | 지원 | 모델 picker의 thinking slider가 선택한 모델의 `supportedThinkingLevels`를 따름. omo가 거절한 전환이나 취소된 held 전환(`model_change_cancelled`)은 실제 상태로 되돌림. fast mode를 모델 옆에 표시 | fallback chain은 notice로 표시, 전체 실패 목록은 접힌 section |
| Retry·fallback | 지원 | retry 완료·실패와 fallback 모델·이유 notice 표시 | 알려진 문제 없음 |
| Compaction | 지원 | 시작·성공·취소·실패와 token 요약 표시 | compaction을 일으킬 만큼 context가 필요 |
| Status bar (`setStatus`) | 지원 | 상태 chip과 pi-eni mode pill 표시 | widget 전용 layout은 별도 보존하지 않음 |
| Extension widget (`setWidget`) | 지원 | 문자열 widget, 배치와 action button 표시 | component factory widget은 RPC에서 전달되지 않음 |
| Editor update (`set_editor_text`) | 지원 | omo가 composer/editor 텍스트를 변경 | 알려진 문제 없음 |
| Subagent cost | 지원 | composer usage footer에 subagent 비용 표시 | 알려진 문제 없음 |
| 이미지와 attachment | 지원 | pill, thumbnail, zoomable image, 도구가 돌려준 이미지(PNG Read 등)를 그 카드에 표시 | Tern 자체 파일 미리보기는 SVG `<text>`를 빠뜨림, omo-tsp 카드는 표시 |
| Custom extension message | 지원 | omo wake/completion은 subagent 행에 반영, omo가 보여 주는 메시지(`display: true`, loop guard 경고 등)는 notice로 표시 | 숨겨진 메시지는 model context라 omo TUI처럼 표시하지 않음 |
| 세션 (`/sessions`, `/resume`, `/new`) | 지원 | 이 폴더의 저장된 세션을 picker로(시각은 Tern이 알려 주는 12/24시간제 `hour12`로 표시) 열거나 새 세션 시작. extension이나 다른 연결이 세션을 바꾸면(`session_replaced`) 그 세션의 transcript·제목·resume 기록도 따라감 | 알려진 문제 없음 |
| 세션 제목 | 지원 | 첫 prompt로 새 세션의 이름을 붙임: 탭 제목(OSC 2)에는 바로 보이고 세션 파일에는 턴이 끝날 때 남음(`set_session_name`). 이름이 없는 세션의 탭은 실행 명령이 아니라 `omo`로 보임. 명령과 인사말은 이름을 만들지 않고 `/rename`이 덮어쓰며, 이미 이름이 있는 세션(재개 포함)은 건드리지 않음 | omo 자체 auto-title은 rpc에서 돌지 않음(extension이 쓰는 context message를 omo가 재개 세션으로 읽음). 그래서 제목은 모델이 아니라 prompt 글자에서 만들어짐 |
| Tern 재시작 resume (OSC 7577) | 지원 | 현재 세션을 pane의 resume 명령으로 보고. 새 세션·`/new`·`/resume`·`--resume`마다 갱신하고, 세션 daemon이 재시작되면 Tern이 `--session <파일>`로 omo-tsp를 다시 엶. 사용자가 종료하면 record를 지움 | Tern은 daemon이 재시작될 때만 복원하며, 살아 있는 daemon의 창을 다시 열 때는 복원하지 않음. omo 플러그인으로 연 omo-tsp는 복원되지 않음 |
| Tern 동작 줄이기 | 지원 | Reduce Motion이 켜져 있으면(`caps.reduceMotion`, Tern `motion` 이벤트로 갱신) working 줄과 진행 중인 thought의 spinner를 빼고 `Working` 글자의 shimmer를 멈춤 | 알려진 문제 없음 |
| Tern 탭 상태 | 지원 | OSC 7501(작업 상태)과 OSC 9;4(진행 표시)로 턴 중에는 working, 질문 대기 중에는 blocked, 끝나면 done 또는 error 보고 | 알려진 문제 없음 |
| 그 밖의 omo TUI 명령 | 지원 | omo rpc 모드가 `interactive_only`로 거절하므로 omo-tsp가 대응 rpc로 실행 | `/compact`, `/rename`, `/thinking`, `/session`, `/tree`, `/fork`, `/clone`, `/copy`, `/export`, `/trust`, `/hotkeys`, `/help`, `/exit`, `/quit`; `/login`, `/settings` 등 터미널 전용 화면은 실행할 곳을 안내 |
| 셸 명령 | 지원 | `!명령`은 omo 셸에서 실행하고 출력은 다음 prompt에 모델에게 전달. `!!명령`은 출력을 모델에게 보내지 않음. Esc로 중단 | 알려진 문제 없음 |
| `/` 명령과 skill | 지원 | 입력 맨 앞의 `/`는 명령 목록, 문장 중간의 `/`는 skill 목록을 열고 `$skill:이름`으로 넣음(omo가 skill로 펼침). 펼쳐진 skill은 muted notice로 표시(`skill_invocation`) | 알려진 문제 없음 |
| 세션 통계 | 지원 | 턴 도중에도 assistant 메시지마다 context meter와 비용 갱신 | 알려진 문제 없음 |
| 입력창 부가 기능 | 지원 | 일반 텍스트, 붙여넣기, `/` 명령, `!명령`, `@` 파일 검색, Tab 경로 완성 | 알려진 문제 없음 |
| 대기 메시지 | 지원 | omo 작업 중 Enter는 steer, Alt+Enter는 follow-up 대기. 대기 메시지는 입력창 위에 표시되고 ✎로 그 자리에서 고치거나 ×로 지움. Alt+↑나 중단 시 입력창으로 돌아옴 | 알려진 문제 없음 |
| pi 플러그인 화면 | 지원 | 인자 없이 보낸 플러그인 명령은 플러그인이 직접 제공하는 인자 목록(`getArgumentCompletions`, 짧게 뜨는 보조 프로세스로 읽음)을 열음. 자체 터미널 화면을 그리는 명령은 아래 split의 원래 omo로 열림 | split은 별도 omo 세션이라 설정·파일로 저장되는 결과만 공유 |

## omo 기능과 Tern 표시의 대응

| omo | Tern |
| --- | --- |
| prompt와 assistant 답변 | prompt bubble과 `reply` block, 실시간 Markdown |
| thinking | 소요 시간이 있는 접을 수 있는 `thought` section |
| 도구 호출 (`bash`, `read`, `grep`, `eval`, `todo` 등) | 상태·timer·target·output이 있는 tool card |
| `edit` / `write` | 단어 단위 `diff`, `+N −M` 통계와 파일 코드, SVG는 그림도 함께 |
| `task` subagent | `tasks: [...]` batch는 child마다 agent row. 실행 중 timer와 foreground 진행 상황(`turn 2 (3 tools)`), 완료 후 모델·도구·토큰·시간·최종 답변 |
| todo list (`senpi.todo-state`) | composer 위 checklist와 todo card |
| `setStatus`와 모델 | composer status bar와 모델 picker |
| `select` / `confirm` / `input` dialog | composer 영역의 선택 chip, Yes/No 버튼, 입력창 |
| 구조화 `question` 요청(여러 질문·multi-select·Other) | composer의 Tern `questions` list/inline node |
| 백그라운드 셸과 detached eval 셀 | composer 위 `omp.hud.jobs` 줄과 tray의 job 카드 |
| 시간에 따른 subagent와 job | Tern `omp.tray` 카드, `/agents`, Work Tape overlay(`fleet.tape`) |
| retry·compaction·extension error·복구 diagnostic | transcript의 warning·error·muted notice |
| 모델과 thinking level | provider logo와 thinking slider가 있는 model picker |
| omo slash command와 skill | 입력 중 나타나는 `/` picker |
| 플러그인 명령의 터미널 전용 인자 picker(`/eni`, `/eni-style` 등) | 플러그인의 `getArgumentCompletions`로 채운 선택 picker, 고르면 `/command <choice>` 실행 |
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
| 상대 경로 SVG | 지원 | 인라인 이미지 미리보기, Write 카드에 쓴 SVG 그림 표시(글자 포함). Tern 자체 파일 미리보기는 SVG `<text>`를 빠뜨림 |
| PNG·JPEG·WebP | 전체 지원 | 확대 가능한 인라인 이미지 |
| 붙여넣은 이미지 | 전체 지원 | composer attachment pill과 prompt thumbnail |
