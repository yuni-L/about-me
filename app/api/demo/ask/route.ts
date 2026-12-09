import type { NextRequest } from 'next/server';
import * as z from 'zod/v4';
import { claudeQuestionGenerator } from '../../../notion/answer-generator';
import { cookiePath } from '../../../notion/base-path';
import { demoQuestionSource } from '../../../notion/demo/demo-data';
import { demoBrowserId, demoClientKey, demoCookie, demoLimitMessage, newDemoBrowserId, refundDemoQuestion, takeDemoQuestion } from '../../../notion/demo/demo-quota';
import { appOrigin, isSameOriginRequest, isSecureOrigin } from '../../../notion/public-access';
import { answerQuestion } from '../../../notion/question-pipeline';
import { demoRemainingHeader, maximumQuestionLength } from '../../../notion/question-contract';

export const runtime = 'nodejs';

// 예시 둘러보기의 자유 질문. 사용자 세션·Notion 연결은 읽지 않고, 예시 노트를 출처로 실제 질문 파이프라인을 돌린다.
// 브라우저·접속 주소·서버 전체 횟수를 먼저 차감하고, 서버·Claude 실패로 답하지 못하면 돌려준다(사용자 취소는 차감 유지).

const privateHeaders = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };
const questionInput = z.strictObject({ question: z.string().trim().min(1).max(maximumQuestionLength) });

function rejectRequest({ status, message, extra, headers }: { status: number; message: string; extra?: Record<string, unknown>; headers?: Record<string, string> }) {
  return Response.json({ message, ...extra }, { status, headers: { ...privateHeaders, ...headers } });
}

export async function POST(request: NextRequest) {
  const origin = appOrigin(request);
  if (!origin || !isSameOriginRequest(request, origin)) return rejectRequest({ status: 403, message: '같은 앱 화면에서 다시 시도해 주세요.' });
  if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') ?? '')) return rejectRequest({ status: 415, message: '질문 요청 형식을 확인해 주세요.' });
  const requestBody = await request.text().catch(() => '');
  if (requestBody.length > 4096) return rejectRequest({ status: 413, message: '질문이 너무 길어요.' });
  let payload: unknown;
  try { payload = JSON.parse(requestBody); } catch { return rejectRequest({ status: 400, message: '질문을 읽지 못했어요.' }); }
  const input = questionInput.safeParse(payload);
  if (!input.success) return rejectRequest({ status: 400, message: '질문을 1~500자로 적어 주세요.' });
  if (!process.env.ANTHROPIC_API_KEY) return rejectRequest({ status: 503, message: '분석 설정이 필요해요.' });

  // 이 브라우저의 예시 ID가 없으면 새로 만들어 응답 쿠키로 준다.
  const existing = demoBrowserId(request.cookies.get(demoCookie)?.value);
  const browserId = existing ?? newDemoBrowserId();
  const cookieHeaders: Record<string, string> = existing ? {} : { 'Set-Cookie': demoCookie + '=' + browserId + '; Path=' + cookiePath()
    + '; Max-Age=' + 30 * 24 * 60 * 60 + '; HttpOnly; SameSite=Lax' + (isSecureOrigin(origin) ? '; Secure' : '') };
  const requester = { browserId, clientKey: demoClientKey(request.headers) };
  const taken = takeDemoQuestion(requester);
  if (!taken.ok) return rejectRequest({ status: 429, message: demoLimitMessage, extra: { demoLimit: true }, headers: { ...cookieHeaders, [demoRemainingHeader]: '0' } });

  const { scope, findings, readNote } = demoQuestionSource();
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, request.signal]);
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(response) {
      void answerQuestion({
        question: input.data.question, scope, findings, focused: false, scopeKey: 'demo', signal, generator: claudeQuestionGenerator,
        // 오류는 답하지 못한 것이므로 횟수를 돌려주고, 돌려준 뒤의 남은 횟수를 함께 보낸다(사용자 취소는 보내지 않으므로 차감 유지).
        emit(event) {
          if (signal.aborted) return;
          const sent = event.type === 'error' ? { ...event, remaining: refundDemoQuestion(requester) } : event;
          response.enqueue(encoder.encode(JSON.stringify(sent) + '\n'));
        },
        // 예시 노트 본문은 메모리에 있으므로 Notion을 부르지 않고 바로 건넨다.
        readNotes: async ({ selected, start, onProgress }) => {
          start();
          return selected.map((note, index) => {
            onProgress(index + 1, note);
            return readNote(note);
          });
        },
      }).finally(() => {
        if (!controller.signal.aborted) response.close();
      });
    },
    cancel() { controller.abort(); },
  });
  return new Response(stream, { headers: { ...privateHeaders, ...cookieHeaders, [demoRemainingHeader]: String(taken.remaining),
    'Content-Type': 'application/x-ndjson; charset=utf-8' } });
}
