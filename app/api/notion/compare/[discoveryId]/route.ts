import type { NextRequest } from 'next/server';
import { compareDiscovery } from '../../../../notion/comparison-runtime';
import type { CompareResponse } from '../../../../notion/discovery-contract';
import { discoveryScope } from '../../../../notion/discovery-scope';
import { browserSession, isSameOriginRequest, loopbackOrigin, privateHeaders } from '../../../../notion/http';
import { questionConnectionHeader } from '../../../../notion/question-contract';
import { summarizeSession } from '../../../../notion/session';

export const runtime = 'nodejs';

function json(body: CompareResponse, status: number) {
  return Response.json(body, { status, headers: privateHeaders });
}

// 경로의 발견 ID를 현재 브라우저 세션과 대조한 뒤 서버가 추천한 두 기록만 비교한다.
export async function POST(request: NextRequest, { params }: { params: Promise<{ discoveryId: string }> }) {
  const origin = loopbackOrigin(request);
  if (!origin || !isSameOriginRequest(request, origin)) return json({ message: '같은 앱 화면에서 다시 시도해 주세요.' }, 403);
  const { discoveryId } = await params;
  const session = browserSession({ request, origin });
  const summary = summarizeSession(session);
  const connection = request.headers.get(questionConnectionHeader);
  if (connection !== null && connection !== summary.questionStorage?.identity) {
    return json({ message: 'Notion 연결이 바뀌었어요. 발견 화면에서 다시 열어 주세요.', connectionInvalidated: true }, 409);
  }
  if (!session?.tokens || !summary.latestReading) return json({ message: '현재 연결에서 비교할 발견을 찾지 못했어요.', discoveryUnavailable: true }, 404);
  if (session.busy || (session.authorization && session.authorization.expiresAt > Date.now())) {
    return json({ message: '진행 중인 작업이 끝난 뒤 다시 시도해 주세요.' }, 409);
  }
  const selected = discoveryScope({ result: summary.latestReading, session, discoveryId });
  if (!selected) return json({ message: '현재 연결에서 비교할 발견을 찾지 못했어요.', discoveryUnavailable: true }, 404);
  const comparison = await compareDiscovery({ session, ...selected, signal: request.signal });
  return json(comparison.body, comparison.status);
}
