import type { NextRequest } from 'next/server';
import * as z from 'zod/v4';
import { claudeQuestionGenerator } from '../../../notion/answer-generator';
import { browserSession, isSameOriginRequest, loopbackOrigin, privateHeaders } from '../../../notion/http';
import { askReadiness, maximumQuestionLength, questionConnectionHeader } from '../../../notion/question-contract';
import { discoveryScope, questionScope } from '../../../notion/discovery-scope';
import { runQuestion } from '../../../notion/question-runtime';
import { summarizeSession } from '../../../notion/session';

export const runtime = 'nodejs';

const questionInput = z.strictObject({
  question: z.string().trim().min(1).max(maximumQuestionLength),
  discoveryId: z.string().max(128).optional(),
});
const readinessMessages = {
  disconnected: '독서노트에 질문하려면 Notion을 연결해 주세요.',
  expired: 'Notion 연결이 만료됐어요. 다시 연결해 주세요.',
  'no-result': '질문하기 전에 독서노트를 분석해 주세요.',
  'analysis-unconfigured': '분석 설정이 필요해요.',
};

function rejectRequest(status: number, message: string) {
  return Response.json({ message }, { status, headers: privateHeaders });
}

// 쿠키와 출처를 검사한 뒤에만 질문을 실행한다. 질문은 URL이나 세션 데이터에 넣지 않는다.
export async function POST(request: NextRequest) {
  const origin = loopbackOrigin(request);
  if (!origin || !isSameOriginRequest(request, origin)) return rejectRequest(403, '같은 앱 화면에서 다시 시도해 주세요.');
  if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') ?? '')) {
    return rejectRequest(415, '질문 요청 형식을 확인해 주세요.');
  }
  const requestBody = await request.text().catch(() => '');
  if (requestBody.length > 4096) return rejectRequest(413, '질문이 너무 길어요.');
  let payload: unknown;
  try { payload = JSON.parse(requestBody); } catch { return rejectRequest(400, '질문을 읽지 못했어요.'); }
  const input = questionInput.safeParse(payload);
  if (!input.success) return rejectRequest(400, '질문을 1~500자로 적어 주세요.');

  const session = browserSession({ request, origin });
  const summary = summarizeSession(session);
  const readiness = askReadiness(summary);
  // 이전 연결을 보고 있는 탭에서 쿠키만 새 연결로 바뀐 경우에는 새 계정에서 질문을 실행하지 않는다.
  const screenConnection = request.headers.get(questionConnectionHeader);
  if (screenConnection !== null && screenConnection !== summary.questionStorage?.identity) {
    return Response.json({ message: 'Notion 연결이 바뀌었어요. 페이지를 다시 열어 주세요.', connectionInvalidated: true },
      { status: 409, headers: privateHeaders });
  }
  const result = summary.latestReading;
  const { discoveryId } = input.data;
  if (discoveryId !== undefined && (!session || !result || !discoveryScope({ result, session, discoveryId }))) {
    return Response.json({ message: '현재 범위에서 이 발견의 근거를 찾지 못해 자유 질문으로 이동했어요.', discoveryUnavailable: true,
      connectionInvalidated: !summary.questionStorage || undefined }, { status: 404, headers: privateHeaders });
  }
  if (readiness !== 'ready') {
    return Response.json({ message: readinessMessages[readiness], connectionInvalidated: !summary.questionStorage || undefined },
      { status: 409, headers: privateHeaders });
  }
  if (!session || !result || !questionScope({ result, session }).size) {
    return rejectRequest(409, '지금 연결한 주소에서 물어볼 노트를 찾지 못했어요. 독서노트 관리에서 다시 분석해 주세요.');
  }
  if (session.busy || (session.authorization && session.authorization.expiresAt > Date.now())) {
    return rejectRequest(409, '진행 중인 작업이 끝난 뒤 다시 시도해 주세요.');
  }

  // 네트워크가 끊기거나 응답 소비가 취소되면 같은 신호를 Notion·Claude 호출에 전달한다.
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, request.signal]);
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(response) {
      void runQuestion({ session, result, question: input.data.question, discoveryId, signal, generator: claudeQuestionGenerator,
        emit(event) {
          if (!signal.aborted) response.enqueue(encoder.encode(JSON.stringify(event) + '\n'));
        },
      }).finally(() => {
        if (!controller.signal.aborted) response.close();
      });
    },
    cancel() { controller.abort(); },
  });
  return new Response(stream, { headers: { ...privateHeaders, 'Content-Type': 'application/x-ndjson; charset=utf-8' } });
}
