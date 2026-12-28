import { test } from "node:test";
import assert from "node:assert/strict";
import { initialState } from "../src/storage.js";
import { respond } from "../src/assistant.js";
import { validateState, changes } from "../src/state.js";
import { forkChat } from "../src/conversations.js";
import { workspaceChats } from "../src/workspaces.js";
import { chat } from "../backend/providers.js";
import { archive, planImport, unpack } from "../src/archive.js";

const base = {faq:[],opinions:[],knowledge:[]};
const fresh = () => initialState(null);
function fixture(state){
  state.documents = [
    {id:"one", title:"Смета",parts:[{page:2,text:"Стоимость доставки: 500 рублей."}]},
    {id:"two", title:"Смета",parts:[{page:3,text:"Стоимость доставки: 850 рублей."}]},
  ];
  state.notes.push({id:"n1",text:"Я учу финский",category:"Обучение",tags:["язык"],
    createdAt:"2026-12-28T10:00:00.000Z",updatedAt:"2026-12-28T10:00:00.000Z"});
}
test("explicit documents, memory and new arithmetic never call selected remote provider",async()=>{
  const state=fresh(); fixture(state); state.settings.provider="openai";state.settings.share=true;
  const calls=[];
  const request=async (...args)=>{calls.push(args);return Response.json({answer:"network"})};
  const ask=question=>respond({state,base,question,history:[],request,available:{openai:"configured"}});
  const docs=await ask("/compare стоимость доставки");
  assert.equal(docs.personal,true);assert.deepEqual(new Set(docs.citations.map(c=>c.fileId)),new Set(["one","two"]));
  assert.match(docs.text,/500/);assert.match(docs.text,/850/);
  const memory=await ask("/memory финский");assert.match(memory.text,/учу финский/);assert.equal(memory.personal,true);
  assert.match((await ask("Посчитай (2 + 3) * 4")).text,/20/);
  assert.equal(calls.length,0);
});
test("auto routes only unknown general question to explicit selected provider without memory and returns actual provider metadata",async()=>{
  const state=fresh();fixture(state);state.settings.provider="gemini";state.settings.autoRoute=true;state.settings.share=false;
  const calls=[];const request=async (_,init)=>{calls.push(JSON.parse(init.body));return Response.json({answer:"Проверенный ответ",model:"fixture",usage:{requests:1,limit:10,remaining:9},tokenUsage:{inputTokens:10,outputTokens:20}})};
  const ask=(question,extra={})=>respond({state,base,question,history:[],request,available:{openai:"not-selected",gemini:"selected"},...extra});
  const a=await ask("Объясни явление квантовой запутанности");
  assert.equal(a.providerUsed,"gemini");assert.equal(a.tokenUsage.inputTokens,10);
  assert.equal(calls[0].provider,"gemini");assert.equal(calls[0].context,"");
  assert.doesNotMatch(JSON.stringify(calls),/финский|Смета|850/);
  assert.equal(calls.length,1);
  const privateAnswer=await ask("покажи мои личные документы");
  assert.equal(privateAnswer.providerUsed,undefined);
  await ask("api_key=ghp_exampleexampleexampleexample");
  assert.equal(calls.length,1);
});
test("workspace category and note metadata survive archive and patch; old notes still accepted",()=>{
  const state=fresh();fixture(state);
  state.notes.push({id:"old",text:"Прежняя запись"});state.settings.workspace="dev";
  state.chats=[{id:"a",title:"Dev",workspace:"dev",messages:[{sender:"user",text:"Вопрос",id:"u"},{sender:"bot",text:"Ответ",id:"a1"}]},{id:"b",title:"Old",messages:[]}];state.active="a";
  validateState(state);const recovered=unpack(archive(state));
  assert.equal(recovered.chats[0].workspace,"dev");assert.equal(recovered.notes[0].category,"Обучение");
  assert.equal(workspaceChats(recovered.chats,"general")[0].id,"b");assert.equal(workspaceChats(recovered.chats,"dev")[0].id,"a");
  assert.equal(forkChat(state,state.chats[0],1,"Branch").chat.workspace,"dev");
  assert.equal(changes(state).patch.meta.settings.workspace,"dev");
  const imported=fresh();const merged=planImport(imported,recovered).merge(new Set());
  assert.equal(merged.chats[0].workspace,"dev");assert.equal(merged.settings.research,false);
});
test("reviewed private excerpt cannot be silently edited into a new unreviewed branch",()=>{
  const state=fresh(), source={id:"source",title:"Фрагмент",messages:[{id:"u",sender:"user",text:"Выбранный фрагмент: личный текст",personal:true,explicitSnippet:true}]};
  state.chats=[source];state.active=source.id;
  assert.throws(()=>forkChat(state,source,0,"Попытка"),/Проверенный личный фрагмент/);
});
test("self-check is an explicit single-request instruction not fake outside verification",async()=>{
  let called=0, ins="";
  const result=await chat({provider:"openai",message:"Сколько 24 * 17?",verify:true},{OPENAI_API_KEY:"fixture"},async(_,init)=>{
    called++;ins=JSON.parse(init.body).instructions;return Response.json({output_text:"408"});
  });
  assert.equal(result.answer,"408");assert.equal(called,1);assert.match(ins,/перепроверь расчёты/);assert.match(ins,/Не утверждай, что выполнил веб-поиск/);
});
