import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const appDirectory = new URL('../../app/', import.meta.url).href;

// Next의 확장자 없는 서버 모듈 import를 Node 테스트에서도 해석한다.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.startsWith(appDirectory)) {
      if (specifier === 'next/server') return nextResolve('next/server.js', context);
      if (specifier.startsWith('.') && !/\.[a-z]+$/i.test(specifier)) {
        return nextResolve(specifier + '.ts', context);
      }
    }
    return nextResolve(specifier, context);
  },
  // 앱의 JSON import(예시 데이터)는 Next 번들러가 처리하므로, 테스트에서는 기본 내보내기 모듈로 읽는다.
  load(url, context, nextLoad) {
    if (url.startsWith(appDirectory) && url.endsWith('.json')) {
      return { format: 'module', source: 'export default ' + readFileSync(fileURLToPath(url), 'utf8'), shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

// 테스트마다 임시 상태만 읽고 쓴다. 실제 환경이나 네트워크로 넘어가는 경로는 열지 않는다.
const stateDirectory = mkdtempSync(join(tmpdir(), 'about-me-test-'));
process.env.ABOUT_ME_STATE_DIR = stateDirectory;
process.env.ANTHROPIC_API_KEY = 'about-me-test-only';
process.on('exit', () => rmSync(stateDirectory, { recursive: true, force: true }));

globalThis.fetch = async () => { throw new Error('Tests must provide a fetch fixture'); };
Socket.prototype.connect = function rejectNetworkConnection() {
  throw new Error('Server tests cannot open network connections');
};
