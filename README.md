# Open Scanner

카메라로 문서·책을 찍어 반듯하게 펴고 PDF로 만드는 iPhone용 PWA 시제품.
계획과 마일스톤은 [docs/PLAN.md](docs/PLAN.md).

## 지금 되는 것 (M0~M4)

- **카메라 화면**: 후면 카메라를 고해상도로 켜고, 문서 네 모서리를 **초록 반투명 사각형**으로 실시간 표시
- **촬영 → 모서리 맞추기**: 셔터를 누르면 찍은 사진에서 문서를 다시 찾아 네 모서리 점을 놓는다. 점을 끌면 손가락 반대쪽에 확대경이 뜬다
- **자동 촬영** (상단 "자동", 기본 끔): 사각형과 화면이 1초쯤 멈추면 찍고 바로 보정해 추가한다. 같은 종이는 다시 안 찍고, 화면이 한 번 크게 바뀌면(종이를 바꾸거나 손으로 책장을 넘김) 다시 멈출 때 다음 장을 찍는다
- **책 모드** (상단 "책", 기본 끔): 펼친 책 윤곽(위아래가 휜 것도)을 찾고, 책등 그림자로 **두 쪽을 나눈다**. 나누는 선은 모서리 맞추기 화면에서 손으로 옮길 수 있다. 각 쪽은 **휜 페이지 펴기**(글줄 기준, page-dewarp 방식)를 거친다. 펴기에 실패하면 원근 보정만 쓰고 썸네일 `!`와 안내로 알린다. 평가는 [docs/dewarp](docs/dewarp/README.md)
- **겹쳐 찍기** (상단 "겹쳐 찍기", 기본 끔): 셔터 순간 프레임 4장을 정렬(ECC)해 평균, 노이즈를 줄인다. 흔들려 정렬이 안 된 장은 버리고, 다 버리면 한 장만 쓴다
- **반듯하게 펴기**: 원근 보정. 비스듬히 찍어도 종이의 실제 가로세로 비율(A4면 A4)을 추정해 편다
- **필터**: 선명(기본, 그림자·조명 얼룩 제거 + 노이즈 제거 + 글자 또렷하게) / 흑백 / 원본
- **페이지 관리**: 썸네일을 눌러 크게 보기, 삭제, 앞뒤로 순서 바꾸기, "모서리·필터 다시"(촬영 원본을 보관)
- **사진 불러오기**: 한 장이면 모서리 맞추기로. 여러 장이면 "한 장씩 모서리 확인" 또는 "자동으로 보정(나중에 목록에서 고치기)" 중 고른다
- **PDF 저장**: 페이지들을 PDF 하나로. 사진 비율 그대로, 긴 변을 A4 긴 변에 맞춘다(A4로 편 페이지는 정확히 A4). 준비되면 "공유"(iPhone 공유 시트: 파일에 저장, 메신저 등) 또는 "기기에 저장". "모두 지우고 새로 시작"으로 비운다
- **Web Worker**: 실시간 인식, 겹쳐 찍기, 원근 보정, 필터, JPEG 인코딩은 모두 Worker에서. 화면이 멈추지 않는다
- **보관**: IndexedDB에 저장. 앱을 껐다 켜도 남는다
- **백그라운드 복귀**: 다른 앱에 다녀오면 카메라를 다시 켠다
- **PWA·오프라인**: 홈 화면 설치. OpenCV.js(약 10MB)는 처음 쓸 때 받아 캐시해서, 그 뒤로는 비행기 모드에서도 인식·보정·PDF가 된다
- **실험 페이지 `/lab.html`**: 카메라 실제 해상도, OpenCV.js 로드 시간, 사각형 찾기·원근 보정 속도, 겹쳐 찍기(Worker) 시간, 실시간 인식 미리보기

아직 없는 것(시제품 범위 밖): 글자 인식(OCR), 손가락 지우기, 계정·클라우드.

## 실행

```sh
npm install          # OpenCV.js를 public/wasm/에 복사한다
npm run dev          # 개발 서버 (http://localhost:5173)
npm run build && npm run preview   # 빌드본 (http://localhost:4173), 서비스 워커·오프라인 확인용
npm test             # 데스크톱 Chromium 가상 카메라로 확인
```

## iPhone에서 열어 보기

