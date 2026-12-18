"""Generate artificial software-test inputs, never real product labels."""
from pathlib import Path
import cv2
import numpy as np
from PIL import Image


def main():
    root = Path(__file__).resolve().parents[1] / 'tests/fixtures'
    root.mkdir(exist_ok=True)
    base = np.full((600, 1000, 3), 210, np.uint8)
    for y, text in [(100,'SYNTHETIC TEST ONLY'),(200,'Product Name: TEST SAMPLE'),(300,'Waiting Period: 14 days')]:
        cv2.putText(base,text,(30,y),cv2.FONT_HERSHEY_SIMPLEX,1.3,(0,0,0),3)
    for name,img in [('clean',base),('blurred',cv2.GaussianBlur(base,(51,51),0)),('dark',(base*0.1).astype(np.uint8)),('empty',np.full_like(base,255))]:
        assert cv2.imwrite(str(root/f'synthetic_{name}.png'),img)
    im=Image.fromarray(base); exif=im.getexif(); exif[274]=6
    im.save(root/'synthetic_rotated.png',exif=exif.tobytes())
    other=np.full_like(base,255)
    cv2.putText(other,'SYNTHETIC LIBRARY CARD',(30,200),cv2.FONT_HERSHEY_SIMPLEX,1.3,(0,0,0),3)
    assert cv2.imwrite(str(root/'synthetic_non_agricultural.png'),other)
    for side, days in [('front',14),('back',21)]:
        conflict=base.copy()
        conflict[240:350]=210
        cv2.putText(conflict,f'Waiting Period: {days} days',(30,300),cv2.FONT_HERSHEY_SIMPLEX,1.3,(0,0,0),3)
        assert cv2.imwrite(str(root/f'synthetic_conflict_{side}.png'),conflict)
    (root/'synthetic_corrupt.png').write_bytes(b'SYNTHETIC INVALID IMAGE')
    (root/'synthetic_zero_bytes.png').write_bytes(b'')

if __name__=='__main__': main()
