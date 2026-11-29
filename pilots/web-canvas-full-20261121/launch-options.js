// Visible before choosing files, so a large study can use an explicit RAM budget.
const observer = new MutationObserver(() => {
  const input = document.querySelector('input[type=file]');
  if (!input || document.getElementById('web-cpu-launch')) return;
  const panel = document.createElement('section'); panel.id = 'web-cpu-launch';
  panel.style.cssText = 'position:fixed;bottom:20px;left:50%;transform:translateX(-50%);z-index:60;max-width:700px;width:90%;padding:15px;background:#1b202a;border:1px solid #66458d;border-radius:8px;color:#dbe0e8;font:13px Arial;text-align:center';
  const title = document.createElement('strong');title.textContent='Тест нового расчёта · исходное разрешение срезов';panel.append(title);
  const line=document.createElement('p');line.textContent='Лимит памяти для вокселей: ';panel.append(line);
  const select=document.createElement('select');select.setAttribute('aria-label','Лимит памяти до открытия');select.style.cssText='background:#252a34;color:white;padding:5px';
  const automatic=1536;
  for(const value of [768,1024,1536,2048,3072]){const option=document.createElement('option');option.value=value;option.textContent=value+' МиБ';select.append(option);}
  select.value=sessionStorage.getItem('orbital-cpu-budget-mib')||String(automatic);
  select.onchange=()=>sessionStorage.setItem('orbital-cpu-budget-mib',select.value);line.append(select);
  const note=document.createElement('small');note.textContent='По умолчанию выбран лимит 1536 МиБ (хватает для 900×900×750 ≈ 1159 МиБ). Для ещё более крупных серий выберите 2048 или 3072 МиБ. Файлы обрабатываются локально.';panel.append(note);
  document.body.append(panel);
});
observer.observe(document.documentElement,{subtree:true,childList:true});
setInterval(()=>{if(!document.querySelector('input[type=file]'))document.getElementById('web-cpu-launch')?.remove();},1000);
