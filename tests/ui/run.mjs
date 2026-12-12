// 화면 가상 스위트 진입 파일: npm run test:ui
// 가상 상태로 앱 서버를 띄우고, 설치된 Chrome으로 PC 1280·모바일 390에서 홈·독서노트 관리·질문·질문 기록·예시 둘러보기를 확인한다.
import { createReport, launchBrowser } from './support/browser.mjs';
import { startServer } from './support/server.mjs';
import { runPickerSuite } from './picker.suite.mjs';
import { runHomeSuite } from './home.suite.mjs';
import { runAskSuite } from './ask.suite.mjs';
import { runHistorySuite } from './history.suite.mjs';
import { runBasePathSuite } from './base-path.suite.mjs';
import { runDemoSuite } from './demo.suite.mjs';

const port = Number(process.env.ABOUT_ME_UI_TEST_PORT ?? 4391);
const report = createReport();
let browser;
let server;
let crashed;
try {
  // 루트에 띄운 앱으로 전체 스위트를 돌린 뒤, 같은 폴더에서 하위 경로(/about-me)로 다시 띄워 경로 스위트를 돌린다.
  // Chrome이 없어 브라우저를 열지 못해도 아래 finally에서 띄운 서버를 반드시 끈다.
  server = await startServer({ port });
  browser = await launchBrowser();
  for (const suite of [runHomeSuite, runPickerSuite, runAskSuite, runHistorySuite, runDemoSuite]) await suite({ browser, report, server });
  await server.stop();
  server = await startServer({ port, basePath: '/about-me' });
  await runBasePathSuite({ browser, report, server });
} catch (error) {
  crashed = error;
} finally {
  await browser?.close();
  await server?.stop();
}
const { total, failures } = report.summary();
// 오류로 중단되면 남은 확인을 돌리지 못했으므로 요약에 함께 알린다.
console.log('TOTAL ' + total + ' FAIL ' + failures.length + (crashed ? ' — 오류로 중단됨(끝까지 실행하지 못함)' : ''));
if (crashed) console.error(crashed);
process.exit(failures.length || crashed ? 1 : 0);
