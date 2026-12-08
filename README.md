<p align="center">
  <img src="public/icons/icon-192.png" width="96" alt="Open Scanner 아이콘" />
</p>

<h1 align="center">Open Scanner</h1>

<p align="center">
  카메라로 문서·책을 찍어 반듯하게 펴고 PDF로 만드는 iPhone용 웹 앱(PWA) 시제품.<br />
  모든 처리는 폰 안(브라우저)에서만 한다. 서버·계정·클라우드 없음.
</p>

<p align="center">
  <a href="docs/REPORT.md">결과 보고서</a> ·
  <a href="docs/PLAN.md">계획</a> ·
  <a href="docs/dewarp/README.md">휜 페이지 펴기 평가</a> ·
  <a href="docs/UX-RESEARCH.md">UX 조사</a> ·
  <a href="docs/UX-AUDIT.md">사용 편의성 점검</a> ·
  <a href="docs/ui-screens/">화면</a>
</p>

> **지원 환경**: iPhone Safari / 홈 화면 앱, **iOS 16.4 이상**(Web Worker 안의 OffscreenCanvas가 필요).
> 자동 검증은 데스크톱 Chromium(가상 카메라)으로 했다. 실제 iPhone 동작은 폰에서 확인해야 한다.

## 기능

- **실시간 문서 인식**: 카메라 화면에 문서 네 모서리를 라임색 반투명 사각형으로 표시
- **촬영 → 모서리 맞추기**: 찍은 사진에서 문서를 다시 찾아 모서리 점을 놓는다. 점을 끌면 손가락 반대쪽에 확대경
- **촬영 화면**: 아래 `문서 | 책` 세그먼트(화면을 옆으로 밀어도 바뀜), 위 토글(플래시·겹쳐 찍기·자동, 플래시는 지원 기기만), 셔터 옆 찍은 장 더미 + 쪽수 배지. 찍으면 화면이 번쩍이고 새 페이지가 더미로 날아간다
- **자동 촬영** (상단 "자동"): 사각형과 화면이 1초쯤 멈추면 찍고 바로 보정. 같은 종이는 다시 찍지 않고, 종이를 바꾸거나 책장을 넘긴 뒤 다시 멈추면 다음 장을 찍는다
- **겹쳐 찍기** (상단 "겹쳐 찍기"): 셔터 순간 4장을 맞춰 평균해 노이즈를 줄인다. 흔들려 안 맞는 장은 버린다
- **반듯하게 펴기**: 원근 보정. 비스듬히 찍어도 종이의 실제 비율(A4면 A4)을 추정
- **필터**: 선명(기본: 그림자 제거 + 노이즈 제거 + 글자 또렷하게) / 흑백 / 원본
- **책 모드** (아래 "책"): 펼친 책을 책등에서 두 쪽으로 나누고(선은 손으로 옮길 수 있음), 휜 페이지를 글줄 기준으로 편다. 펴기에 실패하면 원근 보정만 쓰고 썸네일 `!`로 알린다
- **검토 화면** (셔터 옆 더미): 좌우로 넘기기, 썸네일 줄, 하단 도구 막대(자르기·회전·필터·순서·삭제). 자르기는 촬영 원본에서 모서리·필터를 다시 맞춘다. 썸네일을 길게 눌러 끌면 순서가 바뀐다. 쪽을 지우면 6초 동안 되돌릴 수 있고, 썸네일 줄 끝의 "모두 버리기"로 찍던 새 문서를 통째로 버린다(확인 뒤, 되돌리기 가능)
- **작업 공간**: "영수증", "계약서", "공부 자료"처럼 스캔을 나눠 담는 묶음(이름·색). 촬영 화면 왼쪽 위에 지금 공간이 보이고, 누르면 바꾸거나 새로 만든다. 공간마다 기본 필터·촬영 모드(문서/책)·파일 이름 앞말을 정해 둘 수 있다. 새로 찍는 쪽의 필터는 공간에 정한 필터 → 설정의 앱 기본 필터 → 선명 순서로 고른다
- **사진 불러오기**: 앨범에서 한 장 또는 여러 장 (여러 장은 한 장씩 확인 / 자동 보정 중 선택)
- **PDF 저장**: 사진 비율 그대로(긴 변 = A4 긴 변). 찍은 쪽이 지금 작업 공간의 문서 하나가 되고, 더미가 비어 바로 다음 문서를 찍을 수 있다. 한 시트에서 이름 정하기(기본 `앞말-날짜-시간`), 공유·기기에 저장·PC로 보내기, "이 문서에 쪽 더 찍기"
- **보관함** (하단 "보관함"): 최근 문서 → 작업 공간 목록 → 공간 안 문서. 검색은 모든 공간에서. 공간 안에서는 최신순·이름순 정렬, 길게 눌러(또는 "선택") 여러 개 골라 PC로 보내기·다른 공간으로 옮기기·삭제. 문서의 `···`에서 이름 바꾸기·공유·옮기기·삭제
- **저장한 문서 다시 고치기**: 보관함에서 문서를 누르면 검토 화면이 열려 모서리·필터·회전·순서·삭제를 고치고, 썸네일 줄 끝의 `+`로 쪽을 더 찍는다. 닫으면 PDF를 다시 만든다
- **저장 공간** (상단 "설정"): 앱이 쓴 용량, 남은 공간(브라우저가 허락한 한도 기준), 보관 방식(안전하게 보관 중인지)을 보여 주고, 저장한 문서의 촬영 원본을 지워 비울 수 있다(문서 하나씩은 보관함의 문서 `···`에서). 원본을 지운 문서는 회전·순서·삭제·쪽 추가만 되고 모서리·필터는 다시 맞출 수 없다
- **PC로 보내기**: PC 브라우저에서 `/receive`를 열고 QR을 찍으면(또는 6자리 숫자) 폰에서 PC로 바로 보낸다. 보관함에서 여러 개를 골라 보내거나, "파일에서 골라 보내기"로 파일 앱 등에 둔 PDF·JPEG도 보낸다. PDF 저장 직후 시트에서도 된다(선택으로 페이지 JPEG까지). PC에 설치할 것 없음
- **첫 실행 안내**: 3장, 건너뛸 수 있다
- **보관·오프라인**: 찍은 쪽·문서·작업 공간은 앱 안(IndexedDB)에 남는다. 예전 버전에서 만든 PDF와 찍던 쪽은 업데이트하면 "기본" 공간으로 온다. 한 번 쓴 뒤로는 비행기 모드에서도 촬영·보정·PDF가 된다

