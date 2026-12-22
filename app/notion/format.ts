// 화면 날짜 표시. 홈과 질문 화면이 같은 규칙을 쓴다.

// 노트 날짜(YYYY-MM-DD)는 2024.03.05 형식으로 보여준다.
export function formatDate(value: string) {
  const matched = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return matched ? matched[1] + '.' + matched[2] + '.' + matched[3] : value;
}

const millisecondsPerDay = 24 * 60 * 60 * 1000;
const staleReadingDays = 7;

const readingDayFormat = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' });
const readingTimeFormat = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: 'numeric', minute: '2-digit', hour12: true });

// 오늘·어제는 서울의 날짜로 비교하고, 다른 날은 날짜와 시각을 함께 보여준다.
export function formatReadingTime(value: string, now = new Date()) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const day = readingDayFormat.format(date);
  const yesterday = new Date(now.getTime() - millisecondsPerDay);
  const label = day === readingDayFormat.format(now) ? '오늘'
    : day === readingDayFormat.format(yesterday) ? '어제'
      : readingDayFormat.formatToParts(date).filter(({ type }) => type !== 'literal').map(({ value }) => value).join('.');
  return label + ' ' + readingTimeFormat.format(date);
}

// 서울 시각의 분석 완료 시점부터 24시간이 온전히 지난 횟수를 센다.
export function formatStaleReadingBadge(value: string, now = new Date()) {
  const elapsedDays = Math.floor((now.getTime() - Date.parse(value)) / millisecondsPerDay);
  return elapsedDays >= staleReadingDays ? '분석한 지 ' + elapsedDays + '일' : undefined;
}
