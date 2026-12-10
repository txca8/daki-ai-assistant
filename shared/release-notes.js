import { DAKI_VERSION } from "./version.js";

export const DAKI_RELEASE_NOTES = Object.freeze({
  version: DAKI_VERSION,
  title: "تحسين فهم سياق المجموعات وتقليل عمليات التخزين.",
  added: [
    "ذاكرة سياق مؤقتة داخل Worker لفهم نقاش المجموعة عند مناداة DAKI."
  ],
  improved: [
    "لا يشترط عدداً أدنى من الرسائل أو المتحدثين لتكوين السياق.",
    "لا يستدعي الذكاء الاصطناعي للرسائل العادية ولا ينفذ Heart Layer عمليات D1 لتخزين السياق.",
    "التعرف على بوت، داكي، يا داكي، Bot، Daki، ونداء @DakiSchuleBot والرد على رسائل البوت."
  ],
  fixed: [
    "تمرير سياق نقاش المجموعة إلى طلب DAKI الحالي دون حفظه ضمن نص الرسالة أو قاعدة البيانات.",
    "الحفاظ على عزل نظام Telegram Business عن تعديلات Bot."
  ]
});
