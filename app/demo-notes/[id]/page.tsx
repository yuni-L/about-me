import { notFound } from 'next/navigation';
import { css, NoteDate, NoteExcerpt } from '../../archive-views';
import { notes } from '../../demo-notes';

export function generateStaticParams() {
  return Object.keys(notes).map((id) => ({ id }));
}

export const dynamicParams = false;

export default async function DemoNotePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const note = notes[id];
  if (!note) notFound();
  return <main className={css('main', 'inner')}>
    <article className={css('page', 'narrow', 'disc')}>
      <div><p className={css('label')}>가상 독서노트 · 시안 원문</p><h1>『{note.title}』</h1></div>
      <div><NoteDate note={note} large /><p className={css('fine')}>{note.kind}</p></div>
      <NoteExcerpt note={note} />
    </article>
  </main>;
}
