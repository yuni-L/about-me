import type { ReactNode } from 'react';
import { formatDate } from './format';
import styles from './settings.module.css';

export type TimelineItem = { key: string; date?: string | null; content: ReactNode };

// 발견 홈의 '생각의 흐름'과 질문 답변의 타임라인이 함께 쓰는 시점 목록.
// 선은 목록(ol)의 ::before 한 줄로 그리고, 각 시점은 그 선 위에 원형 표식을 얹는다(PC 가로, 모바일 세로).
export function Timeline({ items, label }: { items: TimelineItem[]; label: string }) {
  return <ol className={styles.timeline} aria-label={label}>
    {items.map((item) => <li key={item.key}>
      <span className={styles.timelineMark} aria-hidden="true" />
      <div className={styles.timelineBody}>
        <span className={styles.findingDate}>{item.date ? formatDate(item.date) : '날짜 미상'}</span>
        {item.content}
      </div>
    </li>)}
  </ol>;
}
