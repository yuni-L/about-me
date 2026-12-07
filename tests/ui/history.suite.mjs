// 질문 기록: 이 브라우저(localStorage)에 최근 10건 보관, 연결·범위별 처리, 다른 탭 동기화, 손상·저장 실패.
import { askCount, mainText, newContext, openAsk, questionBox, setPlan, useSession, viewports } from './support/browser.mjs';
import { noteIds, textAnswer, timelineAnswer } from './support/fixtures.mjs';
import { disconnectKey, historyKeyPrefix, legacyKeyPrefix } from './support/names.mjs';

const now = () => new Date().toISOString();
const entry = ({ id, question, scope = 'earlier-scope', answer = textAnswer(question) }) => ({ id, savedAt: now(), scope, question, answer });

// 첫 화면이 뜨기 전에 저장소에 값을 한 번만 넣는다(같은 컨텍스트의 다른 탭이 다시 넣지 않게 표시를 남긴다).
async function seedStorage({ context, key, value }) {
  await context.addInitScript(({ storageKey, stored }) => {
    if (localStorage.getItem('ui-test-seeded')) return;
    localStorage.setItem('ui-test-seeded', '1');
    localStorage.setItem(storageKey, typeof stored === 'string' ? stored : JSON.stringify(stored));
  }, { storageKey: key, stored: value });
}

async function ask(page, question) {
  await setPlan(page, [{ delay: 30, event: { type: 'answer', answer: textAnswer(question) } }]);
  await questionBox(page).fill(question);
  await page.keyboard.press('Enter');
  await page.getByText('답변 ' + question, { exact: true }).first().waitFor({ state: 'attached' });
}

// 기록 목록을 제목·펼침 여부로 읽는다.
const historyView = (page) => page.evaluate(() => [...document.querySelectorAll('[aria-labelledby="ask-history-heading"] ol > li')].map((item) => {
  const details = item.querySelector('details[class*=askHistoryItem]');
  return { title: item.querySelector('h2')?.textContent, answerVisible: Boolean(item.querySelector('section')) && (!details || details.open) };
}));
const titles = async (page) => JSON.stringify((await historyView(page)).map((item) => item.title));
const stored = (page, key) => page.evaluate((storageKey) => JSON.parse(localStorage.getItem(storageKey) || 'null'), key);
const appKeys = (page) => page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('about-me-ask:v')));

