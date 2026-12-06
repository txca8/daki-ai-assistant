import { DAKI_VERSION } from "./version.js";

// This manifest is published automatically after Cloudflare creates a new Worker version.
export const DAKI_RELEASE_NOTES = Object.freeze({
  version: DAKI_VERSION,
  title: "تحسين تصفح مكتبة Premium Custom Emoji ومعاينة الرموز الفعلية.",
  added: [
    "الاشتراك الإجباري في عدة قنوات ومجموعات عامة وخاصة مع التحقق من العضوية في جميع الجهات.",
    "مكتبة Premium Custom Emoji في لوحة Bot مع استيراد الحزم وعرضها كقوائم أزرار مستقلة.",
    "معاينة الرموز المميزة الفعلية داخل الرسائل باستخدام custom_emoji entities، مع صفحات التالي والعودة وأزرار اختيار الرموز وإدارة المفضلة.",
    "دعم رموز Custom Emoji في معاينة الإذاعة وإرسال النصوص والكابتشن وإعلانات التحديث والتعطل والتعافي.",
    "إعداد رموز افتراضية مستقلة لإعلانات الإصدار والتعطل وعودة الخدمة."
  ],
  improved: [
    "ترحيل إعداد الاشتراك القديم تلقائياً إلى قائمة الجهات الجديدة دون حذف إعداداته.",
    "التحقق من حالة العضوية الفعلية مع منع منح الوصول عند تعذر التحقق من Telegram.",
    "Heart Layer تحتفظ برسائل مناداة داكي والردود الموجهة إليه ضمن سياق المجموعة دون إنشاء رد مزدوج."
  ],
  fixed: [
    "ضبط إزاحات custom_emoji مع كيانات Telegram باستخدام وحدات UTF-16.",
    "الحفاظ على عزل نظام Telegram Business عن إعدادات وبيانات مزايا Bot الجديدة."
  ]
});
