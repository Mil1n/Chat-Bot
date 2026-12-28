import { test, expect } from '@playwright/test';

const reply = (page) => page.locator('.message.bot .prose').last();
const ask = async (page, question) => {
  const before = await page.locator('.message.bot .prose').count();
  await page.locator('#userInput').fill(question);
  await page.locator('#send').click();
  await expect(page.locator('.message.bot .prose')).toHaveCount(before+1);
};

test('offline check-in from the reported input, context, reload and explicit routes', async ({page}) => {
  const calls = [];
  page.on('request',(request)=>calls.push(request.url()));
  page.on('pageerror',(error)=>{throw error;});
  await page.goto('/');
  await expect(page.locator('#modelLabel')).toContainText('Локальный');
  await ask(page,'как дела');
  await expect(reply(page)).toContainText('На связи!');
  await expect(reply(page)).toContainText('А у тебя как дела?');
  await page.getByRole('button',{name:'Почему',exact:true}).last().click();
  await expect(page.locator('.explain').last()).toContainText('Источник ответа — Диалог');
  await ask(page,'нормально, а ты?');
  await expect(reply(page)).toContainText('Хорошо, что у тебя всё в порядке');
  await ask(page,'Мило, привет! Как дила?');
  await expect(reply(page)).toContainText('А у тебя как дела?');
  await page.waitForLoadState('networkidle');
  await expect(page.locator('#warning')).toBeHidden();
  await page.reload();
  await expect(reply(page)).toContainText('А у тебя как дела?');
  await ask(page,'плохо');
  await expect(reply(page)).toContainText('тебе сейчас нелегко');
  await ask(page,'How are you?');
  await expect(reply(page)).toContainText('ready to chat or help');
  await ask(page,'Thanks!');
  await expect(reply(page)).toContainText('You’re welcome');
  await ask(page,'Привет, сколько стоит бот?');
  await expect(reply(page)).toContainText('Локальный режим Мило бесплатный');
  await ask(page,'/calc 128 * 4');
  await expect(reply(page)).toContainText('512');
  await ask(page,'Кто создал тебя?');
  await expect(reply(page)).toContainText('Пока не знаю');
  expect(calls.filter((url)=>/\/api\/(?:chat|search|research)(?:[/?]|$)/u.test(new URL(url).pathname))).toEqual([]);
  expect(calls.filter((url)=>!url.startsWith('http://127.0.0.1:3188/'))).toEqual([]);
});
