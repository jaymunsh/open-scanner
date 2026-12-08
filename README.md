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
  <a href="docs/dewarp/README.md">휜 페이지 펴기 평가</a>
</p>

> **지원 환경**: iPhone Safari / 홈 화면 앱, **iOS 16.4 이상**(Web Worker 안의 OffscreenCanvas가 필요).
> 자동 검증은 데스크톱 Chromium(가상 카메라)으로 했다. 실제 iPhone 동작은 폰에서 확인해야 한다.

## 기능

- **실시간 문서 인식**: 카메라 화면에 문서 네 모서리를 초록 반투명 사각형으로 표시
- **촬영 → 모서리 맞추기**: 찍은 사진에서 문서를 다시 찾아 모서리 점을 놓는다. 점을 끌면 손가락 반대쪽에 확대경
- **자동 촬영** (상단 "자동"): 사각형과 화면이 1초쯤 멈추면 찍고 바로 보정. 같은 종이는 다시 찍지 않고, 종이를 바꾸거나 책장을 넘긴 뒤 다시 멈추면 다음 장을 찍는다
- **겹쳐 찍기** (상단 "겹쳐 찍기"): 셔터 순간 4장을 맞춰 평균해 노이즈를 줄인다. 흔들려 안 맞는 장은 버린다
- **반듯하게 펴기**: 원근 보정. 비스듬히 찍어도 종이의 실제 비율(A4면 A4)을 추정
- **필터**: 선명(기본: 그림자 제거 + 노이즈 제거 + 글자 또렷하게) / 흑백 / 원본
- **책 모드** (상단 "책"): 펼친 책을 책등에서 두 쪽으로 나누고(선은 손으로 옮길 수 있음), 휜 페이지를 글줄 기준으로 편다. 펴기에 실패하면 원근 보정만 쓰고 썸네일 `!`로 알린다
- **페이지 관리**: 썸네일 줄, 크게 보기, 삭제, 순서 바꾸기, "모서리·필터 다시"(촬영 원본 보관)
- **사진 불러오기**: 앨범에서 한 장 또는 여러 장 (여러 장은 한 장씩 확인 / 자동 보정 중 선택)
- **PDF 저장**: 사진 비율 그대로(긴 변 = A4 긴 변), iPhone 공유 시트(파일에 저장 등) 또는 기기에 저장
- **보관·오프라인**: 찍은 페이지는 IndexedDB에 남는다. 한 번 쓴 뒤로는 비행기 모드에서도 촬영·보정·PDF가 된다

## 실행

```sh
npm install                          # OpenCV.js(약 10MB)를 public/wasm/에 복사한다
npm run dev                          # 개발 서버 http://localhost:5173
npm run build && npm run preview     # 빌드본 http://localhost:4173 (서비스 워커·오프라인은 빌드본에서만)
npm test                             # 데스크톱 Chromium 가상 카메라로 전체 확인 (14개)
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

## 알려진 한계

- **iOS 16.4 이상**이 필요하다(그 아래에서는 처리 Worker가 동작하지 않는다).
- 카메라 화질은 브라우저가 주는 비디오 해상도가 상한이다(iPhone Safari는 4032×3024를 요청해도 더 낮게 줄 수 있다). `/lab.html`에서 실제 값을 확인한다.
- 문서 인식은 종이와 배경의 대비에 의존한다. 흰 책상 위 흰 종이는 놓칠 수 있다. 그때는 모서리를 손으로 맞춘다.
- 휜 페이지 펴기는 글줄에 의존한다. 그림·표 위주 페이지는 실패할 수 있고(표시 후 원근 보정만), 휘어 올라간 모서리에 배경이 조금 남는다. 자세한 내용은 [평가](docs/dewarp/README.md).
- 겹쳐 찍기는 원본 해상도 4장을 써서 iPhone에서 느리거나 메모리가 부족할 수 있다.
- 시제품 범위 밖: 글자 인식(OCR), 손가락 지우기, 계정·클라우드, 여러 문서(폴더) 관리.

## 구조

| 파일 | 하는 일 |
| --- | --- |
| `src/App.tsx` | 카메라 화면, 셔터·자동 촬영, 사진 불러오기, 썸네일 줄, 페이지 보기·순서, PDF 시트 |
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
| `src/pdf.ts` | PDF 만들기 (pdf-lib, 필요할 때 불러옴) |
| `src/utils/share.ts` | 공유 시트 / 기기에 저장 |
| `src/store.ts` | IndexedDB 페이지 보관 |
| `src/lab/lab.ts` | 실험 페이지 |
| `tests/` | Playwright 테스트 14개, 샘플(`fixtures/`, 책 샘플은 `scripts/make-book-samples.py`로 생성) |

## 출처

- [OpenCV.js](https://opencv.org) (`@techstark/opencv-js`, Apache 2.0)
- [pdf-lib](https://pdf-lib.js.org) (MIT)
- 휜 페이지 펴기 알고리즘: [page-dewarp](https://github.com/mzucker/page_dewarp) (Matt Zucker, MIT)
- 종이 비율 추정: Zhang & He, "Whiteboard scanning and image enhancement"
- 카메라·PWA 처리: 오너의 izi-filter(open-camera)에서 가져옴
