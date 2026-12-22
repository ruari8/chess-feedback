import { lazy, Suspense, useEffect, type ReactNode } from 'react';
import { ChartNoAxesColumn, House, LibraryBig, Puzzle, Settings } from 'lucide-react';
import { decode } from '../data/game';
import { library } from '../data/library';
import { reviewer, stopReviewing } from '../data/reviewer';
import { useStore } from '../data/store';
import { Logo } from '../components/Logo';
import { Today } from '../pages/Today';
import { Link } from './Link';
import { usePath } from './router';

const pages = {
  games: () => import('../pages/Games'),
  review: () => import('../pages/Review'),
  puzzles: () => import('../pages/Puzzles'),
  train: () => import('../pages/Train'),
  mistakes: () => import('../pages/Mistakes'),
  progress: () => import('../pages/Progress'),
  settings: () => import('../pages/SettingsPage'),
};
const Games = lazy(pages.games);
const Review = lazy(pages.review);
const Puzzles = lazy(pages.puzzles);
const Train = lazy(pages.train);
const Mistakes = lazy(pages.mistakes);
const Progress = lazy(pages.progress);
const SettingsPage = lazy(pages.settings);

const links = [
  { to: '/', label: 'Today', icon: House, match: /^\/$/ },
  { to: '/games', label: 'Games', icon: LibraryBig, match: /^\/games?(\/|$)/ },
  { to: '/puzzles', label: 'Puzzles', icon: Puzzle, match: /^\/(puzzles|mistakes)(\/|$)/ },
  { to: '/progress', label: 'Progress', icon: ChartNoAxesColumn, match: /^\/progress/ },
];

export function App() {
  const path = usePath();
  const ready = useStore(library, (state) => state.ready);

  // Fetch the other pages once this one is up, so moving around is instant.
  useEffect(() => {
    const timer = setTimeout(() => Object.values(pages).forEach((load) => void load()), 1200);
    return () => clearTimeout(timer);
  }, []);

  return (
    <div className="shell">
      <nav className="rail" aria-label="Main">
        <Link to="/" className="brand" aria-label="Chess Feedback, today">
          <Logo />
        </Link>
        {links.map(({ to, label, icon: Icon, match }) => (
          <Link key={to} to={to} className="rail-link" aria-current={match.test(path) ? 'page' : undefined}>
            <Icon size={22} aria-hidden="true" />
            {label}
          </Link>
        ))}
        <span className="rail-spacer" />
        <ReviewJob />
        <Link to="/settings" className="rail-link" aria-current={path === '/settings' ? 'page' : undefined}>
          <Settings size={22} aria-hidden="true" />
          Settings
        </Link>
      </nav>
      <main>{ready ? <Suspense fallback={null}>{route(path)}</Suspense> : null}</main>
    </div>
  );
}

function route(path: string): ReactNode {
  const [section, id, detail] = path.split('/').slice(1).map(decode);
  if (section === 'games') return <Games />;
  if (section === 'game' && id) return <Review key={id} gameId={id} />;
  if (section === 'puzzles' && id === 'theme' && detail) return <Train key={detail} mode="theme" theme={detail} />;
  if (section === 'puzzles' && (id === 'mix' || id === 'clock' || id === 'set')) return <Train key={id} mode={id} />;
  if (section === 'puzzles') return <Puzzles />;
  if (section === 'mistakes') return <Mistakes />;
  if (section === 'progress') return <Progress />;
  if (section === 'settings') return <SettingsPage />;
  return <Today />;
}

/** Background reviews, visible from anywhere. */
function ReviewJob() {
  const activeId = useStore(reviewer, (state) => state.activeId);
  const waiting = useStore(reviewer, (state) => state.queue.length);
  const batch = useStore(reviewer, (state) => state.batch);
  const done = useStore(reviewer, (state) => (state.total ? state.moves.length / state.total : 0));
  if (!activeId || batch < 2) return null;
  const finished = batch - waiting - 1;

  return (
    <button type="button" className="rail-job" onClick={stopReviewing} title="Stop reviewing">
      Reviewing {finished + 1} of {batch}
      <span className="meter">
        <span style={{ width: `${((finished + done) / batch) * 100}%` }} />
      </span>
      <span className="muted">Stop</span>
    </button>
  );
}
