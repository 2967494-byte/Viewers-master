const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const repo=path.resolve(__dirname,'..'),stage=path.join(repo,'tmp/windows-native-cabinet-20261120');
const version=JSON.parse(fs.readFileSync(path.join(stage,'app/package.json'))).version;
if(version!=='0.1.8-native.2')throw Error('Unexpected version');
const out=path.join(repo,'release/windows7-8-native-pilot-20261120-v2');fs.mkdirSync(out,{recursive:true});
const name=`ORBITAL3D-Win7-8-Native-Pilot-${version}.exe`,bytes=fs.readFileSync(path.join(stage,'release',name));
fs.writeFileSync(path.join(out,name),bytes);
fs.writeFileSync(path.join(out,'SHA256.txt'),crypto.createHash('sha256').update(bytes).digest('hex')+'  '+name+'\r\n');
const instructions=`ORBITAL 3D — тест Windows 7–8 x64, версия ${version}

1. Закройте тестовый кабинет и установите эту версию поверх native.1.
   Приложение называется ORBITAL 3D (Win 7-8 Native Test).
   Вход, скачанные снимки и готовые объёмы сохраняются. Удалять снимок не нужно.
2. Откройте ранее подготовленное исследование. Запишите время до всех трёх срезов.
3. Закройте просмотрщик и повторно откройте тот же снимок. Снова запишите время.
4. При возможности проверьте другое, ещё не подготовленное исследование:
   теперь отдельно видны проверка, распаковка, индексирование и сборка объёма.
5. Сохраните диагностику клавишей F8 в просмотрщике.
   В ней есть длительность подготовки, проверки файла объёма и первых срезов.

Ускорена сборка объёма из распакованных слоёв; оригинальные пиксели сохраняются.
Сам декодер JPEG2000 пока тот же, поэтому распаковка может оставаться медленной.
В тесте 750 слоёв на компьютере разработки сборка заняла 7,3 вместо 28,2 секунды.
Это отдельный этап, не время полного открытия и не замер на старом ноутбуке.

Программа использует тот же отдельный профиль:
%APPDATA%\\ORBITAL3D-Win7-8-Native-Test
Основной кабинет Windows 10+ и боевой веб-просмотрщик не изменены.
Ограничения пилота (в том числе 3D-череп и сохранение измерений) сохраняются.
Сборка без цифровой подписи издателя; Windows может показать предупреждение.
`;
fs.writeFileSync(path.join(out,'КАК ПРОВЕРИТЬ НА НОУТБУКЕ.txt'),'\ufeff'+instructions.replace(/\r?\n/g,'\r\n'));
console.log(out);
