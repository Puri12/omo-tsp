# omo-tsp

[omo](https://omo.dev)를 [Tern](https://tern.so)의 네이티브 채팅 화면으로 씁니다. omo 플러그인으로 설치하면 Tern에서 `omo`만 쳐도 열립니다.

[English](README.md) · [지원 현황](docs/support.ko.md) · [로드맵](ROADMAP.md)

![Tern에서 연 omo-tsp: 도구 카드, 생각, 답변, 두 단계 질문](docs/screenshot.png)

*테스트용 가짜 데이터로 찍은 화면입니다.*

일은 원래 omo가 그대로 합니다. omo-tsp는 터미널 화면만 Tern의 채팅 요소로 바꿉니다.

- 답변은 실시간 Markdown으로, 도구 실행·단어 단위 diff·생각은 접을 수 있는 행으로 표시
- 질문은 버튼과 입력창으로, 모델과 생각 수준은 선택 창으로 표시
- 하위 에이전트와 백그라운드 작업은 Tern 트레이에, 할 일 목록은 입력창 위에 표시
- 이미지 붙여넣기, `@` 파일 검색, `/` 명령, 메시지 대기열 지원

## 설치

Linux 또는 macOS에 Tern과 omo가 있어야 합니다. Linux에서 omo 5.1.180과 5.1.188로 확인했고, macOS는 시험하지 못했습니다.

```sh
omo install git:github.com/Puri12/omo-tsp
```

설치한 뒤 Tern에서 `omo`를 실행하세요. 제거하려면 `omo remove git:github.com/Puri12/omo-tsp`를 실행합니다.

## 무엇이 어디서 열리나

| 실행 | 열리는 화면 |
| --- | --- |
| `omo`. `-c`, `-r`, `--session`, `--model`, `--provider`, `--thinking`을 붙여도 같음 | omo-tsp |
| `omo "메시지"`, `omo -p`, `omo update` 등 나머지 | 원래 omo |
| Tern 밖에서 실행 | 원래 omo |
| `OMO_TSP=0 omo` | Tern 안에서도 원래 omo 화면 |

## 플러그인의 제한

- **Tern을 재시작해도 대화가 자동으로 다시 열리지 않습니다.** omo가 Tern의 재개 토큰을 플러그인보다 먼저 가져갑니다.
  `omo -c`로 다시 열거나, 자동 재개가 되는 [플러그인 없는 실행](#플러그인-없이-실행)을 쓰세요.
- **Windows에서는 원래 omo 화면이 뜹니다.** 실행 중인 프로세스를 바꿀 수 없기 때문입니다.
- **시작이 약 0.3초 늦습니다.** omo가 한 번 로드된 뒤 넘겨줍니다.
- 저장된 세션이 없는 폴더에서 `omo -c`는 원래 omo로 열립니다.
- 저장된 세션을 여는 기능은 omo 문서에 없는 `session-holders/*/start.claim` 파일에 의존합니다. omo를 업데이트하면
  `omo -c`를 확인하세요.

기능별 상태와 남은 차이는 [docs/support.ko.md](docs/support.ko.md)에 있습니다.

## 단축키

| 키 | 동작 |
| --- | --- |
| Enter | 전송; omo 실행 중에는 현재 turn에 steer |
| Alt+Enter (omo 실행 중) | follow-up 대기: omo가 일을 다 끝낸 뒤 전달 |
| Shift+Enter, Alt+Enter (대기 상태) | 줄바꿈 |
| Alt+↑ | 대기 메시지를 입력창으로 되돌리기 |
| Esc | 실행 중인 turn 중단, 대기 메시지는 입력창으로 복원 |
| 빈 입력창에서 ↑ | 이전 prompt 불러오기 |
| `/` | command picker 열기 |
| `@` | 프로젝트 파일·폴더 picker, 폴더를 고르면 다음 단계 목록 |
| 경로에서 Tab | `src/ma`, `./RE`, `~/` 같은 경로 완성, 후보가 여럿이면 목록 |
| Ctrl+L | model picker 열기 |
| Ctrl+P, Shift+Tab | 다음 scoped model, 다음 thinking 단계 |
| Ctrl+G | `$VISUAL`/`$EDITOR`를 Tern split에서 열어 입력창 편집(없으면 Tern 파일 블록) |
| 빈 입력창에서 `?`, `/hotkeys` | 단축키 목록 |
| Ctrl+C | 실행 중이면 중단, 아니면 draft 삭제, 다시 누르면 종료 |
| 빈 입력창에서 Ctrl+D, `/exit` | 종료 |

## 명령

| 명령 | 동작 |
| --- | --- |
| `/sessions`, `/resume` | 이 폴더에 저장된 세션 목록(최신순)을 열고 Enter로 선택한 세션 열기 |
| `/new` | 새 세션 시작 |
| `/compact`, `/rename`, `/thinking`, `/session`, `/copy`, `/export` | omo 세션 명령을 rpc로 실행, `/copy`는 OSC 52로 복사 |
| `/fork`, `/tree`, `/clone`, `/trust` | 이전 질문·세션 트리 지점·신뢰 선택지를 골라 실행, `/fork`와 `/tree`는 고른 질문을 입력창에 복원 |
| `/agents` | subagent와 백그라운드 작업: tray에 카드가 있으면 focus를 tray로 옮기고, 없으면 목록을 엶 |
| `!명령`, `!!명령` | 셸 명령 실행. `!!`는 출력을 모델에게 보내지 않음 |

omo의 슬래시 명령, 플러그인 명령, 스킬도 `/` 목록에 나옵니다.

## 플러그인 없이 실행

[Bun](https://bun.sh)이 필요합니다.

```sh
git clone https://github.com/Puri12/omo-tsp && cd omo-tsp
bun install
bun src/main.ts [omo 옵션]      # 예: --continue, --session <파일>, --model <id>
```

`-r`/`--resume`은 omo-tsp의 세션 선택 창을 엽니다. Tern 밖에서는 같은 옵션으로 원래 omo를 실행합니다. 이 폴더를
플러그인으로 쓰려면 `bun install` 뒤에 `omo install /경로/omo-tsp`를 실행하세요. omo는 git과 npm으로 설치할 때만
의존성을 자동으로 설치합니다.

| 환경 변수 | 동작 |
| --- | --- |
| `OMO_TSP=0` | 그 실행에서만 플러그인을 끔 |
| `OMO_TSP_COMMAND` | 실행할 omo 파일(기본값 `omo`, 플러그인에서는 설치된 omo) |
| `TERN_TSP_RECORD=<파일>` | Tern과 주고받는 모든 메시지를 JSONL로 기록 |

## 동작 방식

![omo-tsp 아키텍처](docs/architecture.svg)

omo-tsp는 `omo --mode rpc`를 실행해 JSONL 이벤트를 대화 기록으로 정리하고,
[`@stencil-hq/tern`](https://github.com/stencil-hq/tern-sdk)으로 Tern Surface Protocol 노드를 그립니다. 키 입력,
붙여넣기, 답은 RPC 명령으로 omo에 돌아갑니다. 플러그인은 시작 중인 omo 프로세스를 omo-tsp로 바꾸는 일만 합니다.

`omo-acp`는 omo를 Tern의 일반 ACP 채팅에 넣는 방식입니다. omo-tsp는 화면 전체를 직접 그리므로 도구, diff, 질문 창,
모델 선택이 텍스트로 바뀌지 않고 Tern 요소로 남습니다.

## 개발

```sh
bun test
bun run typecheck
```

`test/fixtures/fake-omo.ts`가 omo를 대신하므로 모델 없이 모든 화면을 Tern에서 열어 볼 수 있습니다.

```sh
OMO_TSP_COMMAND=test/fixtures/fake-omo.ts bun src/main.ts
```

실행한 뒤 `tools`, `agents`, `ask`, `question`, `jobs`, `errors`, `stream`, `lifecycle`, `replaced` 중 하나를 보내세요.

| 파일 | 책임 |
| --- | --- |
| `src/main.ts` | Tern 연결, omo lifecycle, 입력과 UI 응답 라우팅 |
| `src/plugin.ts`, `src/handoff.ts` | omo 플러그인: omo-tsp로 넘길 실행을 고르고 전환 |
| `src/rpc.ts` | omo child process와 JSONL RPC 명령 |
| `src/transcript.ts` | 이벤트 folding, 세션 복원과 block 상태 |
| `src/view.ts` | transcript/composer block을 TSP node로 변환 |
| `src/fleet.ts` | subagent/job tray, `omp.hud.jobs` 줄, Work Tape overlay |
| `src/questions.ts` | 구조화 `question` 요청 상태와 답변 |
| `src/format.ts` | 공용 숫자 포맷(`12K`, `1.5M`) |
| `src/diff.ts` | edit·write 요약과 diff 변환 |
| `src/picker.ts` | command·model·thinking·choice picker |
| `src/commands.ts` | rpc로 실행하는 omo TUI 명령 |
| `src/title.ts` | 첫 prompt에서 만드는 자동 세션 제목 |
| `src/files.ts` | `@`용 프로젝트 파일 목록과 Tab용 폴더 항목 |
| `src/arguments.ts`, `src/completion-host.ts` | 짧게 뜨는 Bun 프로세스에서 읽는 플러그인 인자 목록 |
| `src/paste.ts` | 이미지 paste와 attachment 처리 |
| `test/` | transcript·view·picker·diff·paste 테스트 |
| `test/fixtures/fake-omo.ts` | `tools`, `agents`, `ask`, `question`, `jobs`, `errors`, `stream`, `lifecycle`, `replaced` 시나리오 |

## 라이선스

MIT
