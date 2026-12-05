"""Local-only anonymous detection, conservative short tracks and privacy masking."""
import hashlib
import io
import json
import math
from functools import lru_cache
from pathlib import Path
from threading import Lock

from PIL import Image, ImageDraw

from .config import settings
from .media import MediaError, Storage, jpeg, masked_image, prepare_asset

PRIVACY_METHOD = 'local-yolox-yunet-rapidocr-1.2'
_face_detector_lock = Lock()


def rect(x, y, w, h):
    x, y = max(0.0, float(x)), max(0.0, float(y))
    return {'x': min(x, 1), 'y': min(y, 1),
            'width': max(0.0, min(float(w), 1-x)),
            'height': max(0.0, min(float(h), 1-y))}


def intersection(a, b):
    width = max(0, min(a['x']+a['width'], b['x']+b['width'])-max(a['x'], b['x']))
    height = max(0, min(a['y']+a['height'], b['y']+b['height'])-max(a['y'], b['y']))
    area = width*height
    return area / max(1e-9, a['width']*a['height']+b['width']*b['height']-area)


def head_mask(box, image_width, image_height):
    # A waist-up person box may have a head occupying over half its height.
    # Base the fallback on pixel width as well as box height; a fixed 38% missed profiles.
    head_height=max(box['height']*.40,box['width']*image_width/image_height*1.15)
    return rect(box['x']-box['width']*.12,box['y']-box['height']*.04,
                box['width']*1.24,min(box['height']*1.05,head_height+box['height']*.04))


def person_head_mask(box, faces, width, height):
    fallback = head_mask(box, width, height)
    # A confident face in the upper part of this person box lets us keep the
    # space below the head visible. Keep full head width and fallback on ambiguity.
    candidates = [face for face in faces
                  if box['x'] <= face['x'] + face['width'] / 2 <= box['x'] + box['width']
                  and box['y'] <= face['y'] + face['height'] / 2 <= box['y'] + .55 * box['height']
                  and face['width'] >= .25 * box['width']]
    if len(candidates) != 1:
        return fallback
    face = candidates[0]
    bottom = face['y'] + 1.12 * face['height']
    return {**fallback, 'height': min(fallback['height'], bottom - fallback['y'])}


def visible_fraction(masks):
    # Measure union coverage, not summed overlapping face/OCR rectangles.
    cells=set()
    for mask in masks:
        x0=max(0,int(mask['x']*64));y0=max(0,int(mask['y']*64))
        x1=min(64,math.ceil((mask['x']+mask['width'])*64))
        y1=min(64,math.ceil((mask['y']+mask['height'])*64))
        cells.update((x,y) for x in range(x0,x1) for y in range(y0,y1))
    return round(1-len(cells)/4096,4)


@lru_cache(maxsize=1)
def engines():
    try:
        import cv2
        import numpy as np
        from rapidocr import RapidOCR
        import rapidocr
        manifest = json.loads((Path(__file__).parents[1] / 'vision-models.json').read_text())
        paths = {}
        for entry in manifest['models']:
            path = settings().vision_models_path / entry['filename']
            if not path.exists() or hashlib.sha256(path.read_bytes()).hexdigest() != entry['sha256']:
                raise MediaError('本地画面处理模型尚未安装或校验未通过，请运行安装程序后重试')
            paths[entry['name']] = str(path)
        package = Path(rapidocr.__file__).parent
        lock = json.loads((Path(__file__).parents[1] / 'ocr-models.lock.json').read_text())
        for name, expected in lock.items():
            if hashlib.sha256((package/name).read_bytes()).hexdigest() != expected:
                raise MediaError('本地文字处理模型校验未通过')
        detector = cv2.dnn.readNet(paths['yolox'])
        detector.setPreferableBackend(cv2.dnn.DNN_BACKEND_OPENCV)
        detector.setPreferableTarget(cv2.dnn.DNN_TARGET_CPU)
        face = cv2.FaceDetectorYN.create(paths['yunet'], '', (320,320), 0.5, 0.3, 5000)
        from .reporting import font_path
        ocr = RapidOCR(params={'EngineConfig.onnxruntime.intra_op_num_threads': 2, 'Global.font_path': font_path()})
        cv2.setNumThreads(2)
        return detector, face, ocr
    except MediaError:
        raise
    except Exception as error:
        raise MediaError('本地画面去标识服务尚未就绪，材料已保留，请安装或修复后重试') from error


def detect_faces(bgr):
    detector = engines()[1]
    height, width = bgr.shape[:2]
    with _face_detector_lock:
        detector.setInputSize((width, height))
        _, faces = detector.detect(bgr)
    return faces if faces is not None else ()


def face_regions(image):
    import cv2
    import numpy as np

    image = image.convert('RGB')
    image.thumbnail((1280, 1280))
    width, height = image.size
    bgr = cv2.cvtColor(np.asarray(image), cv2.COLOR_RGB2BGR)
    return [rect(x/width, y/height, w/width, h/height)
            for x, y, w, h, *rest in detect_faces(bgr) if min(w, h) >= 24 and rest[-1] >= .85]


