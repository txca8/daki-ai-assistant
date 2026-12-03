import { safeString } from "./runtime-utils.js";

/**
 * Extract optional Telegram URL buttons from a broadcast body.
 * Format after a standalone ---BUTTONS--- or ---الأزرار--- line:
 *   Button label | https://example.com
 */
export function parseBroadcastButtons(raw) {
  const textValue=String(raw||"");
  const lines=textValue.split(/\r?\n/);
  const marker=lines.findIndex(line=>/^\s*(?:---BUTTONS---|---الأزرار---)\s*$/i.test(line));
  if(marker<0) return { text:textValue.trim(), inline_keyboard:[] };
  const body=lines.slice(0,marker).join("\n").trim();
  const definitions=lines.slice(marker+1).map(line=>line.trim()).filter(Boolean);
  if(definitions.length>8) throw new Error("الحد الأقصى 8 أزرار في الإعلان.");
  const buttons=[];
  for(const line of definitions) {
    const parts=line.split(/\s*[|｜]\s*/,2);
    if(parts.length!==2) throw new Error(`صيغة الزر غير صحيحة: ${line}`);
    const label=safeString(parts[0],48).trim();
    let url;
    try { url=new URL(parts[1].trim()); } catch(_) { throw new Error(`رابط الزر غير صالح: ${parts[1]}`); }
    if(!label || url.protocol!=="https:" || !url.hostname) throw new Error("يجب أن يكون نص الزر موجوداً والرابط يبدأ بـ https://.");
    buttons.push({text:label,url:url.toString()});
  }
  const inline_keyboard=[];
  for(let i=0;i<buttons.length;i+=2) inline_keyboard.push(buttons.slice(i,i+2));
  return { text:body, inline_keyboard };
}
