// 화면 날짜 표시. 홈과 질문 화면이 같은 규칙을 쓴다.

// 노트 날짜(YYYY-MM-DD)는 2024.03.05 형식으로 보여준다.
export function formatDate(value: string) {
  const matched = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return matched ? matched[1] + '.' + matched[2] + '.' + matched[3] : value;
}

// 분석 시각은 요약 바에서 'M월 D일'로 짧게 보여준다. 서버 첫 렌더와 브라우저가 자정 근처에서 다른 날짜를 내지 않도록 서울 시간으로 고정한다.
const monthDayFormat = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric' });
export function formatMonthDay(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  // ko-KR 숫자 형식은 '12. 6.'으로 나오므로 월·일 숫자만 꺼내 'M월 D일'로 조립한다.
  const parts = monthDayFormat.formatToParts(date);
  const month = parts.find((part) => part.type === 'month')?.value;
  const day = parts.find((part) => part.type === 'day')?.value;
  return month && day ? month + '월 ' + day + '일' : '';
}
