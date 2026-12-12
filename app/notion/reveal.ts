// 화면 위에 고정된 띠(data-sticky-banner)에 가리지 않도록 띠 높이만큼 여백을 두고 대상의 시작으로 스크롤한다.
// 이미 보이는 대상도 시작으로 맞추고, 움직임 줄이기 설정이면 애니메이션 없이 바로 이동한다. focus를 주면 스크롤 없이 포커스를 옮긴다.
export function revealStart(target: HTMLElement, focus?: HTMLElement | null) {
  const banner = document.querySelector<HTMLElement>('[data-sticky-banner]');
  target.style.scrollMarginTop = (banner?.offsetHeight ?? 0) + 12 + 'px';
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  target.scrollIntoView({ block: 'start', behavior: reduceMotion ? 'auto' : 'smooth' });
  focus?.focus({ preventScroll: true });
}