## 실행

```sh
npm install                          # OpenCV.js(약 10MB)를 public/wasm/에 복사한다
npm run dev                          # 개발 서버 http://localhost:5173
npm run build && npm run preview     # 빌드본 http://localhost:4173 (서비스 워커·오프라인은 빌드본에서만)
npm test                             # 데스크톱 Chromium 가상 카메라로 전체 확인 (56개, PC로 보내기 5개는 인터넷 필요)
TEST_PORT=5295 npm test              # 다른 작업 폴더가 5195를 쓰고 있을 때
SCREENS=1 npx playwright test tests/ui.spec.ts -g 스크린샷   # docs/ui-screens/ 화면 다시 찍기
node scripts/make-icons.mjs          # public/icons/icon-source.svg → 앱 아이콘 PNG·favicon
```

`/lab.html`은 실험 페이지다: 카메라 실제 해상도, OpenCV 로드·처리 속도, 겹쳐 찍기 시간, 실시간 인식 미리보기.

## iPhone에서 열어 보기

카메라는 **HTTPS**(또는 localhost)에서만 켜진다.

### 방법 1: Cloudflare 임시 터널 (권장, 카메라·설치·오프라인 모두 됨)

계정이 필요 없다. 터널이 HTTPS 주소를 만들어 준다.

```sh
brew install cloudflared                        # 처음 한 번

# 터미널 1 — 빌드본 서버
npm run build && npm run preview -- --port 4173

# 터미널 2 — 터널
cloudflared tunnel --url http://localhost:4173
```

터널이 출력하는 `https://xxxx.trycloudflare.com`을 iPhone Safari에서 연다.

- 홈 화면 설치: Safari 공유 버튼 → "홈 화면에 추가"
- 실험 페이지: `https://xxxx.trycloudflare.com/lab.html`
- 코드를 고치며 보려면 터미널 1을 `npm run dev -- --port 5173`, 터널을 `--url http://localhost:5173`으로
- 임시 터널 주소는 띄울 때마다 바뀐다. 홈 화면 앱은 설치한 주소에 묶이므로, 주소가 바뀌면 다시 설치해야 하고 찍어 둔 페이지도 새 주소에서는 보이지 않는다
- `vite.config.ts`에서 `.trycloudflare.com` 호스트를 dev/preview 둘 다 허용해 두었다

### 방법 2: 같은 와이파이 (카메라 없이 화면·사진 불러오기만)

```sh
npm run dev                       # --host가 들어 있어 같은 네트워크에서 접속 가능
ipconfig getifaddr en0            # Mac의 IP, 예: 192.168.0.12
```

iPhone Safari에서 `http://192.168.0.12:5173`을 연다. **HTTP라서 카메라·홈 화면 설치·오프라인은 안 되고**, "사진" 버튼으로 앨범 사진을 불러와 인식·보정·PDF를 확인할 수 있다.

