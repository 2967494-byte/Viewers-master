from pathlib import Path
from shutil import copy2
from reportlab.pdfgen import canvas
from reportlab.lib.pagesizes import A4, A5
from reportlab.lib.utils import ImageReader
from pypdf import PdfReader
import pypdfium2 as pdfium

root = Path(__file__).resolve().parent.parent
out = root / 'output/pdf/orbital-launch-20261123-v2'
out.mkdir(parents=True, exist_ok=True)
source = Path('C:/Users/Matvey/.codex/generated_images/01a15ef6-2c7a-7c50-85db-0365709b34dc/exec-42c64aa7-b68e-4cdf-afab-cee9f28ac248.png')
art = out / 'orbital-flyer.png'
assert not art.exists(), 'Use a new version folder to preserve prior deliverables'
copy2(source, art)
for name, size in [('A4', A4), ('A5', A5)]:
    target = out / f'orbital-flyer-{name}.pdf'
    c = canvas.Canvas(str(target), pagesize=size, pageCompression=1)
    c.setTitle(f'ORBITAL 3D — Ноябрь 2026 — {name}')
    c.setAuthor('ORBITAL 3D')
    c.drawImage(ImageReader(str(art)), 0, 0, width=size[0], height=size[1])
    c.showPage()
    c.save()
    reader = PdfReader(str(target))
    assert len(reader.pages) == 1
    assert abs(float(reader.pages[0].mediabox.width)-size[0]) < .01
    assert abs(float(reader.pages[0].mediabox.height)-size[1]) < .01
    pdf = pdfium.PdfDocument(str(target))
    pdf[0].render(scale=1.5).to_pil().save(out / f'preview-{name}.png')
    pdf.close()
    print(target)
(out/'print-notes.txt').write_text('ORBITAL 3D. Листовка запуска, ноябрь 2026.\nA4: 210 × 297 мм. A5: 148 × 210 мм. Книжная ориентация.\nПечать: фактический размер, без автоматического добавления полей.\nИсходный PNG: 1054 × 1492 px, RGB. PDF содержит растровый макет;\nэффективное разрешение около 127 dpi для A4 и 181 dpi для A5.\nВылеты и цветовой профиль типографии в эти файлы не добавлены.\nТелефон: 528-20-28.\nМакет создан встроенным image_gen по приложенным референсам.\n', encoding='utf-8')

