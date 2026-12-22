// 가상 상태만 읽는 앱 서버를 별도 포트에 띄운다. 앱 코드는 고치지 않고, 상태 폴더와 환경 변수만 테스트용으로 준다.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { virtualState } from './fixtures.mjs';

const repository = fileURLToPath(new URL('../../../', import.meta.url));

// basePath를 주면 ABOUT_ME_BASE_PATH로 하위 경로에 띄운다. 돌려주는 base는 화면 주소 앞에 붙일 접두어다.
export async function startServer({ port, basePath = '' }) {
  const origin = 'http://127.0.0.1:' + port;
  const state = virtualState(origin, basePath);
  // 상태 폴더는 저장소 밖, 현재 사용자만 접근할 수 있어야 서버가 읽는다(mkdtemp는 0700으로 만든다).
  const stateDirectory = mkdtempSync(join(tmpdir(), 'about-me-ui-test-'));
  for (const [name, value] of Object.entries(state.files)) writeFileSync(join(stateDirectory, name), JSON.stringify(value), { mode: 0o600 });

  const output = [];
  const child = spawn(process.execPath, [join(repository, 'node_modules/next/dist/bin/next'), 'dev', '--hostname', '127.0.0.1', '--port', String(port)], {
    cwd: repository,
    // 실제 키나 토큰 없이 띄운다. 질문 API는 브라우저에서 가짜 응답으로 대신하므로 이 값은 '분석 설정됨' 표시에만 쓰인다.
    env: { ...process.env, ABOUT_ME_STATE_DIR: stateDirectory, ANTHROPIC_API_KEY: 'about-me-test-only', NEXT_TELEMETRY_DISABLED: '1', ABOUT_ME_BASE_PATH: basePath },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (chunk) => output.push(String(chunk)));
  child.stderr.on('data', (chunk) => output.push(String(chunk)));
  // 같은 폴더에서 다음 서버를 띄울 수 있도록 프로세스가 끝날 때까지 기다린 뒤 상태 폴더를 지운다.
  const stop = async () => {
    if (child.exitCode === null) {
      const exited = new Promise((resolve) => child.once('exit', resolve));
      child.kill();
      await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 10_000))]);
    }
    rmSync(stateDirectory, { recursive: true, force: true });
  };

  // 첫 화면이 열릴 때까지 기다린다. 같은 폴더에서 이미 next dev가 떠 있으면 시작에 실패하므로 출력을 그대로 알린다.
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) break;
    try {
      const response = await fetch(origin + basePath + '/ask');
      if (response.ok) return { origin, base: basePath, sessions: state.sessions, stop };
    } catch { /* 아직 뜨는 중 */ }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  await stop();
  throw new Error('테스트 서버를 띄우지 못했어요. 같은 폴더의 next dev를 끄고 다시 실행해 주세요.\n' + output.join('').slice(-800));
}
