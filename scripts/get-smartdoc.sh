#!/bin/sh
# 모서리 인식 평가용 SmartDoc 2015 Challenge 1 프레임(약 1GB, CC BY 4.0)을 받는다. 저장소에는 넣지 않는다.
# 출처: Burie et al., "ICDAR2015 Competition on Smartphone Document Capture and OCR (SmartDoc)", ICDAR 2015.
#       https://github.com/jchazalon/smartdoc15-ch1-dataset (v2.0.0)
# 쓰기: sh scripts/get-smartdoc.sh ~/data/smartdoc && SMARTDOC=~/data/smartdoc npx playwright test detect-eval
set -e
DIR=${1:-./smartdoc}
mkdir -p "$DIR"
curl -L -o "$DIR/frames.tar.gz" https://github.com/jchazalon/smartdoc15-ch1-dataset/releases/download/v2.0.0/frames.tar.gz
tar xzf "$DIR/frames.tar.gz" -C "$DIR"
rm "$DIR/frames.tar.gz"
echo "받음: $DIR (metadata.csv.gz에 모서리 정답)"