export async function runHistorySuite({ browser, report, server }) {
  const { origin, sessions } = server;
  const firstKey = historyKeyPrefix + sessions.first.identity;
  for (const view of viewports) {
    const check = (name, ok, detail) => report.check({ view: view.name, name, ok, detail });
    const fresh = (session) => newContext({ browser, origin, view, session });
    {
      // 쌓기·최신순·최신만 펼침·다시 열기·삭제·모두 지우기·다른 탭 동기화
      const context = await fresh(sessions.first);
      let page = await openAsk({ context, origin });
      for (const question of ['첫째', '둘째', '셋째']) await ask(page, question);
      let list = await historyView(page);
      check('[기록] 최신순, 최신만 펼침, 이전은 제목만', (await titles(page)) === '["셋째","둘째","첫째"]' && list[0].answerVisible && !list[1].answerVisible && !list[2].answerVisible);
      await page.locator('details[class*=askHistoryItem] summary').first().click();
      check('[기록] 이전 기록을 펼치면 답변 보임', (await historyView(page))[1].answerVisible);
      await page.close();

      page = await openAsk({ context, origin });
      const record = await stored(page, firstKey);
      check('[다시 열기] 탭을 닫았다 열어도 3건 복원, 다시 보내지 않음', (await titles(page)) === '["셋째","둘째","첫째"]' && (await askCount(page)) === 0);
      check('[저장 형식] v3, 진행 과정·본문 없음, 답을 기다리는 질문 없음', record.version === 3 && record.entries.length === 3 && !JSON.stringify(record).includes('"trace"') && !JSON.stringify(record).includes('"body"') && !record.pending);
      check('[노트 ID 비노출] 페이지에 범위 안 노트의 원래 ID 없음(해시만)', !(await page.content()).includes(noteIds.middle));

      await page.getByRole('button', { name: '이 질문 기록 삭제: 둘째' }).click();
      check('[삭제] 접힌 기록 한 건만 삭제', (await titles(page)) === '["셋째","첫째"]' && (await stored(page, firstKey)).entries.length === 2);
      await page.getByRole('button', { name: '이 질문 기록 삭제: 셋째' }).click();
      list = await historyView(page);
      check('[삭제] 최신을 지우면 다음 기록이 펼쳐짐', list.length === 1 && list[0].title === '첫째' && list[0].answerVisible);

      const other = await openAsk({ context, origin });
      await page.getByRole('button', { name: '기록 모두 지우기' }).click();
      await other.waitForTimeout(300);
      check('[모두 지우기] 목록 비움, 다른 탭도 목록만 비우고 연결 끊김으로 보지 않음',
        (await historyView(page)).length === 0 && (await stored(page, firstKey)).entries.length === 0 && (await historyView(other)).length === 0
        && !(await mainText(other)).includes('만료') && await questionBox(other).isEnabled());
      await ask(other, '다른 탭');
      await page.waitForTimeout(300);
      check('[다른 탭 동기화] 다른 탭의 새 기록이 이 탭에도 보임', (await titles(page)) === '["다른 탭"]');
      await context.close();
    }
    {
      // 10건 제한
      const context = await fresh(sessions.first);
      await seedStorage({ context, key: firstKey, value: { version: 3, savedAt: now(),
        entries: Array.from({ length: 10 }, (_, index) => entry({ id: 'seed-' + index, question: '질문 ' + (10 - index) })) } });
      const page = await openAsk({ context, origin });
      await ask(page, '질문 11');
      const list = await historyView(page);
      const record = await stored(page, firstKey);
      check('[10건 제한] 11번째가 생기면 가장 오래된 기록 삭제', list.length === 10 && list[0].title === '질문 11' && list[9].title === '질문 2' && !record.entries.some((item) => item.question === '질문 1'));
      await context.close();
    }
    for (const legacy of [
      { name: '답변', value: { version: 2, savedAt: now(), scope: 'earlier-scope', question: '예전 질문', phase: 'answered', answer: textAnswer('예전') },
        expect: async (page) => (await titles(page)) === '["예전 질문"]' && (await questionBox(page).inputValue()) === '' },
      { name: '진행 중', value: { version: 2, savedAt: now(), scope: 'earlier-scope', question: '멈춘 질문', phase: 'running' },
        expect: async (page) => (await historyView(page)).length === 0 && (await questionBox(page).inputValue()) === '멈춘 질문' && (await mainText(page)).includes('진행이 멈췄어요') && (await askCount(page)) === 0 },
    ]) {
      // 이전 1건 형식(v2)을 기록 형식으로 옮김
      const context = await fresh(sessions.first);
      await seedStorage({ context, key: legacyKeyPrefix + sessions.first.identity, value: legacy.value });
      const page = await openAsk({ context, origin });
      check('[이전 형식: ' + legacy.name + '] 기록 형식으로 옮기고 이전 키 정리, 다시 보내지 않음',
        await legacy.expect(page) && (await stored(page, firstKey))?.version === 3 && (await stored(page, legacyKeyPrefix + sessions.first.identity)) === null);
      await context.close();
    }
    {
      // 실패: 기록은 그대로, 실패한 질문은 기록에 넣지 않고 오류 문구도 저장하지 않음
      const context = await fresh(sessions.first);
      const page = await openAsk({ context, origin });
      await ask(page, '완성');
      await setPlan(page, [{ delay: 30, event: { type: 'error', message: '가상 내부 오류' } }]);
      await questionBox(page).fill('실패 질문');
      await page.keyboard.press('Enter');
      await page.getByText('가상 내부 오류', { exact: true }).waitFor();
      const record = await stored(page, firstKey);
      check('[실패] 기록 유지, 실패 질문은 대기 질문으로만, 오류 문구 미저장',
        (await titles(page)) === '["완성"]' && record.pending?.phase === 'failed' && !JSON.stringify(record).includes('가상 내부 오류'));
      await context.close();
    }
    {
      // 범위: 서버가 준 범위로 저장, 이전 범위 표시, 지금 읽을 수 없는 노트가 든 기록은 숨김
      const context = await fresh(sessions.first);
      await seedStorage({ context, key: firstKey, value: { version: 3, savedAt: now(), entries: [
        entry({ id: 'readable', question: '읽을 수 있는 이전 질문', answer: { ...timelineAnswer, citations: [{ note: noteIds.early, quote: '가상 인용 하나' }] } }),
        entry({ id: 'unreadable', question: '읽을 수 없는 이전 질문', answer: { ...timelineAnswer, citations: [{ note: noteIds.early, quote: '숨겨질 인용' }],
          notes: [...timelineAnswer.notes, { id: noteIds.outside, title: '범위 밖 노트', date: '2020-01-01', address: 'https://www.notion.so/' + noteIds.outside }] } }),
      ] } });
      const page = await openAsk({ context, origin });
      await page.waitForTimeout(300);
      const text = await mainText(page);
      check('[이전 범위] 모두 읽을 수 있으면 답변과 이전 범위 표시', text.includes('가상 인용 하나') && text.includes('이전 범위에서 받은 답변이에요'));
      check('[읽을 수 없는 노트] 질문 제목·안내·삭제만, 인용 숨김, 기록은 유지',
        text.includes('읽을 수 없는 이전 질문') && text.includes('지금 읽을 수 없는 노트가 포함돼 답변을 숨겼어요') && !text.includes('숨겨질 인용')
        && (await page.getByRole('button', { name: '이 질문 기록 삭제: 읽을 수 없는 이전 질문' }).count()) === 1 && (await stored(page, firstKey)).entries.length === 2);
      await ask(page, '현재 범위 질문');
      const currentScope = (await stored(page, firstKey)).entries[0].scope;
      await setPlan(page, [{ delay: 30, event: { type: 'answer', answer: textAnswer('서버 범위'), scope: 'server-scope' } }]);
      await questionBox(page).fill('서버 범위 질문');
      await page.keyboard.press('Enter');
      await page.getByText('답변 서버 범위', { exact: true }).waitFor();
      const record = await stored(page, firstKey);
      check('[서버 범위] 답변 이벤트의 범위 값으로 저장', record.entries[0].scope === 'server-scope' && currentScope !== 'server-scope' && /^[a-f0-9]{64}$/.test(currentScope));
      check('[범위 변경] 범위가 달라도 기록을 지우지 않음', record.entries.length === 4);
      await context.close();
    }
    {
      // 연결: 다른 계정으로 바뀌면 이전 연결 기록 삭제, 연결이 없으면 모두 삭제, 분석 결과가 없어도 목록은 보임
      const context = await fresh(sessions.first);
      let page = await openAsk({ context, origin });
      await ask(page, '첫 연결 질문');
      await page.close();
      await useSession({ context, origin, session: sessions.second });
      page = await openAsk({ context, origin });
      check('[다른 계정 재연결] 이전 연결의 기록이 안 보이고 삭제됨', (await historyView(page)).length === 0 && (await stored(page, firstKey)) === null);
      await ask(page, '둘째 연결 질문');
      await page.close();
      await useSession({ context, origin });
      page = await openAsk({ context, origin });
      check('[연결 해제] 질문 기록 모두 삭제', (await appKeys(page)).length === 0);
      await context.close();

      const noResult = await fresh(sessions.noResult);
      await seedStorage({ context: noResult, key: historyKeyPrefix + sessions.noResult.identity, value: { version: 3, savedAt: now(), entries: [entry({ id: 'kept', question: '남은 질문' })] } });
      page = await openAsk({ context: noResult, origin });
      await page.waitForTimeout(300);
      check('[질문할 수 없는 상태·연결 있음] 기록 목록과 모두 지우기 보임, 입력은 잠금',
        (await titles(page)) === '["남은 질문"]' && (await page.getByRole('button', { name: '기록 모두 지우기' }).count()) === 1 && await questionBox(page).isDisabled());
      await page.getByRole('button', { name: '이 질문 기록 삭제: 남은 질문' }).click();
      check('[질문할 수 없는 상태] 삭제 반영', (await historyView(page)).length === 0 && (await stored(page, historyKeyPrefix + sessions.noResult.identity)).entries.length === 0);
      await noResult.close();
    }
    {
      // 다른 탭 신호: 기록 키가 사라진 것만으로는 연결 끊김이 아니고, 연결 끊김 신호를 받으면 비우고 진행을 끊는다
      const context = await fresh(sessions.first);
      const first = await openAsk({ context, origin });
      await ask(first, '신호 전 질문');
      const second = await openAsk({ context, origin, plan: [{ delay: 4000, event: { type: 'stage', stage: 'search' } }] });
      await questionBox(second).fill('진행 중 질문');
      await second.keyboard.press('Enter');
      await second.waitForTimeout(200);
      await first.evaluate((key) => localStorage.removeItem(key), firstKey);
      await second.waitForTimeout(300);
      check('[키 삭제만] 연결 끊김으로 보지 않고 진행 유지', !(await second.evaluate(() => window.__aborted === true)) && !(await mainText(second)).includes('만료'));
      await first.evaluate(({ key, identity }) => localStorage.setItem(key, JSON.stringify({ identity, at: Date.now() })), { key: disconnectKey, identity: sessions.first.identity });
      await second.waitForTimeout(300);
      check('[연결 끊김 신호] 목록 비움, 진행 중 요청 취소, 재연결 안내', (await historyView(second)).length === 0 && await second.evaluate(() => window.__aborted === true) && (await mainText(second)).includes('만료'));
      await context.close();
    }
    {
      // 세션 만료 시각: 열린 화면에서도 기록을 비우고 키를 지운다(브라우저 시계를 앞당겨 확인)
      const context = await fresh(sessions.first);
      let page = await openAsk({ context, origin });
      await ask(page, '만료 전 질문');
      await page.close();
      page = await context.newPage();
      await page.clock.install();
      await page.goto(origin + '/ask');
      await page.waitForLoadState('networkidle');
      const before = (await historyView(page)).length;
      await page.clock.fastForward(sessions.first.expiresAt - Date.now() + 5000);
      await page.waitForTimeout(200);
      check('[세션 만료 시각] 기록 비움, 키 삭제, 재연결 안내', before === 1 && (await historyView(page)).length === 0 && (await stored(page, firstKey)) === null && (await mainText(page)).includes('만료'));
      await context.close();
    }
    {
      // 다른 탭에서 진행 중인 질문: 새 탭은 멈췄다고 하지 않고 기다리며, 그 탭이 끝나면 기록에 나타난다
      const context = await fresh(sessions.first);
      const runner = await openAsk({ context, origin, plan: [{ delay: 4000, event: { type: 'answer', answer: textAnswer('다른 탭 질문') } }] });
      await questionBox(runner).fill('다른 탭 질문');
      await runner.keyboard.press('Enter');
      await runner.waitForTimeout(300);
      const waiting = await openAsk({ context, origin });
      const waitingText = await mainText(waiting);
      check("[다른 탭 진행 중] '멈췄어요'가 아니라 '다른 탭에서 질문을 처리하고 있어요', 입력칸 비움, 다시 보내지 않음",
        waitingText.includes('다른 탭에서 질문을 처리하고 있어요') && !waitingText.includes('진행이 멈췄어요') && (await questionBox(waiting).inputValue()) === '' && (await askCount(waiting)) === 0,
        JSON.stringify({ text: waitingText.slice(0, 200), input: await questionBox(waiting).inputValue(), asks: await askCount(waiting) }));
      await waiting.getByText('답변 다른 탭 질문', { exact: true }).waitFor({ state: 'attached', timeout: 10000 }).catch(() => undefined);
      await waiting.waitForTimeout(300);
      check('[다른 탭 진행 중] 그 탭이 끝나면 안내가 닫히고 답변이 기록에 나타남',
        !(await mainText(waiting)).includes('다른 탭에서 질문을 처리하고 있어요') && (await titles(waiting)) === '["다른 탭 질문"]');
      await context.close();
    }
    {
      // 진행하던 탭을 닫아 알림이 끊기면: 기다리던 탭은 멈췄다고 알리고 질문을 되돌린다
      const context = await fresh(sessions.first);
      const runner = await openAsk({ context, origin, plan: [{ delay: 60000, event: { type: 'stage', stage: 'search' } }] });
      await questionBox(runner).fill('닫힌 탭 질문');
      await runner.keyboard.press('Enter');
      await runner.waitForTimeout(300);
      const waiting = await context.newPage();
      await waiting.clock.install();
      await waiting.goto(origin + '/ask');
      await waiting.waitForLoadState('networkidle');
      const before = (await mainText(waiting)).includes('다른 탭에서 질문을 처리하고 있어요');
      await runner.close();
      await waiting.clock.fastForward(20_000);
      await waiting.waitForTimeout(300);
      const after = await mainText(waiting);
      check('[진행 탭 닫힘] 알림이 끊기면 멈췄다고 알리고 질문을 입력칸에 되돌림',
        before && after.includes('진행이 멈췄어요') && (await questionBox(waiting).inputValue()) === '닫힌 탭 질문' && (await askCount(waiting)) === 0);
      await context.close();
    }
    {
      // 같은 탭을 새로고침하면 그 탭의 진행은 끝난 것이므로 이전처럼 멈췄다고 알린다
      const context = await fresh(sessions.first);
      const page = await openAsk({ context, origin, plan: [{ delay: 60000, event: { type: 'stage', stage: 'search' } }] });
      await questionBox(page).fill('새로고침 질문');
      await page.keyboard.press('Enter');
      await page.waitForTimeout(300);
      await page.reload();
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(300);
      const text = await mainText(page);
      check('[같은 탭 새로고침] 다른 탭 안내가 아니라 멈춤 안내, 질문 유지, 다시 보내지 않음',
        text.includes('진행이 멈췄어요') && !text.includes('다른 탭에서') && (await questionBox(page).inputValue()) === '새로고침 질문' && (await askCount(page)) === 0);
      await context.close();
    }
    {
      // 저장 실패: 화면 목록에는 계속 쌓인다
      const context = await fresh(sessions.first);
      await context.addInitScript((prefix) => {
        const original = Storage.prototype.setItem;
        Storage.prototype.setItem = function setItem(key, value) {
          if (String(key).startsWith(prefix)) throw new Error('quota');
          return original.call(this, key, value);
        };
      }, historyKeyPrefix);
      const page = await openAsk({ context, origin });
      await ask(page, '저장 실패 하나');
      await ask(page, '저장 실패 둘');
      check('[저장 실패] 화면 목록에 누적', (await titles(page)) === '["저장 실패 둘","저장 실패 하나"]');
      await context.close();
    }
    for (const broken of [
      { name: 'JSON 깨짐', value: '{bad' },
      { name: '기록 항목 null', value: { version: 3, savedAt: now(), entries: [null] } },
      { name: '답변 rows:[null]', value: { version: 3, savedAt: now(), entries: [entry({ id: 'broken', question: '깨진 기록',
        answer: { format: 'comparison', insufficient: false, notes: [], citations: [], summary: [], columns: [], rows: [null] } })] } },
    ]) {
      // 손상된 값: 오류 없이 무시하고, 키는 지우지 않으며, 다음 저장에서 덮어쓴다
      const context = await fresh(sessions.first);
      await seedStorage({ context, key: firstKey, value: broken.value });
      const errors = [];
      const page = await context.newPage();
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(origin + '/ask');
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(300);
      const kept = await page.evaluate((key) => localStorage.getItem(key) !== null, firstKey);
      await ask(page, '덮어쓰기');
      check('[손상: ' + broken.name + '] 오류 없이 무시, 키 유지, 다음 저장에서 덮어씀', errors.length === 0 && kept && (await stored(page, firstKey)).entries.length === 1, errors.join(' / '));
      await context.close();
    }
  }
}
