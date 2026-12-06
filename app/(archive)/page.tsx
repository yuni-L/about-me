import type { Metadata } from 'next';
import { NotionSettings } from '../notion/settings';

export const metadata: Metadata = {
  title: 'Notion 독서노트 연결 · about-me',
  referrer: 'no-referrer',
};

export default function Home() {
  return <NotionSettings />;
}
