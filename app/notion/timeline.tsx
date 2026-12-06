import type { CSSProperties, ReactNode } from 'react';
import { formatDate } from './format';
import styles from './settings.module.css';

export type TimelineItem = { key: string; date?: string | null; preview?: ReactNode; content: ReactNode };

// 발견 홈의 '생각의 흐름'과 질문 답변의 타임라인이 함께 쓰는 시점 목록.
// 같은 목록에서 화면 폭에 따라 한 방향으로만 그리며, 연결선은 첫 점과 마지막 점 사이에 둔다.
export function Timeline({ items, label }: { items: TimelineItem[]; label: string }) {
  if (!items.length) return null;
  return <ol className={styles.timeline} aria-label={label} style={{ '--timeline-count': items.length } as CSSProperties}>
    {items.map((item) => {
      const date = <span className={styles.findingDate}>{item.date ? formatDate(item.date) : '날짜 미상'}</span>;
      return <li key={item.key}>
        <span className={styles.timelineMark} aria-hidden="true" />
        <div className={styles.timelineBody}>
          {item.preview == null ? <>{date}{item.content}</> : <details className={styles.timelineDetails}>
            <summary>{date}<span className={styles.timelinePreview}>{item.preview}</span></summary>
            <div className={styles.timelineExpanded}>{item.content}</div>
          </details>}
        </div>
      </li>;
    })}
  </ol>;
}
