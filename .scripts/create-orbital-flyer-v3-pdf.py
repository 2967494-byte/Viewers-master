from pathlib import Path
from reportlab.pdfgen import canvas
from reportlab.lib.utils import ImageReader
from reportlab.lib.units import mm
from pypdf import PdfReader
import pypdfium2 as pdfium
from PIL import Image

root = Path(__file__).resolve().parent.parent
source = root / 'output/imagegen/orbital-flyer-v3.png'
out = root / 'output/pdf/orbital-launch-v3'
out.mkdir(parents=True, exist_ok=True)
iw, ih = Image.open(source).size
for name, w, h in [('A4', 210, 297), ('A5', 148, 210)]:
    size = (w * mm, h * mm)
    target = out / f'orbital-flyer-v3-{name}.pdf'
    c = canvas.Canvas(str(target), pagesize=size, pageCompression=1)
    c.setTitle(f'ORBITAL 3D - November 2026 - {name}')
    c.setAuthor('ORBITAL 3D')
    c.setFillColorRGB(0.055, 0.005, 0.10)
    c.rect(0, 0, *size, fill=1, stroke=0)
    scale = min(size[0] / iw, size[1] / ih)
    dw, dh = iw * scale, ih * scale
    c.drawImage(ImageReader(str(source)), (size[0]-dw)/2, (size[1]-dh)/2, width=dw, height=dh)
    c.showPage()
    c.save()
    page = PdfReader(target).pages
    assert len(page) == 1
    assert abs(float(page[0].mediabox.width)-size[0]) < 0.01
    assert abs(float(page[0].mediabox.height)-size[1]) < 0.01
    pdf = pdfium.PdfDocument(str(target))
    pdf[0].render(scale=1.5).to_pil().save(out / f'preview-{name}.png')
    pdf.close()
    print(f'{name}: {w} x {h} mm, {iw / (dw / 72):.1f} effective dpi; {target}')
(out / 'print-notes.txt').write_text(
    f'Исходный макет: {iw} x {ih} px, RGB. PDF содержит растровое изображение.\n'
    'A4: 210 x 297 мм. A5: 148 x 210 мм. Одна страница, книжная ориентация.\n'
    'Печатать в фактическом размере (100%). Для печати до края нужна печать без полей.\n'
    'Рекомендуемый размер: A5. Вылеты, метки реза и CMYK-профиль не добавлены.\n'
    'Для тиражной типографии согласуйте требования к разрешению и вылетам.\n', encoding='utf-8')
