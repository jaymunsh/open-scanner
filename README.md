# Open Scanner

카메라로 문서·책을 찍어 반듯하게 펴고 PDF로 만드는 iPhone용 PWA 시제품.
계획과 마일스톤은 [docs/PLAN.md](docs/PLAN.md).

## 지금 되는 것 (M0 + M1)

- **카메라 화면**: 후면 카메라를 고해상도로 켜고, 셔터로 원본 해상도 그대로 저장
- **사진 불러오기**: 앨범/파일에서 이미지 여러 장 추가 (카메라 없는 데스크톱 확인용)
- **썸네일 줄**: 찍은 페이지가 아래에 쌓이고, 누르면 크게 보기·삭제
- **보관**: IndexedDB에 저장. 앱을 껐다 켜도 남는다
- **백그라운드 복귀**: 다른 앱에 다녀오면 카메라를 다시 켠다
- **PWA**: 홈 화면 설치, 오프라인 실행 (빌드본 기준)
- **실험 페이지 `/lab.html`**: 카메라 실제 해상도, OpenCV.js 로드 시간, 문서 사각형 찾기·원근 보정 속도, 실시간 인식 미리보기

아직 없는 것: 메인 화면의 실시간 사각형 표시·모서리 보정·필터(M2), 자동 촬영·PDF(M3), 책 모드(M4).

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
| `src/App.tsx` | 카메라 화면, 셔터, 사진 불러오기, 썸네일 줄, 페이지 보기 |
| `src/camera/useCamera.ts` | 카메라 켜기·복귀 시 재시작 (izi-filter에서 가져와 후면 전용으로 줄임) |
| `src/store.ts` | IndexedDB 페이지 보관 |
| `src/scan/opencv.ts` | OpenCV.js 지연 로드 |
| `src/scan/detect.ts` | 문서 사각형 찾기, 원근 보정 |
| `src/lab/lab.ts` | M0 실험 페이지 |
| `tests/smoke.spec.ts` | 촬영·보관·삭제, 샘플 문서 모서리 인식, 오프라인 실행 확인 |
