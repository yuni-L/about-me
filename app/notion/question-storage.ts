const storagePrefix = 'about-me-ask:v2:';
const previousStorageKey = 'about-me-ask-last';

// 서버가 발급한 불투명한 연결 값으로 마지막 질문을 구분한다.
export function questionStorageKey(identity: string) {
  return storagePrefix + identity;
}

// 만료되거나 끊긴 연결의 기록만 제거한다. 다른 탭에서 다시 연결한 계정의 기록은 건드리지 않는다.
export function removeQuestionStorage(identity: string) {
  try { localStorage.removeItem(questionStorageKey(identity)); } catch { /* 저장소를 쓸 수 없으면 복원도 생략한다. */ }
}

// 서버에서 현재 연결을 확인한 화면에서만 호출한다. 이 기능이 만든 키만 정리한다.
export function clearObsoleteQuestionStorage(identity?: string) {
  try { sessionStorage.removeItem(previousStorageKey); } catch { /* 이전 저장소를 열 수 없어도 현재 기록은 정리한다. */ }
  try {
    const keep = identity && questionStorageKey(identity);
    for (let index = localStorage.length - 1; index >= 0; index--) {
      const key = localStorage.key(index);
      if (key?.startsWith(storagePrefix) && key !== keep) localStorage.removeItem(key);
    }
  } catch { /* 저장소가 제한된 브라우저에서도 화면은 계속 작동한다. */ }
}
