import { DAKI_VERSION } from "./version.js";

export const DAKI_RELEASE_NOTES = Object.freeze({
  version: DAKI_VERSION,
  title: "إصلاح استجابة DAKI في المجموعات واستقرار إشعارات الخدمة.",
  added: [],
  improved: [
    "تمرير النداءات المباشرة التي لا ينتج عنها رد من Heart Layer إلى المعالجة العادية بدلاً من إسكاتها.",
    "التعرّف على نداء «داكي» في بوابة ردود المجموعات مع إبقاء Telegram Business مستقلاً.",
    "تأجيل إعلان التعافي حتى يؤكد Telegram إرسال رد DAKI بنجاح.",
    "منع تكرار دورات إشعارات التعطّل والتعافي عند تذبذب الخدمة خلال ثلاث دقائق."
  ],
  fixed: [
    "إصلاح مسار Heart Layer الذي كان يبتلع بعض الرسائل الموجهة إلى DAKI.",
    "منع إعادة محاولة الذكاء الاصطناعي بعد فشل تسليم رد Heart Layer إلى Telegram."
  ]
});
