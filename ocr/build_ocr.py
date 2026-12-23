"""Read the labelled slots of the 3840 x 2160 community guide, strictly as a draft."""
import json
import re
import sys
import unicodedata
from ocr import cv2, engine, np

photo = cv2.imdecode(np.frombuffer(sys.stdin.buffer.read(9_000_001), np.uint8), cv2.IMREAD_COLOR)
if photo is None or photo.shape[:2] != (2160, 3840):
    raise ValueError("unknown build layout")

regions = []
def add(group, x, y, width=102, height=14):
    regions.append((group, photo[y-height:y+height, x-width:x+width]))

for y in (1092, 1304):
    for x in (1102, 1320, 1538, 1755, 1972):
        if y == 1304 and x == 1102:
            continue
        for dy in (0, 25):
            add(("角色", x, y), x, y+dy)
for x in (2955, 3171, 3389, 3607):
    add(("同律", x, 1317), x, 1317, 96)
for label, wx, xs in [("近战武器", 1083, (1304, 1524, 1746, 1976)),
                      ("远程武器", 2282, (2502, 2720, 2940, 3168))]:
    add(("武器", label), wx, 1670)
    for y in (1670, 1881):
        for x in xs:
            for dy in (0, 25):
                add((label, x, y), x, y+dy, 99)
for y in (697, 924, 1151):
    add(("技能", y), 2298, y, 53, 17)

slots, weapons, skills = {}, [], []
for (key, _), (label, score) in zip(regions, engine.text_rec([img for _, img in regions])[0]):
    name = re.sub(r"\s", "", unicodedata.normalize("NFKC", label)).strip(":")
    if key[0] == "技能":
        level = re.search(r"LV\.?(10|[1-9])", name, re.I)
        skills.append(int(level[1]) if level and score > .70 else None)
    elif key[0] == "武器":
        if score > .87 and re.fullmatch(r"[\u3400-\u9fff·]{2,14}", name):
            weapons.append({"name": name, "category": key[1]})
    elif score > .73 and re.search(r"\+(10|5)", name):
        slots.setdefault(key, []).append(name)
print(json.dumps({"skills": skills, "weapons": weapons, "labels": [
    {"category": key[0], "choices": labels} for key, labels in slots.items()
]}, ensure_ascii=False))
