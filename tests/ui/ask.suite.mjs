// 질문 화면('/ask'): 키보드 제출, 실제 진행 이벤트 순서의 단계 표시, 취소·실패, 답변 제목, 타임라인 답변.
import { askCount, mainText, newContext, openAsk, questionBox, setPlan, viewports } from './support/browser.mjs';
import { fullPlan, noteIds, timelineAnswer } from './support/fixtures.mjs';

export async function runAskSuite({ browser, report, server }) {
  const { origin, sessions } = server;
  for (const view of viewports) {
    const check = (name, ok, detail) => report.check({ view: view.name, name, ok, detail });
    {
      // 키보드: 빈 질문·Shift+Enter·한글 조합 중 Enter는 보내지 않고, Enter는 보낸다
      const context = await newContext({ browser, origin, view, session: sessions.first });
      const page = await openAsk({ context, origin, plan: fullPlan() });
      const box = questionBox(page);
      await box.focus();
      await page.keyboard.press('Enter');
      check('[Enter] 빈 질문은 보내지 않음', (await askCount(page)) === 0);
      await box.fill('첫 줄');
      await page.keyboard.press('Shift+Enter');
      check('[Shift+Enter] 줄바꿈만 하고 보내지 않음', (await box.inputValue()) === '첫 줄\n' && (await askCount(page)) === 0);
      await box.evaluate((element) => {
        element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, isComposing: true }));
        element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, keyCode: 229 }));
      });
      check('[한글 조합] 조합 중 Enter(isComposing·keyCode 229)는 보내지 않음', (await askCount(page)) === 0);

      // 단계 표시: 화면에 나타난 진행 문구를 순서대로 모은다
      await page.evaluate(() => {
        window.__seen = [];
        new MutationObserver(() => {
          const steps = document.querySelector('ol[aria-label="진행 단계"]');
          const text = steps ? steps.innerText.replace(/\s+/g, ' ') : '';
          if (text && window.__seen.at(-1) !== text) window.__seen.push(text);
        }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
      });
      await box.fill('예전과 최근에\nAI를 어떻게 봤어?');
      await page.keyboard.press('Enter');
      await page.getByText('이 답변은 비교표로 보여 드려요').waitFor();
      const seen = (await page.evaluate(() => window.__seen)).join(' | ');
      const order = ['노트 2개를 골랐어요', '0 / 2', '1 / 2', '2 / 2', '답변 형식: 비교표로'].map((part) => seen.indexOf(part));
      check('[진행] 고른 노트 → 0/2 → 1/2 → 2/2 → 형식 확정 순서', (await askCount(page)) === 1 && order.every((position, index) => position >= 0 && (index === 0 || position > order[index - 1])), seen.slice(0, 300));
      check('[진행] 읽은 노트 칩이 받은 제목으로 갱신', seen.includes('2021.05.01 · 도구의 시대'));

      // 완성: 질문은 답변 위 제목, 입력칸 비움, 과정은 접힘
      const heading = await page.locator('section[class*=answer] h2').first().innerText();
      const trace = page.locator('details[class*=askTrace]');
      check('[완성] 질문이 답변 제목(h2), 입력칸 비움', heading === '예전과 최근에\nAI를 어떻게 봤어?' && (await box.inputValue()) === '');
      check("[완성] '어떻게 찾았나요'로 접힘", (await trace.count()) === 1 && !(await trace.evaluate((element) => element.open)));
      check('[주소] 질문 문장이 URL에 없음', page.url() === origin + '/ask');

      // 실패·취소: 입력칸에 질문 유지
      await setPlan(page, [{ delay: 30, event: { type: 'error', message: '가상 실패' } }]);
      await box.fill('실패할 질문');
      await page.keyboard.press('Enter');
      await page.getByText('가상 실패', { exact: true }).waitFor();
      check('[실패] 안내 표시, 입력칸에 질문 유지', (await box.inputValue()) === '실패할 질문');
      await setPlan(page, [{ delay: 3000, event: { type: 'stage', stage: 'search' } }]);
      await box.fill('취소할 질문');
      await page.keyboard.press('Enter');
      await page.getByRole('button', { name: '취소' }).click();
      await page.waitForTimeout(200);
      check('[취소] 요청 중단, 다시 보내지 않음, 입력칸에 질문 유지',
        await page.evaluate(() => window.__aborted === true) && (await askCount(page)) === 3 && (await box.inputValue()) === '취소할 질문' && (await mainText(page)).includes('질문을 취소했어요'));
      await context.close();
    }
    {
      // 고른 노트 0개: 읽기·답변 단계 없이 근거 부족 답변
      const context = await newContext({ browser, origin, view, session: sessions.first });
      const page = await openAsk({ context, origin, plan: [
        { delay: 30, event: { type: 'stage', stage: 'search' } }, { delay: 30, event: { type: 'selected', notes: [] } },
        { delay: 30, event: { type: 'format', format: 'text' } },
        { delay: 30, event: { type: 'answer', answer: { format: 'text', insufficient: true, notes: [], citations: [], paragraphs: ['근거가 충분하지 않아요.'] } } },
      ] });
      await questionBox(page).fill('없는 주제');
      await page.keyboard.press('Enter');
      await page.getByText('근거 부족').waitFor();
      await page.locator('details[class*=askTrace] summary').click();
      const steps = await page.locator('ol[aria-label="찾은 과정"]').innerText();
      check('[노트 0개] 찾지 못함 안내, 본문 읽기·답변 만들기 단계 없음', steps.includes('관련 노트를 찾지 못했어요') && !steps.includes('본문 읽기') && !steps.includes('답변 만들기'), steps);
      await context.close();
    }
    {
      // 타임라인 답변: 선 한 줄 위 표식, 인용은 시점 안에, 같은 노트 링크 중복 없음
      const context = await newContext({ browser, origin, view, session: sessions.first });
      const cited = { ...timelineAnswer, notes: [...timelineAnswer.notes, { id: noteIds.middle, title: '세 번째 노트', date: '2023-03-02', address: 'https://www.notion.so/' + noteIds.middle }],
        citations: [{ note: noteIds.early, quote: '가상 인용 하나' }, { note: noteIds.late, quote: '가상 인용 둘' }, { note: noteIds.middle, quote: '가상 인용 셋' }] };
      const page = await openAsk({ context, origin, plan: [{ delay: 30, event: { type: 'answer', answer: cited } }] });
      await questionBox(page).fill('변화');
      await page.keyboard.press('Enter');
      await page.getByText('이 답변은 타임라인으로 보여 드려요').waitFor();
      const answer = await page.evaluate(() => {
        const section = document.querySelector('section[class*=answer]');
        const list = section.querySelector('ol[aria-label="시점별 생각"]');
        return { links: [...section.querySelectorAll('a')].map((link) => link.textContent), pointQuotes: list.querySelectorAll('q').length,
          sourceLists: section.querySelectorAll('ol[aria-label="출처"]').length, marks: list.querySelectorAll('[class*=timelineMark]').length,
          line: getComputedStyle(list, '::before').content !== 'none' };
      });
      check('[타임라인 답변] 표식 2개와 선, 인용은 시점 안, 나머지 출처 1건, 링크 중복 없음',
        answer.marks === 2 && answer.line && answer.pointQuotes === 2 && answer.sourceLists === 1 && answer.links.length === 3 && new Set(answer.links).size === 3, JSON.stringify(answer));
      await context.close();
    }
    {
      // 질문할 수 없는 상태: 연결 없음 안내, 입력 잠금
      const context = await newContext({ browser, origin, view });
      const page = await openAsk({ context, origin });
      check('[연결 없음] 연결 안내, 입력칸 잠금', (await mainText(page)).includes('먼저 Notion 독서노트를 연결해 주세요') && await questionBox(page).isDisabled());
      await context.close();
    }
  }
}
