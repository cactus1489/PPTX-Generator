// Fabric.js 초기화
const canvas = new fabric.Canvas('canvas', { 
    preserveObjectStacking: true, // 요소가 선택될 때 자동으로 맨 위로 올라오지 않게 설정
    backgroundColor: '#ffffff'
});

// 실행 취소 / 다시 실행 관련 히스토리 스택
let history = [];
let historyIndex = -1;
let isHistoryAction = false;

// DOM 요소
const loader = document.getElementById('loader');
const propPanel = document.getElementById('prop-tools');
const noSelMsg = document.getElementById('no-selection');
const colorPicker = document.getElementById('prop-color');
const fontSizeInput = document.getElementById('prop-fontsize');
const textOnlyProps = document.querySelectorAll('.text-only');

// 초기 상태 저장
saveHistory();

// 캔버스 이벤트 리스너 바인딩
canvas.on('object:modified', saveHistory);
canvas.on('object:added', () => { if(!isHistoryAction) saveHistory(); });
canvas.on('object:removed', () => { if(!isHistoryAction) saveHistory(); });
canvas.on('selection:created', updateProps);
canvas.on('selection:updated', updateProps);
canvas.on('selection:cleared', clearProps);

// [핵심 1] 이미지 업로드 및 OCR 파싱
document.getElementById('image-upload').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if(!file) return;

    loader.classList.remove('hidden'); // 로딩 표시
    const formData = new FormData();
    formData.append('file', file);

    try {
        const res = await fetch('/api/upload', {
            method: 'POST',
            body: formData
        });
        
        if (!res.ok) throw new Error("분석에 실패했습니다.");
        const data = await res.json();
        
        // 캔버스 크기 지정
        canvas.clear();
        canvas.setWidth(data.width);
        canvas.setHeight(data.height);
        
        // [핵심 2] 원본 이미지를 배경으로 설정
        fabric.Image.fromURL(data.original_url, (img) => {
            canvas.setBackgroundImage(img, canvas.renderAll.bind(canvas));
            
            // [핵심 3] 검출된 텍스트의 배경색을 지우는 가림막(Rectangle)을 개별 조작 가능하게 추가!
            if (data.rects) {
                data.rects.forEach(r => {
                    const rectObj = new fabric.Rect({
                        left: r.left,
                        top: r.top,
                        width: r.width,
                        height: r.height,
                        fill: r.fill,
                        selectable: true,
                        rx: 4, ry: 4
                    });
                    canvas.add(rectObj);
                });
            }

            // [핵심 4] 검출된 OCR 텍스트를 absolute 위치에 편집 가능한 IText로 추가
            data.texts.forEach(item => {
                const textObj = new fabric.IText(item.text, {
                    left: item.x,
                    top: item.y,
                    fontSize: item.fontSize,
                    fill: item.fill,
                    fontFamily: 'Outfit',
                    width: item.width,
                    selectable: true
                });
                canvas.add(textObj);
            });
            
            // 새 슬라이드를 켰으니 히스토리 초기화
            history = []; 
            historyIndex = -1;
            saveHistory();
            
            loader.classList.add('hidden');
        });

    } catch(err) {
        console.error(err);
        alert('업로드 및 분석 실패');
        loader.classList.add('hidden');
    }
    
    // input value 초기화 (같은 파일 다시 올릴 때 대비)
    e.target.value = '';
});

// [도구] 요소 추가
document.getElementById('tool-text').onclick = () => {
    const text = new fabric.IText('텍스트 입력', { 
        left: canvas.width / 2 - 50, 
        top: canvas.height / 2, 
        fontSize: 40, 
        fill: '#000000', 
        fontFamily: 'Outfit',
        selectable: true
    });
    canvas.add(text);
    canvas.setActiveObject(text);
    canvas.renderAll();
};

document.getElementById('tool-rect').onclick = () => {
    const rect = new fabric.Rect({ 
        left: canvas.width / 2 - 50, 
        top: canvas.height / 2 - 50, 
        fill: '#4facfe', 
        width: 100, 
        height: 100,
        rx: 10, ry: 10,
        selectable: true
    });
    canvas.add(rect);
    canvas.setActiveObject(rect);
    canvas.renderAll();
};

document.getElementById('tool-circle').onclick = () => {
    const circle = new fabric.Circle({ 
        left: canvas.width / 2 - 50, 
        top: canvas.height / 2 - 50, 
        fill: '#f5576c', 
        radius: 60,
        selectable: true
    });
    canvas.add(circle);
    canvas.setActiveObject(circle);
    canvas.renderAll();
};

// [배경 제어]
document.getElementById('btn-remove-bg').onclick = () => {
    canvas.setBackgroundImage(null, canvas.renderAll.bind(canvas));
    saveHistory();
};

