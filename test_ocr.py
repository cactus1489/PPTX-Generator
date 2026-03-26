"""
EasyOCR 텍스트 지우기 테스트
Usage: python test_ocr.py <image_path>
"""
import sys
import cv2
import numpy as np
import easyocr

if len(sys.argv) < 2:
    print("Usage: python test_ocr.py <image_path>")
    sys.exit(1)

image_path = sys.argv[1]
print(f"[1] 이미지 로딩: {image_path}")
img_array = np.fromfile(image_path, np.uint8)
img = cv2.imdecode(img_array, cv2.IMREAD_COLOR)
if img is None:
    print("이미지를 불러올 수 없습니다!")
    sys.exit(1)

print(f"[2] 이미지 크기: {img.shape}")

reader = easyocr.Reader(['ko', 'en'])
print("[3] OCR 실행 중...")
results = reader.readtext(img)
print(f"[3] 총 {len(results)}개의 텍스트 감지됨")
for (bbox, text, prob) in results:
    print(f"   - '{text}' (확률: {prob:.2f})")

img_clean = img.copy()
for (bbox, text, prob) in results:
    tl, tr, br, bl = bbox
    x_min, y_min = max(0, int(tl[0])), max(0, int(tl[1]))
    x_max, y_max = min(img.shape[1]-1, int(br[0])), min(img.shape[0]-1, int(br[1]))
    
    # 텍스트 박스 위쪽 8픽셀 배경색 샘플
    y_sample = max(0, y_min - 8)
    bg_row = img[y_sample:y_min, x_min:x_max]
    if bg_row.size > 0:
        avg_color = np.mean(bg_row.reshape(-1, 3), axis=0)
    else:
        pad = 5
        region = img[max(0,y_min-pad):min(img.shape[0],y_max+pad),
                     max(0,x_min-pad):min(img.shape[1],x_max+pad)]
        avg_color = np.mean(region.reshape(-1, 3), axis=0)
    
    fill_color = (int(avg_color[0]), int(avg_color[1]), int(avg_color[2]))
    cv2.rectangle(img_clean, (x_min, y_min), (x_max, y_max), fill_color, -1)

output_path = "image_change\\clean_debug.png"
cv2.imwrite(output_path, img_clean)
print(f"[4] 클린 이미지 저장: {output_path}")
print("-> 파일을 열어서 글자가 잘 지워졌는지 확인하세요.")
