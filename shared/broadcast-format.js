import { safeString } from "./runtime-utils.js";

/**
 * Extract optional Telegram URL buttons from a broadcast body.
 * Format after a standalone ---BUTTONS--- or ---الأزرار--- line:
 *   Button label: https://example.com
 * Legacy pipe-separated definitions remain accepted for existing drafts.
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
    const legacy=line.split(/\s*[|｜]\s*/,2);
    const friendly=line.match(/^(.+?)\s*(?:=>|：|:\s*)\s*(https:\/\/\S+)$/i);
    const label=safeString(friendly?.[1] || legacy[0],48).trim();
    const rawUrl=friendly?.[2] || legacy[1];
    if(!rawUrl) throw new Error(`اكتب اسم الزر ثم الرابط في السطر نفسه: ${line}`);
    let url;
    try { url=new URL(rawUrl.trim()); } catch(_) { throw new Error(`رابط الزر غير صالح: ${rawUrl}`); }
    if(!label || url.protocol!=="https:" || !url.hostname) throw new Error("يجب أن يكون نص الزر موجوداً والرابط يبدأ بـ https://.");
    buttons.push({text:label,url:url.toString()});
  }
  const inline_keyboard=[];
  for(let i=0;i<buttons.length;i+=2) inline_keyboard.push(buttons.slice(i,i+2));
  return { text:body, inline_keyboard };
}
