"""Recognize a few local game labels at a time. No full frames or credentials are stored."""
import base64
import json
import sys

import cv2
import numpy as np
from rapidocr_onnxruntime import RapidOCR

cv2.setNumThreads(1)
engine = RapidOCR(intra_op_num_threads=1, inter_op_num_threads=1, use_det=False, use_cls=False)


def read(images):
    if not isinstance(images, list) or not 1 <= len(images) <= 24:
        raise ValueError("unexpected number of labels")
    samples = []
    title = None
    color = []
    gear = []
    for raw in images:
        if len(raw) > 52000:
            raise ValueError("label too large")
        data = np.frombuffer(base64.b64decode(raw, validate=True), np.uint8)
        img = cv2.imdecode(data, cv2.IMREAD_COLOR)
        if img is None or img.shape[0] > 96 or img.shape[1] > 390:
            raise ValueError("unexpected label dimensions")
        # Use the same decoded pixels for the alternate tooltip reading.
        # The gold text on blue loses thin strokes at a single threshold.
        inset = None
        if len(images) == 2 and not samples and img.shape[0] == 25:
            title = img
        elif title is not None and img.shape[:2] == (19, title.shape[1] - 20) and title.shape[1] >= 67:
            inset = title[4:21, :title.shape[1] - 34]
            # Thresholding often merges the strokes of 鹫. Keep three color
            # views of the full name, separate from the original mask vote.
            for top, margin, interpolation in ((1, 27, cv2.INTER_CUBIC),
                                                (3, 7, cv2.INTER_LINEAR),
                                                (3, 27, cv2.INTER_CUBIC)):
                crop = title[top:24-top, :title.shape[1]-margin]
                color.append(255 - cv2.resize(crop, None, fx=3, fy=3, interpolation=interpolation))
        elif len(images) == 5 and not samples and img.shape[:2] == (25, 200):
            inset = img[2:23, :190]
        elif not samples and (len(images), *img.shape[:2]) in ((4, 31, 213), (7, 28, 214), (1, 29, 332)):
            # Decorative strokes above the title can turn 祭 into 察.
            # Keep the full width and vote separately from the first reads.
            top = {31: 6, 28: 5, 29: 3}[img.shape[0]]
            views = ((0, 150), (1, 145), (3, 165)) if img.shape[0] == 31 else ((0, 150), (1, 160), (3, 160))
            for offset, cutoff in views:
                crop = img[top+offset:25, :]
                high = cv2.resize(crop, None, fx=3, fy=3, interpolation=cv2.INTER_CUBIC)
                gray = cv2.cvtColor(high, cv2.COLOR_BGR2GRAY)
                mask = cv2.threshold(gray, cutoff, 255, cv2.THRESH_BINARY_INV)[1]
                gear.append(cv2.cvtColor(mask, cv2.COLOR_GRAY2BGR))
        if inset is not None:
            high = cv2.resize(inset, None, fx=3, fy=3, interpolation=cv2.INTER_CUBIC)
            gray = cv2.cvtColor(high, cv2.COLOR_BGR2GRAY)
            for cutoff in (120, 140, 160):
                mask = cv2.threshold(gray, cutoff, 255, cv2.THRESH_BINARY_INV)[1]
                samples.append(cv2.cvtColor(mask, cv2.COLOR_GRAY2BGR))
            continue
        # Tiny base-upgrade balances lose thin digits with cubic sharpening.
        base_cost = len(images) == 2 and img.shape[:2] == (13, 55)
        high = cv2.resize(img, None, fx=3, fy=3,
                          interpolation=cv2.INTER_LINEAR if base_cost else cv2.INTER_CUBIC)
        text = cv2.threshold(cv2.cvtColor(high, cv2.COLOR_BGR2GRAY), 135, 255, cv2.THRESH_BINARY_INV)[1]
        samples.extend([img, 255 - high, cv2.cvtColor(text, cv2.COLOR_GRAY2BGR)])
    results = engine.text_rec(samples + color + gear)[0]
    labels = [[s.strip(), round(float(p), 3)] for s, p in results]
    groups = [labels[i:i+3] for i in range(0, len(samples), 3)]
    if color:
        groups[1].extend(labels[len(samples):len(samples) + len(color)])
    if gear:
        groups[0].extend(labels[-len(gear):])
    return groups


if __name__ == "__main__":
    for line in sys.stdin:
        try:
            print(json.dumps({"labels": read(json.loads(line))}, ensure_ascii=False), flush=True)
        except Exception as exc:
            print(json.dumps({"error": type(exc).__name__}), flush=True)
