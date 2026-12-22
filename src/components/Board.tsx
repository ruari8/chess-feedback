import { memo, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { Chess, type Square } from 'chess.js';
import { colorOf, parseBoard, pieceName, squareIndex, squareName, type Color } from '../chess/board';
import type { MoveClassification } from '../chess/review';
import { Glyph } from './Glyph';
import './board.css';

export type ArrowTone = 'best' | 'played' | 'threat';
export type BoardArrow = { uci: string; tone: ArrowTone };

type TrackedPiece = { id: number; piece: string; square: number };

export type BoardProps = {
  fen: string;
  orientation: Color;
  /** UCI move to highlight as the last one played. */
  lastMove?: string;
  arrows?: BoardArrow[];
  /** Classification shown on the corner of a square. */
  badge?: { square: string; classification: MoveClassification } | null;
  /** Squares to ring, e.g. the targets of a fork. */
  focus?: string[];
  hint?: string | null;
  /** Side whose pieces can be moved. */
  movable?: Color | 'both' | null;
  onMove?: (uci: string) => void;
};

const noStrings: string[] = [];
const noArrows: BoardArrow[] = [];
let nextId = 0;

/**
 * Pieces are absolutely positioned and moved with transforms, so stepping
 * through a game only touches the pieces that changed. Dragging never
 * re-renders React.
 */
export const Board = memo(function Board({
  fen,
  orientation,
  lastMove,
  arrows = noArrows,
  badge,
  focus = noStrings,
  hint,
  movable = null,
  onMove,
}: BoardProps) {
  const [track, setTrack] = useState(() => ({ fen, pieces: trackPieces([], fen) }));
  if (track.fen !== fen) setTrack({ fen, pieces: trackPieces(track.pieces, fen) });

  // Selection, promotion and drawings belong to one position and vanish when it changes.
  const [local, setLocal] = useState<{
    fen: string;
    selected: number | null;
    promotion: string | null;
    drawn: BoardArrow[];
  }>({ fen, selected: null, promotion: null, drawn: [] });
  const current = local.fen === fen ? local : { fen, selected: null, promotion: null, drawn: [] };
  const { selected, promotion, drawn } = current;
  const update = (changes: Partial<typeof local>) => setLocal({ ...current, ...changes });

  /** Square the keyboard is on, while the board has focus. */
  const [cursor, setCursor] = useState<number | null>(null);

  const boardRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ square: number; element: HTMLElement | null; moved: boolean; wasSelected: boolean } | null>(null);
  const drawRef = useRef<number | null>(null);

  const turn = fen.split(' ')[1] as Color;
  const canMove = movable === 'both' || movable === turn;
  const targets = useMemo(() => (selected === null ? [] : legalTargets(fen, selected)), [fen, selected]);

  const squareAt = (event: PointerEvent) => {
    const rect = boardRef.current!.getBoundingClientRect();
    const x = Math.floor(((event.clientX - rect.left) / rect.width) * 8);
    const y = Math.floor(((event.clientY - rect.top) / rect.height) * 8);
    if (x < 0 || x > 7 || y < 0 || y > 7) return null;
    return orientation === 'w' ? y * 8 + x : 63 - (y * 8 + x);
  };
  const ownPiece = (square: number) =>
    track.pieces.some((item) => item.square === square && (item.piece < 'a' ? 'w' : 'b') === turn);

  function play(from: number, to: number): boolean {
    const legal = legalTargets(fen, from).find((target) => target.square === to);
    if (!legal) return false;
    const uci = squareName(from) + squareName(to);
    if (legal.promotes) update({ promotion: uci, selected: null });
    else {
      update({ selected: null });
      onMove?.(uci);
    }
    return true;
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (promotion) return;
    const square = squareAt(event);
    if (square === null) return;
    if (event.button === 2) {
      drawRef.current = square;
      return;
    }
    if (event.button !== 0) return;
    if (drawn.length > 0) update({ drawn: [] });
    if (!canMove) return;
    if (selected !== null && selected !== square && play(selected, square)) return;
    if (!ownPiece(square)) {
      if (selected !== null) update({ selected: null });
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      square,
      element: boardRef.current!.querySelector<HTMLElement>(`[data-square="${square}"]`),
      moved: false,
      wasSelected: selected === square,
    };
    update({ selected: square, drawn: [] });
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag?.element) return;
    const rect = boardRef.current!.getBoundingClientRect();
    const size = rect.width / 8;
    const x = event.clientX - rect.left - size / 2;
    const y = event.clientY - rect.top - size / 2;
    if (!drag.moved) {
      const [column, row] = place(drag.square, orientation);
      if (Math.hypot(x - column * size, y - row * size) < size / 4 && squareAt(event) === drag.square) return;
      drag.moved = true;
      drag.element.classList.add('dragging');
    }
    drag.element.style.transform = `translate(${x}px, ${y}px)`;
  }

  function onPointerUp(event: PointerEvent<HTMLDivElement>) {
    if (event.button === 2 && drawRef.current !== null) {
      const to = squareAt(event);
      const from = drawRef.current;
      drawRef.current = null;
      if (to === null || to === from) return;
      const uci = squareName(from) + squareName(to);
      const exists = drawn.some((arrow) => arrow.uci === uci);
      update({ drawn: exists ? drawn.filter((arrow) => arrow.uci !== uci) : [...drawn, { uci, tone: 'played' }] });
      return;
    }
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag) return;
    release(drag);
    const to = squareAt(event);
    if (drag.moved && to !== null && to !== drag.square) play(drag.square, to);
    else if (!drag.moved && drag.wasSelected) update({ selected: null });
  }

  /** Arrows move between squares and Enter picks up or puts down, so every move can be made without a mouse. */
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (promotion || event.target !== event.currentTarget || event.metaKey || event.ctrlKey || event.altKey) return;
    const at = cursor ?? (orientation === 'w' ? 60 : 3);
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (step) {
      const [x, y] = place(at, orientation).map((value, axis) => Math.max(0, Math.min(7, value + step[axis])));
      setCursor(orientation === 'w' ? y * 8 + x : 63 - (y * 8 + x));
    } else if (event.key === 'Enter' || event.key === ' ') {
      if (!canMove) return;
      if (selected === null || selected === at || !play(selected, at)) update({ selected: ownPiece(at) && selected !== at ? at : null });
    } else if (event.key === 'Escape' && selected !== null) update({ selected: null });
    else return;
    // The page uses the same keys to step through moves.
    event.preventDefault();
    event.stopPropagation();
  }

  function release(drag: NonNullable<typeof dragRef.current>) {
    if (!drag.element || !drag.moved) return;
    drag.element.classList.remove('dragging');
    drag.element.style.transform = pieceTransform(drag.square, orientation);
  }

  const marked = (square: string) => ({ ...position(squareIndex(square), orientation) });

  return (
    <div
      ref={boardRef}
      className={`board ${canMove ? 'movable' : ''}`}
      role={onMove ? 'application' : 'img'}
      tabIndex={onMove ? 0 : undefined}
      aria-label={`${describeBoard(fen, lastMove)}${onMove ? ' Use the arrow keys to choose a square and Enter to move.' : ''}`}
      onKeyDown={onKeyDown}
      onFocus={(event) => event.target === event.currentTarget && setCursor(cursor ?? (orientation === 'w' ? 60 : 3))}
      onBlur={() => setCursor(null)}
      // A click shouldn't take focus, or the arrow keys would stop stepping through the game.
      onMouseDown={(event) => event.preventDefault()}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        if (dragRef.current) release(dragRef.current);
        dragRef.current = null;
      }}
      onContextMenu={(event) => event.preventDefault()}
    >
      <Squares orientation={orientation} />
      {lastMove ? (
        <>
          <span className="mark last" style={marked(lastMove.slice(0, 2))} />
          <span className="mark last" style={marked(lastMove.slice(2, 4))} />
        </>
      ) : null}
      {hint ? <span className="mark hint" style={marked(hint)} /> : null}
      {cursor !== null ? <span className="mark cursor" style={position(cursor, orientation)} /> : null}
      {selected !== null ? <span className="mark selected" style={position(selected, orientation)} /> : null}

      {track.pieces.map(({ id, piece, square }) => (
        <span
          key={id}
          data-square={square}
          className={`piece ${piece < 'a' ? 'w' : 'b'}${piece.toUpperCase()}`}
          style={{ transform: pieceTransform(square, orientation) }}
        />
      ))}

      {focus.map((square) => (
        <span key={square} className="mark focus" style={marked(square)} />
      ))}
      {targets.map(({ square, captures }) => (
        <span key={square} className={`mark ${captures ? 'capture' : 'target'}`} style={position(square, orientation)} />
      ))}
      <Arrows arrows={arrows.length || drawn.length ? [...arrows, ...drawn] : noArrows} orientation={orientation} />
      {badge ? (
        <span className="board-badge" style={marked(badge.square)}>
          <Glyph classification={badge.classification} />
        </span>
      ) : null}

      <span className="visually-hidden" role="status">
        {cursor === null ? '' : `${squareName(cursor)}, ${describeSquare(track.pieces, cursor)}${selected === cursor ? ', picked up' : ''}`}
      </span>

      {promotion ? (
        <PromotionPicker
          color={turn}
          onPick={(piece) => {
            update({ promotion: null });
            onMove?.(promotion + piece);
          }}
          onCancel={() => update({ promotion: null })}
        />
      ) : null}
    </div>
  );
});

