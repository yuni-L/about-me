const assert = require('node:assert/strict');
const { test } = require('node:test');
const { NextRequest } = require('next/server');
const { questionScope } = require('../app/notion/discovery-scope.ts');
const { questionNoteKeys, questionStorageScope, runQuestion } = require('../app/notion/question-runtime.ts');
const { readQuestionNotes } = require('../app/notion/reading-runtime.ts');
const { createSession, notionSessionCookie } = require('../app/notion/session.ts');
const { POST } = require('../app/api/notion/ask/route.ts');

const origin = 'http://localhost:3000';
const note = (digit, sourceIdentifiers) => ({ identifier: digit.repeat(32), address: 'https://www.notion.so/' + digit.repeat(32), date:'2024-03-05', dateEvidence:'property', sourceIdentifiers });
const allowed = note('a',['readable']);
const shared = note('b',['denied','readable']);
const removed = note('c',['removed']);
const denied = note('d',['denied']);
const testSession = () => Object.assign(createSession(origin), { tokens: {access_token:'fixture'}, sources:[{identifier:'readable',state:'readable'},{identifier:'denied',state:'unavailable'}],
  latestReading: { notes:[allowed,shared,removed,denied], sources:[], findings:[{ title:'공유 주제', evidence:[{noteId:shared.identifier}]}] } });
const post = ({ session, input, headers={} }) => POST(new NextRequest(origin+'/api/notion/ask', {
  method:'POST', headers: {host:'localhost:3000',origin,'content-type':'application/json',
    ...(session ? {cookie:notionSessionCookie+'='+session.identifier} : {}), ...headers}, body:JSON.stringify(input),
}));