// [속성 수정 패널 관련]
function updateProps() {
    const obj = canvas.getActiveObject();
    if(!obj) return clearProps();

    noSelMsg.classList.add('hidden');
    propPanel.classList.remove('hidden');

    colorPicker.value = obj.fill || '#000000';
    
    if(obj.type === 'i-text') {
        textOnlyProps.forEach(el => el.classList.remove('hidden'));
        fontSizeInput.value = obj.fontSize;
    } else {
        textOnlyProps.forEach(el => el.classList.add('hidden'));
    }
}

function clearProps() {
    noSelMsg.classList.remove('hidden');
    propPanel.classList.add('hidden');
}

// 색상 변경
colorPicker.onchange = (e) => {
    const obj = canvas.getActiveObject();
    if(obj) { 
        obj.set('fill', e.target.value); 
        canvas.renderAll(); 
        saveHistory(); 
    }
};

// 폰트 크기 변경
fontSizeInput.onchange = (e) => {
    let val = parseInt(e.target.value);
    if(val < 10) val = 10;
    
    const obj = canvas.getActiveObject();
    if(obj && obj.type === 'i-text') { 
        obj.set('fontSize', val); 
        canvas.renderAll(); 
        saveHistory(); 
    }
};

// 요소 삭제
document.getElementById('btn-delete').onclick = () => {
    const obj = [...canvas.getActiveObjects()]; // 다중 선택된 것도 
    if(obj.length > 0) {
        obj.forEach(o => canvas.remove(o));
        canvas.discardActiveObject();
        clearProps(); 
    }
};

// [핵심 4] Undo / Redo 기능 구현
function saveHistory() {
    if(isHistoryAction) return;
    const json = JSON.stringify(canvas);
    if(history[historyIndex] === json) return; // 변경점 없으면 무시
    
    // 새 액션 시 현재 인덱스 이후의 히스토리는 날림
    history = history.slice(0, historyIndex + 1);
    history.push(json);
    historyIndex++;
}

document.getElementById('btn-undo').onclick = () => {
    if(historyIndex > 0) {
        isHistoryAction = true;
        historyIndex--;
        canvas.loadFromJSON(history[historyIndex], () => {
            canvas.renderAll();
            isHistoryAction = false;
        });
    }
};

document.getElementById('btn-redo').onclick = () => {
    if(historyIndex < history.length - 1) {
        isHistoryAction = true;
        historyIndex++;
        canvas.loadFromJSON(history[historyIndex], () => {
            canvas.renderAll();
            isHistoryAction = false;
        });
    }
};

// 키보드 단축키 지원 (삭제, Undo, Redo)
window.addEventListener('keydown', (e) => {
    const obj = canvas.getActiveObject();
    if((e.key === 'Delete' || e.key === 'Backspace') && obj && !obj.isEditing) {
        document.getElementById('btn-delete').click();
    }
    // Ctrl + Z
    if(e.ctrlKey && e.key === 'z') { 
        e.preventDefault(); 
        document.getElementById('btn-undo').click(); 
    }
    // Ctrl + Y
    if(e.ctrlKey && e.key === 'y') { 
        e.preventDefault(); 
        document.getElementById('btn-redo').click(); 
    }
});

// [내보내기] 캔버스의 상태를 JSON으로 만들어 PPTX 생성 요청
document.getElementById('btn-export').onclick = async () => {
    loader.classList.remove('hidden');
    loader.querySelector('p').innerText = "PPTX를 생성 중입니다 (잠시만 기다려주세요)...";

    const bgImage = canvas.backgroundImage ? canvas.backgroundImage.getSrc() : "";
    const elements = canvas.getObjects().map(obj => {
        const bounding = obj.getBoundingRect(true, true);
        let fill = obj.fill || '#000000';
        
        if(obj.type === 'i-text' || obj.type === 'text') {
            return {
                type: 'text',
                text: obj.text,
                left: bounding.left, top: bounding.top,
                width: bounding.width, height: bounding.height,
                fontSize: obj.fontSize * obj.scaleY,
                fill: fill
            };
        } else if (obj.type === 'rect') {
            return {
                type: 'rect',
                left: bounding.left, top: bounding.top,
                width: bounding.width, height: bounding.height,
                fill: fill
            };
        } else if (obj.type === 'circle') {
            return {
                type: 'circle',
                left: bounding.left, top: bounding.top,
                width: bounding.width, height: bounding.height,
                fill: fill
            };
        }
    }).filter(e => e);

    const payload = {
        bg_image: bgImage,
        width: canvas.width || 800,
        height: canvas.height || 600,
        elements: elements
    };

    try {
        const res = await fetch('/api/export', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        
        if (!res.ok) throw new Error("PPTX 생성 실패");
        const data = await res.json();
        
        if (data.download_url) {
            const link = document.createElement('a');
            link.href = data.download_url;
            link.download = data.download_url.split('/').pop();
            document.body.appendChild(link);
            link.click();
            link.remove();
        }
    } catch(err) {
        console.error(err);
        alert('PPTX 내보내기 실패');
    }
    
    loader.classList.add('hidden');
    loader.querySelector('p').innerText = "이미지 분석 및 OCR 추출 중...";
};
