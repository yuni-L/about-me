// 질문 기록 저장 키. v3(질문 기록 10건)부터 접두어를 바꿔, 이전 1건 형식(v2)과 섞이지 않게 한다.
const storagePrefix = 'about-me-ask:v3:';
const legacyPrefix = 'about-me-ask:v2:';
const previousStorageKey = 'about-me-ask-last';
// 연결이 끝났음을 다른 탭에 알리는 값. 기록 키 삭제(손상 정리 등)와 구분하려고 따로 둔다.
export const questionDisconnectKey = 'about-me-ask:disconnected';
// 예시 둘러보기의 질문 기록 연결 값. 실제 연결과 섞이지 않고, 실제 화면의 정리에서도 지우지 않는다.
export const demoQuestionIdentity = 'demo';

// 서버가 발급한 불투명한 연결 값으로 질문 기록을 구분한다.
export function questionStorageKey(identity: string) {
  return storagePrefix + identity;
}

export function legacyQuestionStorageKey(identity: string) {
  return legacyPrefix + identity;
}

// 만료되거나 끊긴 연결의 기록만 제거하고, 같은 연결로 열린 다른 탭에 연결이 끝났다고 알린다.
// 다른 탭에서 다시 연결한 계정의 기록은 건드리지 않는다.
export function removeQuestionStorage(identity: string) {
  try {
    localStorage.removeItem(questionStorageKey(identity));
    localStorage.removeItem(legacyQuestionStorageKey(identity));
    localStorage.setItem(questionDisconnectKey, JSON.stringify({ identity, at: Date.now() }));
  } catch { /* 저장소를 쓸 수 없으면 복원도 생략한다. */ }
}

// 서버에서 현재 연결을 확인한 화면에서만 호출한다. 이 기능이 만든 키 중 현재 연결이 아닌 것만 정리한다.
// 연결이 살아 있으면 현재 연결의 기록은 남고, 다른 계정으로 다시 연결하기 전의 기록만 지워진다.
export function clearObsoleteQuestionStorage(identity?: string) {
  try { sessionStorage.removeItem(previousStorageKey); } catch { /* 이전 저장소를 열 수 없어도 현재 기록은 정리한다. */ }
  try {
    const keep = [questionStorageKey(demoQuestionIdentity), ...(identity ? [questionStorageKey(identity), legacyQuestionStorageKey(identity)] : [])];
    for (let index = localStorage.length - 1; index >= 0; index--) {
      const key = localStorage.key(index);
      if (key && (key.startsWith(storagePrefix) || key.startsWith(legacyPrefix)) && !keep.includes(key)) localStorage.removeItem(key);
    }
  } catch { /* 저장소가 제한된 브라우저에서도 화면은 계속 작동한다. */ }
}

// 서버의 questionNoteKeys와 같은 방식(연결 값과 노트 ID의 SHA-256)으로 노트를 해시한다. 원래 노트 ID 목록은 서버에서 받지 않는다.
export async function questionNoteKey({ identity, noteId }: { identity: string; noteId: string }) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([identity, noteId])));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}