test('질문의 범위는 최신 결과 안에 있고 현재 확인된 출처가 남은 노트', () => {
  const session=testSession();
  const mismatched = {...allowed,address:'https://www.notion.so/'+ 'e'.repeat(32)};
  const duplicateView = {...denied, address:allowed.address + '?v=' + 'b'.repeat(32)};
  const result={...session.latestReading,notes:[...session.latestReading.notes,mismatched,duplicateView]};
  assert.deepEqual([...questionScope({result,session}).keys()], [allowed.identifier,shared.identifier]);
  const noteKeys = questionNoteKeys({ result, session, identity: 'fixture-connection' });
  assert.equal(noteKeys.length, 2);
  assert.ok(noteKeys.every((key) => /^[a-f0-9]{64}$/.test(key)));
  assert.notDeepEqual(questionNoteKeys({ result, session, identity: 'other-fixture-connection' }), noteKeys);
});
test('재조회는 같은 노트만 사용하고 하위 ID를 조회하지 않으며 확인된 날짜를 보존', async () => {
  const calls=[];
  const client={callTool:async ({name,arguments: args})=> {
    calls.push([name,args.id]);
    const address='https://www.notion.so/'+args.id;
    const document = args.id===shared.identifier
      ? {id:args.id,url:address,markdown:'<unknown id="'+ '3'.repeat(32)+'" />',truncated:true}
      : {id:args.id,url:address,markdown:'본문',title:'노트 제목'};
    return {structuredContent:document};
  }};
  const notes = await readQuestionNotes({client,selected:[allowed,shared],signal:new AbortController().signal});
  assert.deepEqual(calls,[['notion-fetch',allowed.identifier],['notion-fetch',shared.identifier]]);
  assert.deepEqual(notes.map(({identifier,title,date})=>({identifier,title,date})), [{identifier:allowed.identifier,title:'노트 제목',date:'2024-03-05'}]);
});
test('요청 형식, 출처, 빈 연결, 다른 세션 및 진행 중 액션을 호출 전에 검사', async () => {
  const session=testSession();
  const other=createSession(origin);
  assert.equal((await post({session,input:{question:'범위',identifiers:[denied.identifier]}})).status,400);
  assert.equal((await post({session,input:{question:'  '}})).status,400);
  assert.equal((await post({session,input:{question:'범위'},headers:{origin:'https://elsewhere.example'}})).status,403);
  assert.equal((await post({session,input:{question:'범위'},headers:{'content-type':'text/plain'}})).status,415);
  assert.equal((await post({session:other,input:{question:'범위'}})).status,409);
  session.busy=true;
  assert.equal((await post({session,input:{question:'범위'}})).status,409);
  session.busy=false;
  session.authorization={expiresAt:Date.now()+10000};
  assert.equal((await post({session,input:{question:'범위'}})).status,409);
});
test('취소 후 늦은 모델 응답은 버리고 세션 잠금·이전 성공 결과를 보존', async () => {
  const session=testSession();
  const result=session.latestReading;
  const controller=new AbortController();
  const events=[];
  const pending=runQuestion({session,result,question:'초안',signal:controller.signal,emit:event=>events.push(event),generator:{
    selectNotes:async ({candidates})=>{
      assert.deepEqual(candidates.map(({identifier})=>identifier),[allowed.identifier,shared.identifier]);
      assert.deepEqual(candidates[1].hints,['공유 주제']);
      controller.abort();
      return {identifiers:[allowed.identifier]};
    },
    answer:async ()=>{assert.fail('취소 이후 호출 금지')},
  }});
  await pending;
  assert.deepEqual(events,[{type:'stage',stage:'search'}]);
  assert.equal(session.busy,false);
  assert.equal(session.latestReading,result);
});
test('범위 밖 후보는 MCP에 전달하지 않고 근거 부족을 안전하게 표시', async () => {
  const session=testSession();
  const events=[];
  const usage={inputTokens:5,outputTokens:1};
  await runQuestion({session,result:session.latestReading,question:'범위 밖',signal:new AbortController().signal,emit:event=>events.push(event),generator:{
    selectNotes:async ()=>({identifiers:[removed.identifier,denied.identifier],usage}),
    answer:async ()=>{assert.fail('읽은 노트가 없는 모델 호출 금지')},
  }});
  assert.deepEqual(events.slice(0,3), [{type:'stage',stage:'search'},{type:'selected',notes:[]},{type:'format',format:'text'}]);
  assert.equal(events.at(-1).answer.insufficient,true);
  assert.deepEqual(events.at(-1).answer.notes,[]);
  assert.deepEqual(events.at(-1).usage,usage);
});
test('연결 만료로 답변을 폐기하고 연결 저장 실패가 이전 분석이나 세션 잠금을 건드리지 않음', async () => {
  const session=testSession();
  const result=session.latestReading;
  const events=[];
  const previous = process.env.ABOUT_ME_STATE_DIR;
  process.env.ABOUT_ME_STATE_DIR = process.cwd();
  try {
    await runQuestion({session,result,question:'연결 변경',signal:new AbortController().signal,emit:event=>events.push(event),generator:{
      selectNotes:async ()=>{
        session.credentialRevision='renewed';
        session.tokens=undefined;
        session.reconnect=true;
        return {identifiers:[allowed.identifier],usage:{inputTokens:3,outputTokens:1}};
      },
      answer:async ()=>{assert.fail('연결 조건 변경 이후 호출 금지')},
    }});
  } finally {
    if (previous === undefined) delete process.env.ABOUT_ME_STATE_DIR;
    else process.env.ABOUT_ME_STATE_DIR = previous;
  }
  assert.equal(events.at(-1).type,'error');
  assert.match(events.at(-1).message,/만료/);
  assert.deepEqual(events.at(-1).usage,{inputTokens:3,outputTokens:1});
  assert.equal(session.latestReading,result);
  assert.equal(session.busy,false);
});
test('응답 스트림 취소가 서버의 Claude 선택 호출 신호까지 전달됨', async () => {
  const { claudeQuestionGenerator } = require('../app/notion/answer-generator.ts');
  const previous = claudeQuestionGenerator.selectNotes;
  const session=testSession();
  let modelSignal;
  claudeQuestionGenerator.selectNotes=({signal})=>{
    modelSignal=signal;
    return new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
  };
  try {
    const response=await post({session,input:{question:'취소 테스트'}});
    assert.equal(response.status,200);
    assert.equal(response.headers.get('cache-control'),'no-store');
    const reader=response.body.getReader();
    const { value }=await reader.read();
    assert.deepEqual(JSON.parse(new TextDecoder().decode(value)),{type:'stage',stage:'search'});
    await reader.cancel();
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(modelSignal.aborted,true);
    assert.equal(session.busy,false);
    assert.equal(session.latestReading.notes.length,4);
  } finally {
    claudeQuestionGenerator.selectNotes=previous;
  }
});