def detect(image):
    import cv2
    import numpy as np
    detector, _, ocr = engines()
    rgb = np.asarray(image.convert('RGB'))
    height, width = rgb.shape[:2]
    ratio = min(640/height, 640/width)
    padded = np.full((640,640,3),114,dtype=np.float32)
    resized = cv2.resize(rgb,(int(width*ratio),int(height*ratio))).astype(np.float32)
    padded[:resized.shape[0],:resized.shape[1]] = resized
    detector.setInput(padded.transpose(2,0,1)[None])
    values = detector.forward()[0].copy()
    grids, strides = [], []
    for stride in (8,16,32):
        yy, xx = np.meshgrid(np.arange(640//stride),np.arange(640//stride),indexing='ij')
        grids.append(np.stack((xx,yy),axis=2).reshape(-1,2))
        strides.append(np.full((len(grids[-1]),1),stride))
    stride_values = np.concatenate(strides)
    values[:,:2] = (values[:,:2]+np.concatenate(grids))*stride_values
    values[:,2:4] = np.exp(values[:,2:4])*stride_values
    scores = values[:,4]*values[:,5]
    positions = np.flatnonzero((scores>=0.3) & (values[:,5:].argmax(axis=1)==0))
    boxes=[]; weights=[]
    for i in positions:
        cx,cy,w,h = values[i,:4]/ratio
        boxes.append([float(cx-w/2),float(cy-h/2),float(w),float(h)])
        weights.append(float(scores[i]))
    keep = cv2.dnn.NMSBoxes(boxes,weights,0.3,0.45)
    people=[rect(boxes[int(i)][0]/width,boxes[int(i)][1]/height,
                 boxes[int(i)][2]/width,boxes[int(i)][3]/height) for i in np.asarray(keep).flatten()]
    masks=[]
    confident_faces=[]
    bgr = cv2.cvtColor(rgb,cv2.COLOR_RGB2BGR)
    for x,y,w,h,*rest in detect_faces(bgr):
        mask = rect((x-w*.25)/width,(y-h*.25)/height,w*1.5/width,h*1.5/height)
        masks.append(mask)
        if rest[-1] >= .80:
            confident_faces.append(mask)
    # Also hide the head region of every detected person, including profiles/backs.
    for box in people:
        masks.append(person_head_mask(box,confident_faces,width,height))
    result=ocr(bgr)
    if result.boxes is not None:
        for polygon in result.boxes:
            pts=np.asarray(polygon)
            x,y=pts.min(axis=0); xmax,ymax=pts.max(axis=0)
            masks.append(rect((x-4)/width,(y-4)/height,(xmax-x+8)/width,(ymax-y+8)/height))
    return people,masks


def torso_signature(image, box):
    import numpy as np
    w,h=image.size
    crop=image.crop((int(box['x']*w),int((box['y']+box['height']*.38)*h),
                     int((box['x']+box['width'])*w),int((box['y']+box['height']*.85)*h)))
    if not crop.width or not crop.height: return np.zeros(24)
    pixels=np.asarray(crop.resize((24,24)))
    signature=np.concatenate([np.histogram(pixels[:,:,i],bins=8,range=(0,256))[0] for i in range(3)])
    return signature/max(1,np.linalg.norm(signature))


def label_safe_frame(frame, people):
    storage=Storage()
    content=masked_image(storage.read(frame['raw_key']),frame['masks'])
    storage.put(frame['safe_key'], labelled_image(content, people),'image/jpeg')


def labelled_image(content, people):
    if not people:
        return content
    image=Image.open(io.BytesIO(content)).convert('RGB')
    draw=ImageDraw.Draw(image)
    for person,box in people:
        x,y=int(box['x']*image.width),int(box['y']*image.height)
        right=int((box['x']+box['width'])*image.width)
        bottom=int((box['y']+box['height'])*image.height)
        draw.rectangle((x,y,right,bottom),outline='#218568',width=3)
        label=person['id'].split('-')[-1]
        draw.rectangle((x,y,min(image.width,x+55),y+21),fill='#174c3c')
        draw.text((x+3,y+3),label,fill='white')
    return jpeg(image)


def prepare(media):
    import numpy as np
    # Validate all local privacy tools before decoding a photo/video or contacting a model.
    if media.kind in {'image','video'}: engines()
    if media.kind == 'audio' and not settings().local_asr_enabled:
        raise MediaError('本地语音转写尚未启用，录音已保留；可开启语音服务后重试，或补充文字观察')
    frames,transcript=prepare_asset(media,max_frames=24,interval=3)
    people=[]; previous=[]; serial=0
    storage=Storage()
    for index,frame in enumerate(frames):
        image=Image.open(io.BytesIO(storage.read(frame['raw_key']))).convert('RGB')
        detections,masks=detect(image)
        frame['masks']=masks
        frame['visible_fraction']=visible_fraction(masks)
        frame['analysis_usable']=frame['visible_fraction']>=.04
        frame['privacy_method']=PRIVACY_METHOD
        current=[]; used=set(); marks=[]
        for box in sorted(detections,key=lambda b:b['x']):
            signature=torso_signature(image,box)
            candidates=[]
            for candidate,old_box,old_sig in previous:
                overlap=intersection(box,old_box)
                similarity=float(np.dot(signature,old_sig))
                if overlap>=.35 and similarity>=.88 and candidate['id'] not in used:
                    candidates.append((overlap*.6+similarity*.4,candidate))
            candidates.sort(key=lambda pair:pair[0],reverse=True)
            # Similar matches are split rather than silently swapping two children's identities.
            if candidates and (len(candidates)==1 or candidates[0][0]-candidates[1][0]>.13):
                person=candidates[0][1]
            else:
                serial+=1
                person={'id':f'{media.id}-P{serial}','child_id':None,'boxes':[],
                        'ambiguous':bool(candidates),'manual':False}
                people.append(person)
            used.add(person['id'])
            person['boxes'].append({'frame':index,'box':box})
            current.append((person,box,signature)); marks.append((person,box))
        previous=current
        label_safe_frame(frame,marks)
    for segment in transcript:
        segment.update(origin='machine',speaker='未确定',confirmed=False)
    return frames,transcript,people
