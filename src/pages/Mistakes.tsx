import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { Link } from '../app/Link';
import { explainMove } from '../chess/coach';
import { answerCard, cardStore, dueCards, isLearned, type Card } from '../training/cards';
import { useStore } from '../data/store';
import { recordWork } from '../training/plan';
import { retryKeys, useRetry } from '../training/useRetry';
import { Board } from '../components/Board';
import { RetryPanel } from '../components/RetryPanel';
import { Solver } from '../components/Solver';
import { useKeys } from '../components/useKeys';
import '../components/workspace.css';
import './train.css';

/** Works through what's due. Anything missed comes round again before the session ends. */
export default function Mistakes() {
  const [planned, setQueue] = useState(() => dueCards(cardStore.get().cards, Date.now()).map((card) => card.id));
  const [turn, setTurn] = useState(0);
  const [done, setDone] = useState(0);
  const cards = useStore(cardStore, (state) => state.cards);
  // A corrected game can take its mistakes with it.
  const queue = planned.filter((id) => cards[id]);
  const card = queue[0] ? cards[queue[0]] : null;
  const answered = useRef(new Set<string>());
  const credited = useRef(new Set<string>());
  /** The card that was just missed, by id, as a card can disappear while it's open. */
  const missed = useRef<string | null>(null);

  function onResult(correct: boolean) {
    if (!card) return;
    missed.current = correct ? null : card.id;
    // Repeats within a session are practice. Only the first answer sets when it comes back.
    if (answered.current.has(card.id)) return;
    answered.current.add(card.id);
    answerCard(card.id, correct);
  }

  /** Being shown the answer isn't work done. Finding it is, even on the second go. */
  function onFinish({ solved }: { solved: boolean }) {
    if (!card) return;
    const counts = solved && !credited.current.has(card.id);
    if (counts) credited.current.add(card.id);
    // Called either way, because this may have been the last one due.
    recordWork({ mistakes: counts ? 1 : 0 });
  }

  function next() {
    const again = missed.current === queue[0];
    setQueue(again ? [...queue.slice(1), queue[0]] : queue.slice(1));
    if (!again) setDone(done + 1);
    missed.current = null;
    setTurn(turn + 1);
  }

  if (!card) return <Finished done={done} />;
  const key = `${turn} ${card.id}`;
  const header = (
    <header className="panel-head train-head">
      <h1>Your mistakes</h1>
      <p className="muted numeric">{queue.length} to go</p>
    </header>
  );
  return card.kind === 'puzzle' ? (
    <Solver key={key} puzzle={card.puzzle} header={header} onResult={onResult} onFinish={onFinish} onNext={next} />
  ) : (
    <MistakeCard key={key} card={card} header={header} onResult={onResult} onFinish={onFinish} onNext={next} />
  );
}

function MistakeCard({
  card,
  header,
  onResult,
  onFinish,
  onNext,
}: {
  card: Extract<Card, { kind: 'mistake' }>;
  header: React.ReactNode;
  onResult: (correct: boolean) => void;
  onFinish: (end: { solved: boolean }) => void;
  onNext: () => void;
}) {
  const { move, previous, opponent, playedAt, gameId } = card.sources[0];
  const retry = useRetry(move);
  const finished = retry.status === 'solved' || retry.status === 'shown';
  const reported = useRef(false);

  useEffect(() => {
    if (!finished || reported.current) return;
    reported.current = true;
    onResult(!retry.struggled);
    onFinish({ solved: retry.status === 'solved' });
  });

  useKeys(retryKeys(retry, onNext));

  return (
    <div className="workspace">
      <section className="stage solo" aria-label="Board">
        <div className="stage-board solo">
          <Board
            fen={retry.fen!}
            orientation={move.color}
            lastMove={retry.tried ?? previous}
            arrows={retry.arrows}
            hint={retry.hintSquare}
            badge={
              retry.tried && (retry.status === 'solved' || retry.status === 'wrong')
                ? { square: retry.tried.slice(2, 4), classification: retry.status === 'wrong' ? 'mistake' : 'best' }
                : null
            }
            movable={retry.status === 'solving' ? move.color : null}
            onMove={retry.play}
          />
        </div>
      </section>
      <aside className="panel" aria-label="Your mistake">
        {header}
        <RetryPanel
          move={move}
          retry={retry}
          why={explainMove(move, move.color).body[0]}
          context={
            <p className="muted">
              Against {opponent}, {new Date(playedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}.
              {card.sources.length > 1 ? ` You've made this same mistake in ${card.sources.length} games.` : ''}
            </p>
          }
          next={
            <>
              <button type="button" className="button primary" onClick={onNext}>
                Next
                <ChevronRight size={18} aria-hidden="true" />
              </button>
              <Link to={`/game/${encodeURIComponent(gameId)}?ply=${move.ply}`} className="button quiet">See it in the game</Link>
            </>
          }
        />
      </aside>
    </div>
  );
}

function Finished({ done }: { done: number }) {
  const cards = useStore(cardStore, (state) => state.cards);
  const { learning, learned, nextDue } = useMemo(() => {
    const all = Object.values(cards);
    const open = all.filter((card) => !isLearned(card));
    return { learning: open.length, learned: all.length - open.length, nextDue: Math.min(...open.map((card) => card.due)) };
  }, [cards]);

  return (
    <div className="page set-page">
      <h1>{done > 0 ? 'All fixed for today.' : 'Nothing due today.'}</h1>
      <p className="muted">
        {learning + learned === 0
          ? 'Review a few of your games. The moves where you went wrong will turn up here as puzzles, and keep coming back until you get them right without thinking.'
          : `${learning} still in rotation, ${learned} learned for good.${Number.isFinite(nextDue) ? ` The next ones come back ${new Date(nextDue).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}.` : ''} Each one returns after 1, 3, 7, 16 and 35 days.`}
      </p>
      <div className="actions">
        <Link to={learning + learned === 0 ? '/games' : '/puzzles/mix'} className="button primary">{learning + learned === 0 ? 'Go to games' : 'Do some puzzles'}</Link>
        <Link to="/" className="button quiet">Back to today</Link>
      </div>
    </div>
  );
}
