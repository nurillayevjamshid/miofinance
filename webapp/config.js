// Mini App sozlamalari. Bu faylda maxfiy narsa yo'q: bot tokeni faqat
// Apps Script'ning Script Properties qismida saqlanadi.
window.MIO_CONFIG = {
  // Apps Script web app manzili (Deploy → Web app → URL). /exec bilan tugaydi.
  API_URL: "https://script.google.com/macros/s/AKfycbxFCwynSF_A0VXMoXHZlfXku1fnCX9ToqL0gdJla88IFQrZEtfRg8KzaFX0mypMqk1SzQ/exec",

  // Valyuta belgisi (faqat ko'rinish uchun).
  CURRENCY: "so'm",

  // Ro'yxatlar odatda jadvalning «Справочный» varag'idan olinadi.
  // Uni o'qib bo'lmasa (internet yo'q, API_URL bo'sh), shu nusxa ishlatiladi.
  // Qiymatlar jadvaldagidek aynan yozilgan (oxiridagi bo'shliqlar ham).
  DEFAULT_CATEGORIES: {
    kirim: ["Лич-карта ", "Нақд", "Насия", "Pay me ", "Эму Экспресс", "Терминал", "Узум банк",
            "Инкасация", "Возврать долг", "Маркетплэйс", "Конвертация"],
    chiqim: ["Офис", "Реклама", "Ойлик", "Доставка", "Налог", "Производство", "ВС"],
    sub: {
      "Офис": ["Снобжения", "Ремонт_тех", "IT_программа", "Возврать", "Пул", "Карз",
               "Командировка", "Комунал", "Аренда"],
      "Реклама": ["Элон", "Телеграм", "Блогер", "Съемка", "Таргет", "Сайт", "Илова"],
      "Ойлик": ["Промоушин", "Премия", "Офисный", "Сотув", "Маркетинг", "Логист", "Аналитик",
                "IT", "Финанс", "Производство", "Директор"],
      "Доставка": ["Тошкент", "Эму", "Другие"],
      "Налог": ["Ецп", "Подоход", "Инпс", "Ндс", "Налог_на_прибыль", "Дивидент"],
      "Производство": ["Склад", "Ремонт", "Хид", "Сырё", "Пакет", "Каробка", "Бокс", "Идиш",
                       "Логистика", "Растаможка"],
      "ВС": ["ВС"],
    },
  },
};
