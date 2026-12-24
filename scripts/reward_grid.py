def reward_grid(ocr, image_path):
    from __main__ import run
    from PIL import Image
    import numpy as np
    with Image.open(image_path) as im:
        w, h = im.size
        scale = min(w / 2560, h / 1440)
        pitch = 324 * scale
        y = round(h / 2 - 82 * scale)
        strip = np.array(im.crop((0, y-round(10*scale), w, y+round(10*scale))).convert("RGB"), dtype=float)
    def bar(x):
        line = strip[:, round(x-pitch*.43):round(x-pitch*.11)]
        a = line.mean(axis=(1,2))
        return min(a[0],a[-1]) - a.min() > 20
    for count in (4, 3, 2, 1):
        first = w/2 - pitch*(count-1)/2
        if not all(bar(first+i*pitch) for i in range(count)):
            continue
        lines = []
        for i in range(count):
            x = first + i*pitch
            def contrast(pixels):
                lum = pixels.min(axis=2).astype(float)
                gray = np.clip((lum - 145)*2.6, 0, 255).astype(np.uint8)
                return ocr(np.repeat(gray[:,:,None],3,axis=2))
            result = run(contrast, image_path, dict(left=x-pitch*.49, right=x+pitch*.49,
                         top=y-92*scale, bottom=y-19*scale))
            # Align split title fragments on one baseline before the server sorts them.
            rows = []
            for fragment in sorted(result['lines'], key=lambda f: f['top']):
                if not rows or fragment['top'] - rows[-1][0]['top'] > 12 * scale:
                    rows.append([])
                rows[-1].append(fragment)
            for row in rows:
                for fragment in row:
                    fragment['top'] = row[0]['top']
                parts = sorted(row, key=lambda f: f['left'])
                if len(parts) == 2 and parts[0]['text'].strip().lower() == 'forma' and parts[1]['text'].strip().lstrip('I|') == '蓝图':
                    parts[1]['text'] = '蓝图'
            for line in result['lines']:
                line['variant'] = 0
                lines.append(line)
        if lines:
            return dict(success=True, grid=dict(first=first, pitch=pitch, count=count), lines=lines)
    return dict(success=False, reason='no card grid')
