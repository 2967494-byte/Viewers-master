/**
 * Load a local DICOM folder into the Canvas/CPU pilot and sample memory.
 * Usage: node measure-resources.cjs "C:\path\to\Data"
 */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { chromium } = require('playwright');

const studyDir = process.argv[2];
const baseUrl = process.env.PILOT_URL || 'http://127.0.0.1:5179/';
const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cpu-pilot-bench-'));
const benchId = `orbital-cpu-pilot-${process.pid}-${Date.now()}`;
if (!studyDir || !fs.existsSync(studyDir)) {
  console.error('Usage: node measure-resources.cjs <dicom-folder>');
  process.exit(1);
}

const files = fs
  .readdirSync(studyDir)
  .filter(name => /\.dcm$/i.test(name))
  .map(name => path.join(studyDir, name));
if (!files.length) {
  console.error('No .dcm files in', studyDir);
  process.exit(1);
}

const wait = ms => new Promise(r => setTimeout(r, ms));

async function sampleProfileMemory(marker) {
  const { execSync } = require('node:child_process');
  const ps1 = path.join(os.tmpdir(), `cpu-pilot-mem-${process.pid}.ps1`);
  fs.writeFileSync(
    ps1,
    `
$ErrorActionPreference='SilentlyContinue'
$marker = ${JSON.stringify(marker)}
$all = @(Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,WorkingSetSize,CommandLine)
$roots = @($all | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($marker) } | ForEach-Object { [int]$_.ProcessId })
$keep = New-Object 'System.Collections.Generic.HashSet[int]'
foreach ($root in $roots) { [void]$keep.Add($root) }
$changed = $true
while ($changed) {
  $changed = $false
  foreach ($proc in $all) {
    $id = [int]$proc.ProcessId
    $pp = [int]$proc.ParentProcessId
    if ($keep.Contains($pp) -and -not $keep.Contains($id)) {
      [void]$keep.Add($id)
      $changed = $true
    }
  }
}
$sum = [int64]0
$n = 0
$names = @{}
foreach ($proc in $all) {
  $id = [int]$proc.ProcessId
  if ($keep.Contains($id)) {
    $sum += [int64]$proc.WorkingSetSize
    $n++
    $key = [string]$proc.Name
    if (-not $names.ContainsKey($key)) { $names[$key] = [int64]0 }
    $names[$key] += [int64]$proc.WorkingSetSize
  }
}
$byName = @{}
foreach ($key in $names.Keys) { $byName[$key] = [math]::Round($names[$key]/1MB,1) }
@{ marker=$marker; roots=$roots.Count; processes=$n; workingSetMiB=[math]::Round($sum/1MB,1); byName=$byName } | ConvertTo-Json -Compress
`
  );
  try {
    const raw = execSync(`powershell -NoProfile -File "${ps1}"`, {
      encoding: 'utf8',
      maxBuffer: 5 * 1024 * 1024,
    });
    return JSON.parse(raw);
  } catch (error) {
    return { marker, processes: 0, workingSetMiB: null, error: String(error.message).slice(0, 300) };
  } finally {
    try {
      fs.unlinkSync(ps1);
    } catch {
      /* ignore */
    }
  }
}

