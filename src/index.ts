// Загружаем настройки из локального файла .env.
import "dotenv/config";
import { Bot } from "grammy";

// Токен нужен для подключения к Telegram Bot API.
const token = process.env.BOT_TOKEN;

if (!token) {
  throw new Error("Не задан BOT_TOKEN. Скопируйте .env.example в .env и добавьте токен бота.");
}

// Создаём экземпляр бота, который будет получать обновления от Telegram.
const bot = new Bot(token);

// Команда /start запускает диалог и показывает утверждённое приветствие.
bot.command("start", async (ctx) => {
  await ctx.reply(
    "Здравствуйте! Ответьте на несколько вопросов — и мы подготовим заявку. Скоро свяжемся с вами.",
  );
});

// Ловим ошибки обработчиков, чтобы видеть их в консоли.
bot.catch((error) => {
  console.error("Ошибка при обработке обновления:", error);
});

// Запускаем получение сообщений через long polling.
bot.start({
  onStart: (botInfo) => {
    console.log(`Бот @${botInfo.username} запущен.`);
  },
});