## PC로 보내기 (Windows·Mac)

PC에는 아무것도 설치하지 않는다. 브라우저(Chrome·Edge·Safari·Firefox)만 있으면 된다.

1. PC 브라우저에서 **앱 주소 + `/receive`** 를 연다. 예: `https://xxxx.trycloudflare.com/receive`
   QR 코드와 6자리 숫자가 뜬다. **폰에서 열면** QR 대신 "PC에서 여세요" 안내가 먼저 뜬다("그래도 이 기기에서 받기"로 넘어갈 수 있음).
2. (Chrome·Edge, 선택) **저장 폴더 고르기**를 누르고 폴더를 고르면, 받은 파일이 그 폴더에 바로 저장된다.
   고르지 않거나 Safari·Firefox면 브라우저의 **다운로드 폴더**로 받는다. 여러 파일을 받을 때 Chrome이 "여러 파일 다운로드 허용"을 물으면 허용한다.
3. 폰 앱에서 **보관함 → 작업 공간 → 보낼 문서를 길게 눌러 고르기 → PC로 보내기**(또는 보관함 첫 화면 아래 **파일 앱의 PDF·JPEG를 PC로 보내기**)를 누르고 PC 화면의 QR을 비춘다. QR이 안 되면 6자리 숫자를 입력한다.
   PDF 저장 직후 시트의 PC로 보내기도 같다. 이때는 "페이지 이미지(JPEG)도 보내기"를 켜면 각 쪽 사진도 함께 간다.
4. **보내기**. 받은 파일은 PC 페이지 목록에 뜬다. 받기 페이지가 열려 있는 동안은 다시 연결하지 않고 몇 번이든 더 보낼 수 있다.

- 폰 앱은 이번 사용 동안(앱을 닫기 전까지) 연결을 기억한다. 다른 PC로 바꾸려면 "다른 PC에 연결".
- **폰과 PC를 같은 와이파이에** 두는 것이 안전하다. 파일은 폰 → PC로 직접(WebRTC P2P) 가고, 중계 서버(TURN)가 없어서 셀룰러↔집 와이파이처럼 서로 다른 네트워크에서는 연결이 안 될 수 있다.
- 연결 중개(서로를 찾아 주는 일)에만 PeerJS 공개 서버(`0.peerjs.com`)와 공개 STUN(Google·Cloudflare)을 쓴다. 파일 내용은 거치지 않지만, 공개 서버가 멈추면 연결이 안 된다. 인터넷이 꼭 필요하다(오프라인에선 안 됨).
- 코드는 받기 페이지를 열 때마다 새로 생기고, 페이지를 닫으면 연결이 끝난다. 받는 쪽은 PDF·JPEG만(내용 앞부분까지 확인), 파일 하나 300MB까지, 파일 이름은 경로·금지 문자·Windows 예약어를 지워 저장한다.
- 저장 폴더는 받기 페이지를 다시 열면 다시 골라야 한다.

## 알려진 한계

- **iOS 16.4 이상**이 필요하다(그 아래에서는 처리 Worker가 동작하지 않는다).
- 카메라 화질은 브라우저가 주는 비디오 해상도가 상한이다(iPhone Safari는 4032×3024를 요청해도 더 낮게 줄 수 있다). `/lab.html`에서 실제 값을 확인한다.
- 문서 인식은 종이와 배경의 대비에 의존한다. 흰 책상 위 흰 종이는 놓칠 수 있다. 그때는 모서리를 손으로 맞춘다.
- 휜 페이지 펴기는 글줄에 의존한다. 그림·표 위주 페이지는 실패할 수 있고(표시 후 원근 보정만), 휘어 올라간 모서리에 배경이 조금 남는다. 자세한 내용은 [평가](docs/dewarp/README.md).
- 겹쳐 찍기는 원본 해상도 4장을 써서 iPhone에서 느리거나 메모리가 부족할 수 있다.
- PC로 보내기는 같은 와이파이가 아니면 안 될 수 있고(TURN 없음), PeerJS 공개 중개 서버에 기댄다. 6자리 코드는 받기 페이지가 열려 있는 동안 남이 맞히면 그 PC로 PDF·JPEG를 보낼 수 있다(받은 목록에 보임).
- 다시 고칠 수 있게 문서마다 촬영 원본·보정 사진·PDF를 같이 보관한다. 쪽이 많아지면 기기 용량을 꽤 쓴다. 설정의 "저장 공간"에서 쓴 용량과 남은 공간을 보고 원본을 지워 줄일 수 있다(남은 공간은 브라우저가 이 앱에 허락한 한도 기준이라 기기 전체의 빈 공간과 다를 수 있다).
- 예전 버전에서 만든 PDF는 쪽 사진이 남아 있지 않아 쪽을 고칠 수 없다(카드에 "PDF만" 표시. 이름 바꾸기·옮기기·내보내기는 된다).
- 시제품 범위 밖: 글자 인식(OCR), 손가락 지우기, 계정·클라우드.