(async () => {
  const started = Date.now();
  const context = await chromium.launchPersistentContext(profileDir, {
    headless: true,
    args: [
      '--disable-dev-shm-usage',
      '--enable-precise-memory-info',
      `--orbital-bench-id=${benchId}`,
    ],
  });
  const page = context.pages()[0] || (await context.newPage());
  page.setDefaultTimeout(180_000);
  const cdp = await context.newCDPSession(page);
  await cdp.send('Performance.enable').catch(() => {});

  const consoleErrors = [];
  page.on('pageerror', err => consoleErrors.push(String(err)));
  page.on('console', msg => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });

  await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('input[type="file"]', { state: 'attached' });
  await page.waitForSelector('text=Canvas / CPU MPR Pilot');

  const beforeJs = await page.evaluate(() => {
    const m = performance.memory;
    return m
      ? {
          usedJsHeapMiB: +(m.usedJSHeapSize / 1024 / 1024).toFixed(1),
          totalJsHeapMiB: +(m.totalJSHeapSize / 1024 / 1024).toFixed(1),
          jsHeapLimitMiB: +(m.jsHeapSizeLimit / 1024 / 1024).toFixed(1),
        }
      : null;
  });
  const beforeOs = await sampleProfileMemory(benchId);

  // Hidden file inputs are OK for setInputFiles.
  const input = page.locator('input[type="file"]').first();
  console.error(`Uploading ${files.length} DICOM files…`);
  await input.setInputFiles(files);

  // Wait until footer reports full load or error.
  const ready = await page
    .waitForFunction(
      () => {
        const text = document.body?.innerText || '';
        if (/Ошибка загрузки|Не удалось загрузить/i.test(text)) return 'error';
        if (/Серия загружена полностью/i.test(text)) return 'ready';
        return false;
      },
      { timeout: 300_000 }
    )
    .then(h => h.jsonValue())
    .catch(() => 'timeout');

  const openMs = Date.now() - started;
  await wait(1500);

  const afterJs = await page.evaluate(() => {
    const m = performance.memory;
    const status = document.querySelector('.cpu-status')?.innerText || '';
    const progress = document.querySelector('.cpu-settings span')?.innerText || '';
    const cells = [...document.querySelectorAll('[data-cpu-viewport]')].map(el => el.getAttribute('data-cpu-viewport'));
    return {
      status,
      progress,
      viewports: cells,
      usedJsHeapMiB: m ? +(m.usedJSHeapSize / 1024 / 1024).toFixed(1) : null,
      totalJsHeapMiB: m ? +(m.totalJSHeapSize / 1024 / 1024).toFixed(1) : null,
      jsHeapLimitMiB: m ? +(m.jsHeapSizeLimit / 1024 / 1024).toFixed(1) : null,
      deviceMemory: navigator.deviceMemory ?? null,
      hardwareConcurrency: navigator.hardwareConcurrency ?? null,
    };
  });
  const afterOs = await sampleProfileMemory(benchId);
  let perfMetrics = null;
  try {
    const { metrics } = await cdp.send('Performance.getMetrics');
    perfMetrics = Object.fromEntries(metrics.map(m => [m.name, m.value]));
  } catch {
    /* optional */
  }
  const workerStats = await page.evaluate(async () => {
    const api = window.__orbitalCpuPilot;
    if (!api?.getWorkerStats) return { error: 'no-api' };
    const stats = await api.getWorkerStats();
    return {
      ...stats,
      bytesMiB: stats?.bytes != null ? +(stats.bytes / 1024 / 1024).toFixed(1) : null,
      budgetMiB: stats?.budget != null ? +(stats.budget / 1024 / 1024).toFixed(1) : null,
    };
  });

  // Light navigation: nudge crosshair via wheel on axial if present.
  let navMs = null;
  try {
    const axial = page.locator('[data-cpu-viewport="axial"] .cpu-stage');
    await axial.click({ position: { x: 120, y: 120 } });
    const t0 = Date.now();
    for (let i = 0; i < 10; i++) {
      await axial.dispatchEvent('wheel', { deltaY: i % 2 ? 120 : -120 });
      await wait(40);
    }
    await wait(300);
    navMs = Date.now() - t0;
  } catch {
    /* optional */
  }

  const afterNavOs = await sampleProfileMemory(benchId);
  const afterNavJs = await page.evaluate(() => {
    const m = performance.memory;
    return m
      ? {
          usedJsHeapMiB: +(m.usedJSHeapSize / 1024 / 1024).toFixed(1),
          totalJsHeapMiB: +(m.totalJSHeapSize / 1024 / 1024).toFixed(1),
        }
      : null;
  });

  const rawVoxelsMiB = +((600 * 600 * files.length * 2) / 1024 / 1024).toFixed(1);
  const report = {
    kind: 'canvas-cpu-pilot',
    studyDir,
    files: files.length,
    ready,
    openMs,
    navMs,
    profileDir,
    benchId,
    workerStats,
    beforeJs,
    afterJs,
    afterNavJs,
    beforeOs,
    afterOs,
    afterNavOs,
    perfMetrics,
    study: {
      rows: 600,
      cols: 600,
      slices: files.length,
      bits: 16,
      rawVoxelsMiB,
    },
    comparison: {
      pilotProcessMiB: afterOs.workingSetMiB,
      productionContentEstimateMiB: +(rawVoxelsMiB * 2).toFixed(1),
      productionProcessEstimateMiB: +(rawVoxelsMiB * 2 + 350).toFixed(1),
      note:
        'Production estimate = CPU image cache (~raw) + GPU R16 texture (~raw) + ~350 MiB process overhead (scaled from prior 800³×750 Electron measurements). Pilot processMiB is Chromium tree working set (shared pages may inflate).',
    },
    consoleErrors: consoleErrors.slice(0, 20),
  };

  console.log(JSON.stringify(report, null, 2));
  await context.close();
  try {
    fs.rmSync(profileDir, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
  process.exit(ready === 'ready' ? 0 : 2);
})().catch(err => {
  console.error(err);
  process.exit(1);
});
