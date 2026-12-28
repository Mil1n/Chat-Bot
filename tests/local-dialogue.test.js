import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { classifyDialogue, dialogueReply } from '../src/local-dialogue.js';
import { localReply } from '../src/search.js';
import { respond, correction } from '../src/assistant.js';
import { initialState } from '../src/storage.js';

const base = { ...JSON.parse(readFileSync('faq.json')), knowledge: JSON.parse(readFileSync('knowledge.json')), facts: [], documents: [] };
const turn = (question, answer) => [{sender:'user',text:question},{sender:'bot',...answer}];

for (const [question, kind, lang] of [
  ['как дела','checkin','ru'], ['КАК ДЕЛА?!','checkin','ru'], ['Мило, привет!!! Как дила?','checkin','ru'],
  ['кк дела','checkin','ru'], ['Бро, как поживаешь?','checkin','ru'], ['привте','greeting','ru'],
  ['доброе утро!','greeting','ru'], ['здарова','greeting','ru'], ['СПАСИО!','thanks','ru'], ['спасибо тебе','thanks','ru'],
  ['спасибо, пока!','farewell','ru'], ['спокойной ночи','farewell','ru'], ['ты тут?','presence','ru'],
  ['можно вопрос?','help','ru'], ['как тебя зовут?','identity','ru'], ['что делаешь?','activity','ru'],
  ['ты молодец','praise','ru'], ['расскажи анекдот','joke','ru'], ['моя ошибка','apology','ru'],
  ['Hello!','greeting','en'], ['helo','greeting','en'], ['Hey Milo, how are u?','checkin','en'],
  ['HOW ARE YOU?','checkin','en'], ['How’s it going?','checkin','en'], ['Hi, как дела?','checkin','ru'],
  ['Thanks a lot!','thanks','en'], ['See you later!','farewell','en'], ['Can you help me?','help','en'],
  ['Who are you?','identity','en'], ['Are you there?','presence','en'], ['Tell me a joke','joke','en'],
]) {
  test(`offline conversation recognizes ${question}`, () => {
    assert.deepEqual(classifyDialogue(question),{kind,lang});
    const reply = localReply(question,base);
    assert.equal(reply.source,'Диалог'); assert.equal(reply.dialogueIntent,kind); assert.equal(reply.unknown,undefined);
    assert.ok(reply.text.length>10);
  });
}

test('exact screenshot question gets a real check-in and contextual follow-ups', () => {
  const first = localReply('как дела',base);
  assert.match(first.text,/На связи/); assert.match(first.text,/у тебя как дела/);
  const history=turn('как дела',first);
  const status=localReply('нормально, а ты?',base,history);
  assert.equal(status.dialogueIntent,'status-good-return');
  assert.match(status.text,/Хорошо.*в порядке/);
  assert.equal(localReply('плохо',base,history).dialogueIntent,'status-bad');
  assert.equal(localReply('так себе',base,history).dialogueIntent,'status-middling');
  assert.equal(localReply('а ты?',base,history).dialogueIntent,'checkin');
  assert.equal(localReply('а подробнее?',base,history).dialogueIntent,'social-followup');
  assert.equal(localReply('плохо',base,[]).dialogueIntent,undefined);
  const privateHistory=[{sender:'bot',...first,personal:true}];
  assert.equal(classifyDialogue('нормально',privateHistory).kind,'acknowledgment');
  assert.equal(classifyDialogue('а ты?',privateHistory),null);
  const english=turn('how are you',localReply('how are you',base));
  assert.equal(localReply('I’m fine, and you?',base,english).dialogueIntent,'status-good-return');
  assert.equal(localReply('tired',base,english).dialogueIntent,'status-bad');
});