const Squares = memo(function Squares({ orientation }: { orientation: Color }) {
  const files = orientation === 'w' ? 'abcdefgh' : 'hgfedcba';
  const ranks = orientation === 'w' ? '87654321' : '12345678';
  return (
    <div className="board-squares" aria-hidden="true">
      {[...ranks].map((rank, index) => (
        <span key={rank} className={`rank ${index % 2 ? 'on-dark' : 'on-light'}`} style={{ top: `${index * 12.5}%` }}>
          {rank}
        </span>
      ))}
      {[...files].map((file, index) => (
        <span key={file} className={`file ${index % 2 ? 'on-light' : 'on-dark'}`} style={{ left: `${index * 12.5}%` }}>
          {file}
        </span>
      ))}
    </div>
  );
});

function Arrows({ arrows, orientation }: { arrows: BoardArrow[]; orientation: Color }) {
  if (arrows.length === 0) return null;
  return (
    <svg className="board-arrows" viewBox="0 0 8 8" aria-hidden="true">
      {arrows.map(({ uci, tone }) => (
        <polygon key={`${uci}-${tone}`} className={`arrow ${tone}`} points={arrowPoints(uci, orientation)} />
      ))}
    </svg>
  );
}

function arrowPoints(uci: string, orientation: Color): string {
  const [x1, y1] = place(squareIndex(uci.slice(0, 2)), orientation).map((value) => value + 0.5);
  const [x2, y2] = place(squareIndex(uci.slice(2, 4)), orientation).map((value) => value + 0.5);
  const length = Math.hypot(x2 - x1, y2 - y1) || 1;
  const [ux, uy] = [(x2 - x1) / length, (y2 - y1) / length];
  const at = (along: number, across: number) =>
    `${(x1 + ux * along - uy * across).toFixed(3)},${(y1 + uy * along + ux * across).toFixed(3)}`;
  const [start, neck, tip] = [0.32, length - 0.5, length - 0.08];
  return [at(start, 0.09), at(neck, 0.09), at(neck, 0.26), at(tip, 0), at(neck, -0.26), at(neck, -0.09), at(start, -0.09)].join(' ');
}

