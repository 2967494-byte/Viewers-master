import React from 'react';
import type { CpuProgress } from './cpuStudyLoader';

export default function StudyLoadingScreen({
  progress,
  error,
  onBack,
}: {
  progress: CpuProgress;
  error?: string | null;
  onBack: () => void;
}) {
  const pct = Math.max(0, Math.min(100, progress.percent || 0));
  return (
    <div className="cpu-loader-overlay">
      <div className="cpu-loader-card">
        <h2>{error ? 'Ошибка загрузки' : 'Загрузка исследования'}</h2>
        {error ? (
          <p className="cpu-loader-error">{error}</p>
        ) : (
          <>
            <p>{progress.text || 'Подготовка…'}</p>
            <div className="cpu-loader-bar">
              <div style={{ width: `${pct}%` }} />
            </div>
            <p className="cpu-loader-pct">{Math.round(pct)}%</p>
          </>
        )}
        <button type="button" onClick={onBack}>
          Назад к выбору папки
        </button>
      </div>
    </div>
  );
}