test('explicit factual questions, taught exact replies, documents and tools stay in existing routes',async()=>{
  for(const [question,source] of [
    ['Привет, сколько стоит бот?','faq.json / цена'],
    ['Как подключить Telegram API?','faq.json / telegram'],
    ['Что ты умеешь?','faq.json / возможности'],
    ['Что нового в Мило?','faq.json / релизы'],
  ]) {
    assert.equal(classifyDialogue(question),null); assert.equal(localReply(question,base).source,source);
  }
  for(const question of ['Как дела в проекте?','спасибо за помощь с проектом','how are you using GitHub API?', 'Привет, сколько будет 2 + 2?', 'hello https://example.invalid','/calc 2+2','what about you and JavaScript?']) {
    assert.equal(classifyDialogue(question),null,question);
  }
  const taught={...base,facts:[{question:'Как дела?',answer:'Мой сохранённый ответ',keywords:[]}]};
  const learned=localReply('КАК ДЕЛА!',taught); assert.equal(learned.text,'Мой сохранённый ответ'); assert.equal(learned.personal,true);
  const file={id:'f',title:'Привет',parts:[{text:'Данные отчёта',page:1}]};
  const onlyFile=localReply('как дела',{...base,fileId:'f',documents:[file]});
  assert.equal(onlyFile.source,'Поиск по файлу');assert.notEqual(onlyFile.source,'Диалог');
  const state=initialState(null); state.documents.push(file);
  const request=async()=>{throw new Error('Offline test attempted network');};
  assert.match((await respond({state,base,question:'/calc 2 + 2',request})).text,/4/);
  assert.equal((await respond({state,base,question:'Сравни документы по цене',request})).source,'Сравнение документов');
});

test('existing FAQ follow-up keeps subject; affirmative clarification never guesses between two options',()=>{
  const first=localReply('Как подключить Telegram API?',base);
  for(const q of ['А подробнее?','не понял','Can you explain?']) assert.match(localReply(q,base,turn('Как подключить Telegram API?',first)).text,/проще getUpdates/);
  const choice=localReply('Как подключить API?',base);
  const clarification=localReply('да',base,turn('Как подключить API?',choice));
  assert.deepEqual(clarification.choices,['Telegram API','API для ИИ']);assert.equal(clarification.source,'Уточнение');
  const single={source:'Уточнение',choices:['Цена Мило'],text:'Ты про цену Мило?'};
  assert.match(localReply('да',base,turn('Сколько стоит билет?',single)).text,/Локальный режим Мило бесплатный/);
  assert.match(localReply('нет',base,turn('Сколько стоит билет?',single)).text,/Уточни/);
  const unsafe=localReply('да',base,turn('Подтвердить?',{source:'Уточнение',choices:['/web secret']}));
  assert.notEqual(unsafe.source,'Команда');
});

test('unknown general questions remain honest and conversational correction is not mistaken for training',()=>{
  assert.equal(localReply('Кто создал тебя?',base).unknown,true);
  assert.match(localReply('Какой сегодня прогноз?',base).text,/Уточни/);
  assert.match(localReply('How old is Neptune?',base).text,/reliable local answer/);
  const unknown=turn('Какие бывают удивительные дела?',{sender:'bot',unknown:true,text:'Не знаю',source:'Локальный поиск'});
  assert.equal(correction('спасибо',unknown),null);
  assert.equal(correction('правильный ответ: проверено',unknown).answer,'проверено');
});

test('offline check-in uses neither model nor semantic server nor external research, even with those toggles available', async()=>{
  const state=initialState(null); state.settings.semantic=true; state.settings.research=true; state.settings.share=true;
  state.settings.provider='local';
  const calls=[]; const request=async(...args)=>{calls.push(args);throw new Error('Unexpected request');};
  const first=await respond({state,base,question:'как дела',request,available:{openai:'test'},research:{github:true,web:true}});
  assert.equal(first.dialogueIntent,'checkin'); assert.equal(first.routeReason,'local-selected');
  assert.equal((await respond({state,base,question:'у меня отлично, а ты?',history:turn('как дела',first),request})).dialogueIntent,'status-good-return');
  assert.equal(calls.length,0);
  state.settings.provider='openai';state.settings.autoRoute=true;
  assert.equal((await respond({state,base,question:'Привет, как дела?',request,available:{openai:'test'}})).routeReason,'local-match');
  assert.equal(calls.length,0);
});