## 구조

| 파일 | 하는 일 |
| --- | --- |
| `src/App.tsx` | 카메라 화면(작업 공간 고르기), 셔터·자동 촬영, 사진 불러오기, 검토 화면(순서·삭제 되돌리기), PDF 저장, 저장한 문서 다시 열기 |
| `src/components/Editor.tsx` | 모서리 맞추기 화면(확대경, 나누는 선, 필터·펴기 스위치) |
| `src/camera/useCamera.ts` | 카메라 켜기·복귀 시 재시작 (izi-filter에서 가져와 후면 전용으로 줄임) |
| `src/camera/grab.ts` | 비디오에서 원본 해상도 프레임 여러 장 받기 |
| `src/scan/worker.ts` | Web Worker: 실시간 인식, 겹쳐 찍기, 원근 보정, 휜 페이지 펴기, 필터, JPEG 인코딩 |
| `src/scan/client.ts` | 화면 쪽에서 Worker 부르기 |
| `src/scan/opencv.ts` | OpenCV.js 지연 로드 (화면·Worker 공용) |
| `src/scan/detect.ts` | 문서 사각형 찾기, 종이 비율 추정, 원근 보정, 책등 찾기·두 쪽 나누기 |
| `src/scan/dewarp.ts` | 휜 페이지 펴기 (page-dewarp 포팅) |
| `src/scan/enhance.ts` | 선명·흑백 필터 |
| `src/scan/useLiveQuad.ts` | 실시간 사각형 + 화면 변화량 |
| `src/scan/useAutoCapture.ts` | 자동 촬영 판단 |
| `src/components/Library.tsx` | 폰: 보관함 (최근 문서, 작업 공간 목록, 공간 안 문서·정렬·고르기·옮기기·삭제, 전체 검색, 파일에서 골라 보내기) |
| `src/components/Spaces.tsx` | 작업 공간 고르기 시트, 만들기·설정·지우기 시트 |
| `src/components/DocSheet.tsx` | 문서 시트 (이름 바꾸기, 공유·기기에 저장·PC로 보내기) |
| `src/components/Sheet.tsx` | 아래에서 올라오는 시트 공통 |
| `src/components/Settings.tsx` | 설정 시트 (앱 기본 필터, 저장 공간·원본 사진 지우기) |
| `src/components/SendToPc.tsx` | 폰: PC로 보내기 (QR 찍기·코드 입력, 연결 기억, 보내기·진행) |
| `src/Receive.tsx` | PC 받기 페이지 `/receive` (QR·코드, 저장 폴더 고르기, 받은 목록, 폰에서 열면 안내) |
| `src/transfer.ts` | 전송 공통: PeerJS 연결, 조각 나눠 보내기, 파일 종류·크기·이름 검사 |
| `src/pdf.ts` | PDF 만들기 (pdf-lib, 필요할 때 불러옴) |
| `src/utils/share.ts` | 공유 시트 / 기기에 저장 |
| `src/store.ts` | IndexedDB 보관: 쪽(`pages`), 문서(`docs`), 작업 공간(`spaces`), 지움 표시(`trash`). 버전 4, 예전 데이터 이전 |
| `src/lab/lab.ts` | 실험 페이지 |
| `tests/` | Playwright 테스트 56개(작업 공간·데이터 이전은 `spaces.spec.ts`), 샘플(`fixtures/`, 책 샘플은 `scripts/make-book-samples.py`로 생성) |

## 출처

- [OpenCV.js](https://opencv.org) (`@techstark/opencv-js`, Apache 2.0)
- [pdf-lib](https://pdf-lib.js.org) (MIT)
- [PeerJS](https://peerjs.com) (MIT) — WebRTC 연결과 공개 중개 서버, [node-qrcode](https://github.com/soldair/node-qrcode) (MIT) — 받기 페이지 QR
- 폰에서 QR 읽기는 OpenCV `QRCodeDetector` (새 라이브러리 없음)
- 휜 페이지 펴기 알고리즘: [page-dewarp](https://github.com/mzucker/page_dewarp) (Matt Zucker, MIT)
- 종이 비율 추정: Zhang & He, "Whiteboard scanning and image enhancement"
- 카메라·PWA 처리: 오너의 izi-filter(open-camera)에서 가져옴
