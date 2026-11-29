'use strict';
// Select only an unambiguous spatial monochrome series. Never choose the
// largest series or silently discard malformed members of a volume series.
function selectVolumeEntries(entries){
  const groups=new Map();
  for(const entry of entries){
    const h=entry.header;
    if(!h.seriesUID)throw Error('В DICOM-файле отсутствует идентификатор серии');
    if(!groups.has(h.seriesUID))groups.set(h.seriesUID,[]);
    groups.get(h.seriesUID).push(entry);
  }
  const volume=e=>e.header.samples===1&&/^MONOCHROME[12]$/.test(e.header.photo||'')&&e.header.frames===1&&e.header.spatial;
  const candidates=[...groups.values()].filter(group=>group.length>1&&group.every(volume));
  // A single monochrome series retains the preparer's detailed validation
  // (including malformed geometry); do not conceal it as an auxiliary image.
  if(groups.size===1)return entries;
  if(candidates.length!==1)throw Error('В папке несколько серий или неоднозначный состав. Выберите папку одной серии КТ.');
  const selected=candidates[0];
  for(const group of groups.values()){
    if(group===selected)continue;
    const h=group[0].header;
    if(group.length!==1||h.samples!==3||!['RGB','YBR_FULL','YBR_FULL_422'].includes(h.photo)||
        !h.derived||h.spatial||h.frames!==1)
      throw Error('В папке есть дополнительные серии, которые нельзя однозначно считать превью. Выберите папку одной серии КТ.');
  }
  return selected;
}
module.exports={selectVolumeEntries};