const promotions = [
  ['q', 'queen'],
  ['n', 'knight'],
  ['r', 'rook'],
  ['b', 'bishop'],
];

function PromotionPicker({ color, onPick, onCancel }: { color: Color; onPick: (piece: string) => void; onCancel: () => void }) {
  return (
    <div className="promotion" role="dialog" aria-label="Promote to" onPointerDown={(event) => event.stopPropagation()} onClick={onCancel}>
      {promotions.map(([piece, name], index) => (
        <button
          key={piece}
          type="button"
          autoFocus={index === 0}
          aria-label={name}
          onClick={(event) => {
            event.stopPropagation();
            onPick(piece);
          }}
        >
          <span className={`piece-image ${color}${piece.toUpperCase()}`} />
        </button>
      ))}
    </div>
  );
}

/** Column and row on screen for a square. */
function place(square: number, orientation: Color): [number, number] {
  const seen = orientation === 'w' ? square : 63 - square;
  return [seen & 7, seen >> 3];
}

const pieceTransform = (square: number, orientation: Color) => {
  const [x, y] = place(square, orientation);
  return `translate(${x * 100}%, ${y * 100}%)`;
};

function position(square: number, orientation: Color): CSSProperties {
  const [x, y] = place(square, orientation);
  return { left: `${x * 12.5}%`, top: `${y * 12.5}%` };
}

function legalTargets(fen: string, from: number): Array<{ square: number; captures: boolean; promotes: boolean }> {
  const found = new Map<number, { square: number; captures: boolean; promotes: boolean }>();
  for (const move of new Chess(fen).moves({ square: squareName(from) as Square, verbose: true })) {
    const square = squareIndex(move.to);
    found.set(square, { square, captures: move.captured !== undefined, promotes: move.promotion !== undefined });
  }
  return [...found.values()];
}

/** Carries piece identities from one position to the next, so pieces slide instead of blinking. */
function trackPieces(previous: TrackedPiece[], fen: string): TrackedPiece[] {
  const board = parseBoard(fen);
  const kept: TrackedPiece[] = [];
  const loose: TrackedPiece[] = [];
  const filled = new Set<number>();
  for (const item of previous) {
    if (board[item.square] === item.piece) {
      kept.push(item);
      filled.add(item.square);
    } else loose.push(item);
  }

  board.forEach((piece, square) => {
    if (!piece || filled.has(square)) return;
    let best = -1;
    loose.forEach((item, index) => {
      if (item.piece !== piece) return;
      if (best < 0 || distance(item.square, square) < distance(loose[best].square, square)) best = index;
    });
    if (best >= 0) kept.push({ ...loose.splice(best, 1)[0], square });
    else kept.push({ id: (nextId += 1), piece, square });
  });
  // A stable order keeps React from moving DOM nodes, which would cancel the animation.
  return kept.sort((a, b) => a.id - b.id);
}

const distance = (a: number, b: number) => Math.hypot((a & 7) - (b & 7), (a >> 3) - (b >> 3));

function describeSquare(pieces: TrackedPiece[], square: number): string {
  const found = pieces.find((item) => item.square === square);
  return found ? `${colorOf(found.piece) === 'w' ? 'white' : 'black'} ${pieceName(found.piece)}` : 'empty';
}

function describeBoard(fen: string, lastMove?: string): string {
  const side = fen.split(' ')[1] === 'w' ? 'White' : 'Black';
  const last = lastMove ? ` Last move ${lastMove.slice(0, 2)} to ${lastMove.slice(2, 4)}.` : '';
  return `Chessboard, ${side} to move.${last} Position: ${fen.split(' ')[0]}`;
}
