import { DAKI_VERSION } from "./version.js";

// This manifest is published automatically after Cloudflare creates a new Worker version.
export const DAKI_RELEASE_NOTES = Object.freeze({
  version: DAKI_VERSION,
  title: "تحسين فهم المحادثات الجماعية وموثوقية إعلانات الخدمة والتحديثات.",
  added: [
    "إعلان تلقائي عن الإصدارات الجديدة مع تفاصيل الإضافات والتحسينات والإصلاحات.",
    "قائمة انتظار لإعلانات القناة مع إعادة المحاولة عند فشل الإرسال."
  ],
  improved: [
    "Heart Layer تحتفظ برسائل مناداة DAKI والردود الموجهة إليه ضمن سياق المجموعة دون إنشاء رد مزدوج.",
    "ربط الردود برسالة العضو الأصلية ومحتواها عند تحليل المحادثة الجماعية."
  ],
  fixed: [
    "تحسين موثوقية إرسال إشعارات تعطل خدمات الذكاء الاصطناعي وعودتها."
  ]
});