test('탭 복원 표식은 세션, 계정과 접근 범위로 분리하고 같은 결과의 재시작에서는 유지', () => {
  const session = testSession();
  session.credentialRevision = 'fixture-revision';
  const result = { ...session.latestReading, finishedAt: '2026-12-06T00:00:00Z' };
  const scope = (currentSession, currentResult=result)=>questionStorageScope({session:currentSession,result:currentResult});
  const fingerprint=scope(session);
  assert.match(fingerprint,/^[a-f0-9]{64}$/);
  assert.equal(scope({...session, sources:structuredClone(session.sources)},structuredClone(result)),fingerprint);
  assert.equal(scope({...session,tokens:{access_token:'mock-refresh'}}),fingerprint);
  assert.notEqual(scope({...session,identifier:'other-session'}),fingerprint);
  assert.notEqual(scope({...session,credentialRevision:'other-revision'}),fingerprint);
  assert.notEqual(scope(session,{...result,finishedAt:'2026-12-06T00:01:00Z'}),fingerprint);
  assert.notEqual(scope(session,{...result,notes:[allowed]}),fingerprint);
  assert.equal(scope({...session,sources:[]}),undefined);
});
test('실제 단계 이벤트는 선택, 완료된 조회 수, 생성 뒤 확정 형식과 최종 답변 순으로만 발행', async () => {
  const { Client }=await import('@modelcontextprotocol/sdk/client/index.js');
  const methods = ['connect','callTool','close'];
  const old = methods.map((method)=>Client.prototype[method]);
  const calls = [];
  Client.prototype.connect = async ()=>{};
  Client.prototype.close = async ()=>{};
  Client.prototype.callTool = async ({ name, arguments: { id } }) => {
    calls.push([name,id]);
    const document = id===shared.identifier ? {id,url:shared.address,markdown:'<unknown />',truncated:true}
      : {id,url:allowed.address,markdown:'2025-03-11\n가상 본문',title:'실제 MCP 제목'};
    return {structuredContent:document};
  };
  try {
    const session=testSession();
    const result={...session.latestReading,notes:[{...allowed,title:'저장한 제목'},...session.latestReading.notes.slice(1)]};
    const events=[];
    const answer={format:'text',insufficient:false,notes:[],citations:[],paragraphs:['가상 답변']};
    await runQuestion({session,result,question:'가상 진행',signal:new AbortController().signal,emit:event=>events.push(event),generator:{
      selectNotes:async()=>({identifiers:[removed.identifier,allowed.identifier,allowed.identifier,shared.identifier]}),
      answer:async({notes})=>{
        assert.deepEqual(events.at(-1),{type:'stage',stage:'answer'});
        assert.deepEqual(notes.map(({identifier})=>identifier),[allowed.identifier]);
        assert.equal(notes[0].title,'실제 MCP 제목');
        return {answer};
      },
    }});
    assert.deepEqual(calls,[['notion-fetch',allowed.identifier],['notion-fetch',shared.identifier]]);
    assert.deepEqual(events.map(({type})=>type),['stage','selected','stage','progress','progress','progress','stage','format','answer']);
    assert.equal(events[1].notes[0].title,'저장한 제목');
    assert.deepEqual(events.filter(({type})=>type==='progress').map(({processed,total})=>[processed,total]),[[0,2],[1,2],[2,2]]);
    assert.deepEqual(events[4].note,{id:allowed.identifier,date:'2025-03-11',title:'실제 MCP 제목'});
    assert.equal(events[5].note,undefined);
    assert.equal(events[7].format,answer.format);
    assert.equal(events[8].answer,answer);
    assert.doesNotMatch(JSON.stringify(events.slice(0,8)),/가상 본문|https:\/\//);
    const noBodyEvents=[];
    await runQuestion({session,result,question:'실패한 노트만 선택',signal:new AbortController().signal,emit:event=>noBodyEvents.push(event),generator:{
      selectNotes:async()=>({identifiers:[shared.identifier]}),
      answer:async()=>{assert.fail('실제 본문이 없으면 답변 생성 없음');},
    }});
    assert.deepEqual(noBodyEvents.filter(({type})=>type==='stage').map(({stage})=>stage),['search','read']);
    assert.equal(noBodyEvents.at(-1).answer.insufficient,true);
    const abortController=new AbortController();
    const stopped=[];
    const callCount=calls.length;
    await runQuestion({session,result,question:'취소 후 다음 노트 읽지 않기',signal:abortController.signal,emit(event){
      stopped.push(event);
      if(event.type==='progress' && event.processed===1) abortController.abort();
    },generator:{
      selectNotes:async()=>({identifiers:[allowed.identifier,shared.identifier]}),
      answer:async()=>{assert.fail('취소 이후 생성 금지');},
    }});
    assert.equal(calls.length-callCount,1);
    assert.equal(stopped.at(-1).processed,1);
    assert.equal(session.busy,false);
  } finally {
    methods.forEach((method,index)=>{Client.prototype[method]=old[index]});
  }
});
