// Mini App sozlamalari. Bu faylda maxfiy narsa yo'q: bot tokeni faqat
// Apps Script'ning Script Properties qismida saqlanadi.
window.MIO_CONFIG = {
  // Apps Script web app manzili (Deploy → Web app → URL). /exec bilan tugaydi.
  API_URL: "",

  // Valyuta belgisi (faqat ko'rinish uchun).
  CURRENCY: "so'm",

  // Agar jadvaldagi "Kategoriyalar" varag'idan o'qib bo'lmasa, shular ishlatiladi.
  DEFAULT_CATEGORIES: {
    kirim: ["Telegram", "Instagram", "Reklama", "Mijozlardan to'lov", "Boshqa"],
    chiqim: ["Ish haqi", "Reklama", "Ijara", "Kommunal", "Transport", "Boshqa"],
  },
};
