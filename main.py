import os
import uuid
import io
from fastapi import FastAPI, UploadFile, File, HTTPException
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from typing import List, Optional
from pptx import Presentation
from pptx.util import Pt
from pptx.enum.shapes import MSO_SHAPE
from pptx.dml.color import RGBColor
import uvicorn
import cv2
import numpy as np
import easyocr

app = FastAPI()

# Setup directories
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
UPLOAD_DIR = os.path.join(BASE_DIR, "uploads")
OUTPUT_DIR = os.path.join(BASE_DIR, "outputs")
STATIC_DIR = os.path.join(BASE_DIR, "static")

import shutil

for d in [UPLOAD_DIR, OUTPUT_DIR]:
    if os.path.exists(d):
        shutil.rmtree(d, ignore_errors=True)
    os.makedirs(d, exist_ok=True)
os.makedirs(STATIC_DIR, exist_ok=True)

app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")
app.mount("/uploads", StaticFiles(directory=UPLOAD_DIR), name="uploads")
app.mount("/outputs", StaticFiles(directory=OUTPUT_DIR), name="outputs")

# PPTX Export Models
class CanvasElement(BaseModel):
    type: str # text, rect, circle
    text: Optional[str] = None
    left: float
    top: float
    width: float
    height: float
    fill: str
    fontSize: Optional[float] = None

class ExportRequest(BaseModel):
    bg_image: str
    width: float
    height: float
    elements: List[CanvasElement]

def hex_to_rgb(hex_code):
    h = hex_code.lstrip('#')
    if len(h) != 6:
        return (0, 0, 0)
    return tuple(int(h[i:i+2], 16) for i in (0, 2, 4))

# Initialize EasyOCR reader
reader = easyocr.Reader(['ko', 'en'])

@app.get("/")
async def read_index():
    return FileResponse(os.path.join(STATIC_DIR, "index.html"))

@app.post("/api/upload")
async def process_image(file: UploadFile = File(...)):
    session_id = str(uuid.uuid4())
    ext = os.path.splitext(file.filename)[1]
    if not ext:
        ext = ".png"
    
    # Save original image
    orig_filename = f"{session_id}_orig{ext}"
    orig_path = os.path.join(UPLOAD_DIR, orig_filename)
    
    with open(orig_path, "wb") as f:
        f.write(await file.read())
        
    # Read image using OpenCV (support korean path by using fromfile)
    img_array = np.fromfile(orig_path, np.uint8)
    img = cv2.imdecode(img_array, cv2.IMREAD_COLOR)
    
    if img is None:
        raise HTTPException(status_code=400, detail="Invalid image or cannot be read")
        
    img_h, img_w = img.shape[:2]
    
    # Run OCR
    results = reader.readtext(img)
    texts = []
    rects = []
    
    for idx, (bbox, text, prob) in enumerate(results):
        tl, tr, br, bl = bbox
        x_min, y_min = max(0, int(tl[0])), max(0, int(tl[1]))
        x_max, y_max = min(img_w - 1, int(br[0])), min(img_h - 1, int(br[1]))
        
        # Calculate background color to erase text
        bg_region = img[max(0, y_min-5):y_min, x_min:x_max]
        if bg_region.size > 0:
            avg_color = np.average(np.average(bg_region, axis=0), axis=0)
        else:
            avg_color = [255, 255, 255] # fallback
            
        # Convert BGR to Hex representation
        hex_color = f"#{int(avg_color[2]):02x}{int(avg_color[1]):02x}{int(avg_color[0]):02x}"
                      
        # Luminance for text color (light vs dark)
        luminance = (avg_color[2]*0.299 + avg_color[1]*0.587 + avg_color[0]*0.114)
        text_color = "#000000" if luminance > 128 else "#ffffff"
        
        rects.append({
            "left": x_min,
            "top": y_min,
            "width": x_max - x_min,
            "height": y_max - y_min,
            "fill": hex_color
        })
        
        texts.append({
            "id": f"text_{idx}",
            "text": text,
            "x": x_min,
            "y": y_min,
            "width": x_max - x_min,
            "height": y_max - y_min,
            "fontSize": max(14, int((y_max - y_min) * 0.8)), # Approximate font size
            "fill": text_color
        })
    
    return JSONResponse({
        "original_url": f"/uploads/{orig_filename}",
        "width": img_w,
        "height": img_h,
        "texts": texts,
        "rects": rects
    })

@app.post("/api/export")
async def export_pptx(data: ExportRequest):
    prs = Presentation()
    prs.slide_width = Pt(data.width)
    prs.slide_height = Pt(data.height)
    
    slide = prs.slides.add_slide(prs.slide_layouts[6]) # blank layout
    
    # Background
    if data.bg_image:
        bg_filename = data.bg_image.split('/')[-1]
        bg_path = os.path.join(UPLOAD_DIR, bg_filename)
        if os.path.exists(bg_path):
            slide.shapes.add_picture(bg_path, 0, 0, width=Pt(data.width), height=Pt(data.height))
            
    for el in data.elements:
        x, y, w, h = Pt(el.left), Pt(el.top), Pt(el.width), Pt(el.height)
        
        if el.type == "text" or el.type == "i-text":
            textbox = slide.shapes.add_textbox(x, y, w, h)
            tf = textbox.text_frame
            tf.word_wrap = True
            p = tf.paragraphs[0]
            p.text = el.text if el.text else ""
            p.font.size = Pt(max(6, el.fontSize)) if el.fontSize else Pt(14)
            if el.fill and el.fill.startswith('#'):
                r, g, b = hex_to_rgb(el.fill)
                p.font.color.rgb = RGBColor(r, g, b)
                
        elif el.type == "rect":
            shape = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, x, y, w, h)
            shape.line.fill.background()
            shape.fill.solid()
            if el.fill and el.fill.startswith('#'):
                r, g, b = hex_to_rgb(el.fill)
                shape.fill.fore_color.rgb = RGBColor(r, g, b)
                
        elif el.type == "circle":
            shape = slide.shapes.add_shape(MSO_SHAPE.OVAL, x, y, w, h)
            shape.line.fill.background()
            shape.fill.solid()
            if el.fill and el.fill.startswith('#'):
                r, g, b = hex_to_rgb(el.fill)
                shape.fill.fore_color.rgb = RGBColor(r, g, b)
                
    out_filename = f"export_{uuid.uuid4().hex[:8]}.pptx"
    out_path = os.path.join(OUTPUT_DIR, out_filename)
    prs.save(out_path)
    
    return {"download_url": f"/outputs/{out_filename}"}

if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=8000)
