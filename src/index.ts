// Загружаем настройки из локального файла .env.
import "dotenv/config";
import { Bot, InlineKeyboard } from "grammy";

// Токен нужен для подключения к Telegram Bot API.
const token = process.env.BOT_TOKEN;

if (!token) {
  throw new Error("Не задан BOT_TOKEN. Скопируйте .env.example в .env и добавьте токен бота.");
}

// Создаём экземпляр бота, который будет получать обновления от Telegram.
const bot = new Bot(token);

// Направления выводятся отдельными строками, чтобы их было удобно нажимать с телефона.
const directionKeyboard = new InlineKeyboard()
  .text("SEO-продвижение", "direction:seo")
  .row()
  .text("Услуги колл-центра", "direction:call-center")
  .row()
  .text("Лиды", "direction:leads");

const directions = new Map([
  ["direction:seo", "SEO-продвижение"],
  ["direction:call-center", "Услуги колл-центра"],
  ["direction:leads", "Лиды"],
]);

// Команда /start показывает приветствие и меню выбора направления.
bot.command("start", async (ctx) => {
  await ctx.reply(
    "Здравствуйте! Ответьте на несколько вопросов — и мы подготовим заявку. Скоро свяжемся с вами.",
  );
  await ctx.reply("Какое направление вас интересует?", {
    reply_markup: directionKeyboard,
  });
});

// Пока анкеты не подключены, подтверждаем выбранное направление отдельным сообщением.
bot.callbackQuery(/^direction:/, async (ctx) => {
  const selectedDirection = directions.get(ctx.callbackQuery.data);

  if (!selectedDirection) {
    await ctx.answerCallbackQuery();
    return;
  }

  await ctx.answerCallbackQuery({ text: "Выбор принят." });
  await ctx.reply(`Вы выбрали: ${selectedDirection}. Анкету добавим следующим шагом.`);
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
