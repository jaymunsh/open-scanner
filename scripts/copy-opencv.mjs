// OpenCV.js(약 10MB)는 번들하지 않고 public/wasm에 복사해 필요할 때만 <script>로 불러온다.
import { copyFileSync, mkdirSync } from 'node:fs';
mkdirSync('public/wasm', { recursive: true });
copyFileSync('node_modules/@techstark/opencv-js/dist/opencv.js', 'public/wasm/opencv.js');
