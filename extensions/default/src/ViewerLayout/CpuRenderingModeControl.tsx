import React, { useEffect, useRef, useState } from 'react';
import { switchViewerBackend } from '@ohif/core/src/constants/orbitalViewerBackend';

export default function CpuRenderingModeControl() {
  const [open, setOpen] = useState(false);
  const [budget, setBudget] = useState(() => {
    try { return Number(localStorage.getItem('orbital:web-cpu-budget-mib')) || 1536; } catch { return 1536; }
  });
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = e => { if (!root.current?.contains(e.target)) setOpen(false); };
    const escape = e => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', outside); document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape); };
  }, [open]);
  return <div className="dental-tool-group" ref={root}>
    <button className="dental-header-tool" aria-label="Режим графики: CPU" title="CPU · режим совместимости" aria-expanded={open} onClick={() => setOpen(v => !v)} style={{ fontSize: 12 }}>CPU</button>
    {open && <div className="dental-tool-menu" style={{ right: 0, left: 'auto', width: 310 }}>
      <p style={{ padding: 12 }}>Режим совместимости CPU. Срезы сохраняют исходное разрешение. На слабом компьютере перемещение может быть медленнее.</p>
      <button onClick={() => switchViewerBackend('gpu')}>Попробовать обычный режим</button>
      <label style={{ display: 'block', padding: 12 }}>Лимит исходных пикселей при следующем открытии
        <select aria-label="Лимит памяти CPU" value={budget} onChange={e => {
          const value = Number(e.target.value); setBudget(value);
          try { localStorage.setItem('orbital:web-cpu-budget-mib', String(value)); } catch {}
        }} style={{ display: 'block', background: '#202630', color: '#fff', padding: 6, marginTop: 8 }}>
          {[768, 1024, 1536, 2048, 3072].map(value => <option key={value} value={value}>{value} МиБ</option>)}
        </select>
      </label>
      <p style={{ padding: 12, color: '#b8bec9', fontSize: 12 }}>Режим запоминается в этом браузере. Его смена заново откроет исследование из кабинета. Локальную папку потребуется выбрать повторно. Лимит относится к пикселям; общая память браузера выше.</p>
    </div>}
  </div>;
}
