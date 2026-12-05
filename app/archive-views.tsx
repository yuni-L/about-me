import type { ButtonHTMLAttributes, CSSProperties, FormEvent, ReactNode } from 'react';
import {
  changePair, coverageStats, demoTotal, discoveries, excludedCount, freeQuestions,
  isReadable, notes, timeline, topicsFor, workPair,
} from './demo-notes';
import type { Answer, Coverage, Discovery, Note, Scenario } from './demo-notes';
import styles from './archive.module.css';

export function css(...names: (string | false | undefined)[]) {
  return names.filter(Boolean).map((name) => styles[name as string]).join(' ');
}

const iconPaths = {
  arrow: 'M3 8h10M9 4l4 4-4 4',
  external: 'M6 3H3v10h10v-3M9 3h4v4M13 3L7 9',
  back: 'M13 8H3M7 4L3 8l4 4',
  ask: 'M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z',
};

export function Icon({ name }: { name: keyof typeof iconPaths }) {
  return <svg className={styles.ic} viewBox="0 0 16 16" aria-hidden="true">
    <path d={iconPaths[name]} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
}

export function Button({ tone = 'ghost', small, wide, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & {
  tone?: 'ghost' | 'outline' | 'primary' | 'sug';
  small?: boolean;
  wide?: boolean;
}) {
  return <button type="button" {...props} className={css('btn', tone, small && 'sm', wide && 'wide', props.className)} />;
}

export function Status({ children, warn = false }: { children: ReactNode; warn?: boolean }) {
  return <p className={css('notice', warn && 'warn')} role="status">{children}</p>;
}

export function DemoScenario({ value, onChange }: { value: Scenario; onChange: (value: Scenario) => void }) {
  return <label className={styles['demo-ctl']}>
    <span>데모 분석 상태</span>
    <span className={styles['demo-select']}>
      <select value={value} onChange={(event) => onChange(event.currentTarget.value as Scenario)}>
        <option value="normal">전체 분석</option>
        <option value="partial">부분 분석</option>
        <option value="empty">빈 독서노트</option>
        <option value="failure">분석 실패</option>
      </select>
    </span>
  </label>;
}

export function StartView({ connected, scenario, connect, analyze, ask, changeScenario }: {
  connected: boolean;
  scenario: Scenario;
  connect: () => void;
  analyze: () => void;
  ask: () => void;
  changeScenario: (value: Scenario) => void;
}) {
  return <>
    <div className={styles.intro}>
      <h1 tabIndex={-1}>내 독서노트에서<br />생각의 흐름 찾기</h1>
      <p className={styles.lead}>연결한 노트 전체를 읽고 오래 붙든 관심사와 달라진 관점을 날짜와 근거로 보여드려요.</p>
    </div>
    <div className={styles['start-grid']}>
      <section className={styles['panel-card']} aria-label="독서노트 분석">
        <p className={styles.label}>독서노트 분석</p>
        <div className={css('step-line', connected && 'done')}>
          <span className={styles.num} aria-hidden="true">1</span>
          <div>
            <p className={styles['step-title']}>{connected ? '『독서노트』 데이터베이스 연결됨' : '독서노트가 모인 곳 연결'}</p>
            <p className={styles.sub}>{connected
              ? scenario === 'empty' ? '노트 0건 · 읽기 전용' : '노트 48건 · 2022.03 – 2025.11 · 읽기 전용'
              : '데이터베이스나 상위 페이지 한 곳. 이 화면은 가상 독서노트를 연결해요.'}</p>
          </div>
        </div>
        {!connected && <Button tone="outline" wide onClick={connect}>데모 독서노트 연결</Button>}
        <div className={styles['step-line']}>
          <span className={styles.num} aria-hidden="true">2</span>
          <div>
            <p className={styles['step-title']}>노트 전체 분석</p>
            <p className={styles.sub}>{connected && scenario !== 'empty' ? '48건을 읽고 관심사와 생각의 흐름을 정리해요.' : connected ? '연결한 곳의 기록을 확인해요.' : '연결하면 시작할 수 있어요.'}</p>
          </div>
        </div>
        <Button tone="primary" wide disabled={!connected} onClick={analyze}>독서노트 전체 분석</Button>
      </section>
      <section className={css('panel-card', 'quiet')} aria-label="바로 질문하기">
        <p className={styles.label}>바로 질문하기</p>
        <p className={styles['step-title']}>분석을 기다리지 않아도 돼요</p>
        <p className={styles.sub}>연결한 독서노트 전체에서 근거를 찾아 답해요.</p>
        <p className={styles.example}>예: {freeQuestions[0]}</p>
        <Button tone="outline" wide onClick={ask}>자유 질문</Button>
      </section>
    </div>
    <DemoScenario value={scenario} onChange={changeScenario} />
  </>;
}

const analysisSteps = ['기록 목록 확인', '노트 본문 읽기', '관심사와 생각의 흐름 종합', '출처·날짜·형식 검증'];

export function ProgressView({ step, scenario, refreshing, cancel }: {
  step: number; scenario: Scenario; refreshing: boolean; cancel: () => void;
}) {
  const { found, read } = coverageStats(scenario === 'partial' ? 'partial' : 'normal');
  const listed = step > 0 && scenario !== 'empty' ? found : 0;
  const readNow = scenario === 'empty' ? 0 : step > 1 ? read : 0;
  const excluded = readNow > 0 ? excludedCount : 0;
  const percent = (step + 1) * 20;
  return <>
    <div>
      <p className={styles.label}>{refreshing ? '다시 분석' : '첫 분석'}</p>
      <h1 tabIndex={-1}>독서노트를 읽고 있어요</h1>
    </div>
    {refreshing && <Status>새 결과의 검증을 마치면 기존 발견을 바꿔요.</Status>}
    <div className={styles.bar} role="progressbar" aria-label="데모 분석 진행률" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
      <span style={{ width: percent + '%' }} />
    </div>
    <dl className={styles.counts}>
      <div><dt>목록에서 찾음</dt><dd>{listed}</dd></div>
      <div><dt>본문 읽음</dt><dd>{readNow}</dd></div>
      <div><dt>제외</dt><dd>{excluded}</dd></div>
    </dl>
    <ol className={styles.psteps} aria-label="데모 분석 단계">
      {analysisSteps.map((label, index) => (
        <li className={css('pstep', index < step ? 'done' : index === step ? 'active' : 'wait')} key={label} aria-current={index === step ? 'step' : undefined}>
          <span className={styles.pdot} aria-hidden="true" /><span className={styles.grow}>{label}</span>
          <span className={styles.pstate}>{index < step ? '완료' : index === step ? '진행 중' : '대기'}</span>
        </li>
      ))}
    </ol>
    <Button onClick={cancel}>분석 취소</Button>
  </>;
}

export function QuestionForm({ value, onChange, onSubmit, placeholder, short, busy }: {
  value: string; onChange: (text: string) => void; onSubmit: (question: string) => void;
  placeholder: string; short?: boolean; busy?: boolean;
}) {
  function submit(event: FormEvent) {
    event.preventDefault();
    if (value.trim() && !busy) onSubmit(value);
  }
  return <form className={styles.askline} onSubmit={submit}>
    <label className={styles.grow}>
      <span className={styles.sr}>질문 입력</span>
      <input value={value} onChange={(event) => onChange(event.currentTarget.value)} placeholder={placeholder} autoComplete="off" enterKeyHint="send" />
    </label>
    <Button type="submit" tone="primary" disabled={!value.trim() || busy}>{short ? '질문' : '질문하기'}</Button>
  </form>;
}

export function DiscoveriesView({ coverage, analyzedAt, availableDiscoveries, compare, follow, openNote, openTopic, refresh, changeConnection, questionForm }: {
  coverage: Coverage; analyzedAt: string; availableDiscoveries: readonly Discovery[]; compare: () => void; follow: (value: Discovery) => void;
  openNote: (id: string) => void; openTopic: (key: string) => void; refresh: () => void; changeConnection: () => void;
  questionForm: ReactNode;
}) {
  const { read } = coverageStats(coverage);
  const points = timeline.filter(({ id }) => isReadable(id, coverage));
  const topics = topicsFor(coverage);
  const max = topics[0].ids.length;
  return <>
    <div className={styles['home-head']}>
      <div>
        <p className={styles.label}>『독서노트』 분석 결과</p>
        <h1 tabIndex={-1}>당신의 독서노트에서 찾은 발견</h1>
      </div>
      <div className={styles.status}>
        <p><strong>읽은 기록 {read}건</strong><span className={styles.sep} aria-hidden="true" />제외 {excludedCount}건
          <span className={styles.sep} aria-hidden="true" />최근 분석 {analyzedAt}</p>
        <Button small onClick={refresh}>다시 분석</Button>
      </div>
    </div>
    {coverage === 'partial' && <Status warn><strong className={styles['warn-t']}>부분 분석</strong> · {demoTotal}건 중 {read}건을 읽었어요. 타임라인과 주제 막대는 읽은 {read}건을 반영해요.</Status>}
    {questionForm}
    <div className={styles.discs}>
      {availableDiscoveries.includes('change') && <article className={styles.disc}>
        <p className={css('kind', 'change')}>생각의 흐름</p>
        <h2 className={styles['disc-title']}>{discoveries.change.title}</h2>
        <div className={styles.viz}>
          <ol className={styles.flow} aria-label="대표 시점 타임라인" style={{ '--n': points.length } as CSSProperties}>
            {points.map(({ id, headline }) => {
              const note = notes[id];
              return <li key={id}><button type="button" className={styles['flow-pt']} onClick={() => openNote(id)} aria-label={note.date + ' 『' + note.title + '』 근거 미리보기'}>
                <span className={styles['flow-dot']} aria-hidden="true" />
                <time className={styles['flow-date']} dateTime={note.date.replaceAll('.', '-')}>{note.date}</time>
                <span className={styles['flow-kind']}>{note.kind}</span>
                <span className={styles['flow-view']}>{headline}</span>
              </button></li>;
            })}
          </ol>
          <p className={styles.fine}>날짜가 확인된 대표 기록을 이었어요.</p>
        </div>
        <div className={styles['disc-meta']}>
          <span className={styles['date-range']}>{notes[points[0].id].date.slice(0, 7)} <Icon name="arrow" /> {notes[points.at(-1)!.id].date.slice(0, 7)}</span>
          <span className={styles.sep} aria-hidden="true" />근거 {points.length}건
        </div>
        <div className={styles['disc-actions']}>
          <Button tone="primary" small onClick={compare}>근거 비교</Button>
          <Button tone="outline" small onClick={() => follow('change')}>이어 묻기</Button>
        </div>
      </article>}
      {availableDiscoveries.includes('interest') && <article className={styles.disc}>
        <p className={css('kind', 'interest')}>반복 관심사</p>
        <h2 className={styles['disc-title']}>{discoveries.interest.title}</h2>
        <div className={styles.viz}>
          <p className={styles.fine}>노트 수 기준 상위 3개 주제</p>
          <ul className={styles.bars}>
            {topics.map(({ key, title, ids }) => <li key={key}>
              <button type="button" className={styles['bar-row']} onClick={() => openTopic(key)} aria-label={title + ' 노트 ' + ids.length + '건 목록 보기'}>
                <span className={styles['bar-name']}>{title}</span><span className={styles['bar-count']}>{ids.length}건</span>
                <span className={styles['bar-track']} aria-hidden="true"><span className={styles['bar-fill']} style={{ width: (ids.length / max) * 100 + '%' }} /></span>
              </button>
            </li>)}
          </ul>
          <p className={styles.fine}>막대를 누르면 해당 노트 목록이 열려요.</p>
        </div>
        <div className={styles['disc-actions']}><Button tone="outline" small onClick={() => follow('interest')}>이어 묻기</Button></div>
      </article>}
      {!availableDiscoveries.length && <Status>현재 확인할 수 있는 발견이 없어요.</Status>}
    </div>
    <Button small className="mobile-change" onClick={changeConnection}>연결 변경</Button>
  </>;
}

export function NoteDate({ note, large }: { note: Note; large?: boolean }) {
  return <span className={css(large ? 'cmp-date' : 'src-date', !note.date && 'unknown')}>
    {note.date ? <time dateTime={note.date.replaceAll('.', '-')}>{note.date}</time> : '날짜 미상'}
  </span>;
}

export function SourceLink({ note, primary }: { note: Note; primary?: boolean }) {
  return <a
    className={primary ? css('btn', 'primary', 'wide') : styles['src-open']}
    href={'/demo-notes/' + note.id} target="_blank" rel="noopener"
  >
    {primary ? '가상 원문 열기' : '가상 원문'} <Icon name="external" />
    <span className={styles.sr}> 『{note.title}』 새 탭</span>
  </a>;
}

export function NoteExcerpt({ note }: { note: Note }) {
  return <>
    {note.self && <><p className={styles.label}>본인 감상</p><blockquote className={styles['self-q']}>{note.self}</blockquote></>}
    {note.quote && <><p className={styles.label}>{note.tag}</p><p className={styles['book-q']}>{note.quote}</p></>}
  </>;
}

export function CompareView({ back, backLabel, follow }: { back: () => void; backLabel: string; follow: () => void }) {
  return <>
    <Button small className="backbtn" onClick={back}><Icon name="back" />{backLabel}</Button>
    <div>
      <p className={styles.label}>근거 비교 · 앱이 고른 두 시점</p>
      <h1 tabIndex={-1}>AI를 보는 관점, 두 시점 비교</h1>
      <p className={styles.lead}>변화를 가장 잘 보여주는 기록 2건을 비교해요.</p>
    </div>
    <div className={styles['cmp-2']}>
      <CompareColumn note={notes[changePair[0]]} position="이전" />
      <div className={styles['cmp-mid']}>1년 7개월 <Icon name="arrow" /></div>
      <CompareColumn note={notes[changePair[1]]} position="이후" />
    </div>
    <section className={styles.diff}>
      <h2 className={styles.label}>달라진 점</h2>
      <p>2023년에는 일을 대체할 위협으로 보고 거리를 두려 했고, 2025년에는 초안을 맡기는 도구로 쓰며 판단은 직접 하겠다고 적었어요.</p>
    </section>
    <Button tone="outline" onClick={follow}>이 변화에 이어 묻기</Button>
  </>;
}

function CompareColumn({ note, position }: { note: Note; position: string }) {
  return <article className={styles['cmp-col']}>
    <p className={styles['cmp-pos']}>{position}</p>
    <NoteDate note={note} large />
    <p className={styles.fine}>{note.kind} · 『{note.title}』</p>
    <NoteExcerpt note={note} />
    <SourceLink note={note} />
  </article>;
}

export function AnswerView({ answer, coverage, readCount }: { answer: Answer; coverage: Coverage; readCount: number }) {
  let ids: readonly string[] = [];
  let format: string;
  let content: ReactNode;
  switch (answer) {
    case 'timeline': {
      const points = timeline.filter(({ id }) => isReadable(id, coverage));
      ids = points.map(({ id }) => id);
      format = '타임라인';
      content = <ol className={styles.tl}>{points.map(({ id, headline }) => (
        <li key={id}><p className={styles['tl-date']}>{notes[id].date}<span>{notes[id].kind}</span></p>
          <p className={styles['tl-head']}>{headline}</p><blockquote className={styles['tl-quote']}>“{notes[id].self}”</blockquote></li>
      ))}</ol>;
      break;
    }
    case 'comparison':
      ids = workPair;
      format = '비교표 · 질문에 나온 두 기록';
      content = <><div className={styles['mini-cmp']}>{ids.map((id) => <article className={styles['mini-col']} key={id}>
        <NoteDate note={notes[id]} /><h3 className={styles['mini-title']}>『{notes[id].title}』</h3><blockquote className={styles['tl-quote']}>{notes[id].self}</blockquote>
      </article>)}</div><p>한 기록에서는 AI가 일에 미칠 영향에 불안을 느꼈고, 다른 기록에서는 일의 리듬을 설계하는 데 주목했어요.</p></>;
      break;
    case 'change':
      ids = changePair;
      format = '일반 답변';
      content = <p>생각이 바뀐 계기를 직접 기록한 문장이 없어 <strong>판단을 보류</strong>해요. 두 시점에서 AI를 대하는 태도가 달라진 점은 확인할 수 있어요.</p>;
      break;
    case 'interest':
      ids = discoveries.interest.ids;
      format = '일반 답변';
      content = <p>날짜가 확인된 근거 중 가장 이른 기록은 <strong>2023.02.14 『작은 반복의 기술』</strong>이에요. 『느리게 읽기』의 날짜는 확인되지 않았어요.</p>;
      break;
    case 'insufficient':
      format = '근거 부족';
      content = <p>이 질문에 답할 기록을 찾지 못했어요. 확인 범위는 가상 독서노트 {readCount}건이에요.</p>;
      break;
    case 'custom':
      format = '시안 응답';
      content = <p>질문을 입력한 그대로 표시했어요. 위에 나온 예시 질문을 사용하면 타임라인, 비교표 또는 근거 부족 응답을 확인할 수 있어요.</p>;
      break;
  }
  return <>
    <section className={styles['qa-a']} aria-label="답변">
      <p className={styles.label}>답변 <span className={styles.fmt}>{format}</span></p>
      {content}
    </section>
    <section className={styles.sources} aria-label="출처">
      <p className={styles.label}>{ids.length ? '출처 ' + ids.length + '건' : '출처 없음'}</p>
      {ids.length > 0 && <ul>{ids.map((id) => <li className={styles['src-row']} key={id}>
        <NoteDate note={notes[id]} /><span className={styles['src-title']}>『{notes[id].title}』</span><SourceLink note={notes[id]} />
      </li>)}</ul>}
    </section>
  </>;
}
