// 발견 홈의 고정 [독서노트에 질문하기] 확인 공용 도우미(실제 홈·예시 홈).
// 스크롤 전 숨김 → 원래 버튼이 화면 밖으로 나가면 표시(오른쪽 위, 고정 띠 아래) → 돌아오면 숨김, 그 사이 두 버튼이 동시에 보이는 순간이 없는지 본다.
export async function checkStickyAsk({ page, check, label, askPath }) {
  const original = page.viewportSize();
  // 스크롤할 수 있도록 화면 높이를 줄인다.
  await page.setViewportSize({ width: original.width, height: 420 });
  // 가상 노트가 적은 넓은 화면에서도 스크롤할 수 있도록 확인하는 동안만 아래 여백을 늘린다.
  await page.evaluate(() => {
    document.body.style.paddingBottom = '1200px';
    window.scrollTo(0, 0);
  });
  await page.waitForTimeout(200);
  const state = () => page.evaluate(() => {
    const sticky = document.querySelector('a[class*=stickyAsk]');
    const main = [...document.querySelectorAll('main a')].find((link) => link.innerText.trim() === '독서노트에 질문하기');
    const banner = document.querySelector('[data-sticky-banner]');
    const bannerBottom = banner ? banner.getBoundingClientRect().bottom : 0;
    const box = main.getBoundingClientRect();
    const style = getComputedStyle(sticky);
    const stickyBox = sticky.getBoundingClientRect();
    return {
      originalVisible: box.bottom > bannerBottom && box.top < window.innerHeight,
      stickyVisible: style.visibility === 'visible' && Number(style.opacity) > 0,
      stickyText: sticky.innerText.trim(), stickyHref: sticky.getAttribute('href'), mainHref: main.getAttribute('href'),
      stickyTop: Math.round(stickyBox.top), stickyRightGap: Math.round(window.innerWidth - stickyBox.right), bannerBottom: Math.round(bannerBottom),
      scrollable: document.documentElement.scrollHeight > window.innerHeight + 200,
    };
  });
  const before = await state();
  check(label + ' 스크롤 전에는 고정 버튼 숨김', before.originalVisible && !before.stickyVisible, JSON.stringify(before));
  // 조금씩 내리며 매 위치에서 두 버튼이 동시에 보이지 않는지 확인한다.
  let overlap = false;
  for (let y = 0; y <= 600; y += 30) {
    await page.evaluate((top) => window.scrollTo(0, top), y);
    await page.waitForTimeout(60);
    const current = await state();
    if (current.originalVisible && current.stickyVisible) overlap = true;
  }
  await page.waitForTimeout(250);
  const away = await state();
  check(label + ' 원래 버튼이 화면 밖이면 오른쪽 위에 같은 링크·문구로 표시(띠 아래)', away.scrollable && !away.originalVisible && away.stickyVisible
    && away.stickyText === '독서노트에 질문하기' && away.stickyHref === askPath && away.mainHref === askPath
    && away.stickyRightGap >= 0 && away.stickyRightGap <= 24 && away.stickyTop >= away.bannerBottom && away.stickyTop <= away.bannerBottom + 24, JSON.stringify(away));
  // 화면 폭이 바뀌어 고정 띠 높이가 달라져도 고정 버튼은 띠 아래에 있다.
  await page.setViewportSize({ width: original.width > 400 ? 1024 : 320, height: 420 });
  await page.waitForTimeout(250);
  const resized = await state();
  check(label + ' 화면 폭이 바뀌어도 띠 아래·오른쪽 위 유지', !resized.stickyVisible || (resized.stickyTop >= resized.bannerBottom && resized.stickyTop <= resized.bannerBottom + 24),
    JSON.stringify(resized));
  await page.setViewportSize({ width: original.width, height: 420 });
  await page.waitForTimeout(150);
  for (let y = 600; y >= 0; y -= 30) {
    await page.evaluate((top) => window.scrollTo(0, top), y);
    await page.waitForTimeout(60);
    const current = await state();
    if (current.originalVisible && current.stickyVisible) overlap = true;
  }
  const back = await state();
  check(label + ' 원래 버튼이 다시 보이면 고정 버튼 숨김', back.originalVisible && !back.stickyVisible, JSON.stringify(back));
  check(label + ' 두 버튼이 동시에 보이는 순간 없음', !overlap);
  await page.evaluate(() => { document.body.style.paddingBottom = ''; });
  await page.setViewportSize(original);
}