카메라는 **HTTPS**(또는 localhost)에서만 켜진다. 같은 와이파이라도 `http://192.168.x.x:5173`으로 열면 화면은 뜨지만 카메라가 안 켜진다.
그래서 Cloudflare 임시 터널로 HTTPS 주소를 만든다(계정 필요 없음).

```sh
brew install cloudflared   # 처음 한 번

# 터미널 1: 빌드본 서버 (서비스 워커·오프라인까지 확인할 때)
npm run build && npm run preview -- --port 4173
# 또는 개발 서버 (코드 고치며 볼 때)
npm run dev -- --port 5173

# 터미널 2: 터널 (포트를 위 서버와 맞춘다)
cloudflared tunnel --url http://localhost:4173
```

터널이 출력하는 `https://xxxx.trycloudflare.com` 주소를 iPhone Safari에서 연다.

- 실험 페이지: `https://xxxx.trycloudflare.com/lab.html`
- 홈 화면 설치: Safari 공유 버튼 → "홈 화면에 추가"
- 주의: 임시 터널 주소는 터널을 다시 띄울 때마다 바뀐다. 홈 화면 앱은 설치한 주소에 묶이므로, 주소가 바뀌면 다시 설치해야 한다. 같은 주소로 열면 카메라 권한도 다시 묻지 않는다.
- `vite.config.ts`에서 `.trycloudflare.com` 호스트를 dev/preview 둘 다 허용해 두었다.

## 구조

| 파일 | 하는 일 |
| --- | --- |
| `src/App.tsx` | 카메라 화면, 셔터·자동 촬영, 사진 불러오기, 썸네일 줄, 페이지 보기·순서, PDF 시트 |
| `src/camera/useCamera.ts` | 카메라 켜기·복귀 시 재시작 (izi-filter에서 가져와 후면 전용으로 줄임) |
| `src/camera/grab.ts` | 비디오에서 원본 해상도 프레임 여러 장 받기 |
| `src/scan/worker.ts` | Worker: 실시간 인식, 겹쳐 찍기 정렬, 원근 보정, 필터, JPEG 인코딩 |
| `src/scan/client.ts` | 화면 쪽에서 Worker 부르기 |
| `src/scan/opencv.ts` | OpenCV.js 지연 로드 (화면·Worker 공용) |
| `src/scan/detect.ts` | 문서 사각형 찾기(책은 느슨하게), 종이 비율 추정, 원근 보정, 책등 찾기·두 쪽 나누기 |
| `src/scan/dewarp.ts` | 휜 페이지 펴기 (page-dewarp 포팅) |
| `src/scan/enhance.ts` | 선명·흑백 필터 |
| `src/scan/useLiveQuad.ts` | 카메라 화면 실시간 사각형 |
| `src/scan/useAutoCapture.ts` | 자동 촬영 판단(멈춤 1초, 화면이 크게 바뀌어야 다음 장) |
| `src/components/Editor.tsx` | 모서리 맞추기 화면(확대경, 필터 선택) |
| `src/pdf.ts` | PDF 만들기 (pdf-lib, 필요할 때 불러옴) |
| `src/utils/share.ts` | 공유 시트 / 기기에 저장 |
| `src/store.ts` | IndexedDB 페이지 보관 |
| `src/lab/lab.ts` | 실험 페이지 |
| `tests/smoke.spec.ts` | 촬영·보관·삭제, 모서리 끌기, A4 비율, 그림자 제거·흑백, 다시 보정, 순서 바꾸기, PDF, 여러 장 불러오기, 겹쳐 찍기 정렬, 오프라인 인식, 책 두 쪽 나누기·펴기·실패 표시 |
| `tests/live.spec.ts` | 문서를 비추는 가상 카메라: 실시간 사각형, 자동 촬영 한 번만, 겹쳐 찍기 |
| `tests/live-book.spec.ts` | 책장을 넘기는 가상 카메라: 넘길 때마다 두 쪽씩 자동 촬영 |
| `tests/dewarp.spec.ts` | 휜 페이지 펴기 평가 (전후 비교 이미지는 `DEWARP_OUT`) |
| `tests/fixtures/` | 핀홀 카메라로 투영해 만든 A4 문서 사진과 영상, 합성 펼친 책 2장과 책장 넘김 영상 (`scripts/make-book-samples.py`) |
