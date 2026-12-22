import { Chess } from 'chess.js';
import {
  applyUci,
  attackersOf,
  attacksFrom,
  captureGain,
  hangingPieces,
  kingSquare,
  opposite,
  parseBoard,
  pieceName,
  pieceNames,
  pieceValue,
  squareBetween,
  squareIndex,
  squareName,
  type Board,
  type Color,
} from './board';
import { fullMoveNumber, isError, mateIn, uciToSan, type ReviewMove } from './review';
import { sacrificeOf } from './sacrifice';
import {
  findMotifs,
  isBackRankMateLine,
  lastingGain,
  materialLine,
  materialSwing,
  readLine,
  type LineStep,
  type Motif,
} from './tactics';

/** The kind of error behind a bad move. Progress groups by these and picks puzzles from them. */
export type ErrorTag =
  | 'hung-piece'
  | 'ignored-threat'
  | 'undefended'
  | 'bad-trade'
  | 'allowed-fork'
  | 'allowed-tactic'
  | 'allowed-mate'
  | 'missed-capture'
  | 'missed-tactic'
  | 'missed-mate'
  | 'stalemate'
  | 'king-safety'
  | 'positional';

export type Explanation = {
  headline: string;
  /** Plain sentences, most important first. */
  body: string[];
  /** Present when the move was an error. */
  tag: ErrorTag | null;
  /** Theme key of the puzzles that train this. */
  theme: string | null;
  /** Squares worth looking at. */
  focus: string[];
};

export const errorTags: Record<ErrorTag, { label: string; habit: string; theme: string }> = {
  'hung-piece': {
    label: 'Put a piece where it could be taken',
    habit: 'Before you let go of a piece, look at the square it is landing on and ask what attacks it.',
    theme: 'hangingPiece',
  },
  'ignored-threat': {
    label: 'Missed that a piece was attacked',
    habit: "After every opponent move, ask what it attacks before you think about your own plan.",
    theme: 'hangingPiece',
  },
  undefended: {
    label: 'Moved a defender away',
    habit: 'Before moving a piece, check what it is guarding.',
    theme: 'capturingDefender',
  },
  'bad-trade': {
    label: 'Lost out in a trade',
    habit: 'Count attackers and defenders on the square before you start taking.',
    theme: 'hangingPiece',
  },
  'allowed-fork': {
    label: 'Walked into a fork',
    habit: 'Look for knight and queen checks your opponent has next. Forks nearly always start with a check.',
    theme: 'fork',
  },
  'allowed-tactic': {
    label: 'Walked into a tactic',
    habit: 'Pick your move, then look at every check and capture your opponent has against it before you play it.',
    theme: 'mix',
  },
  'allowed-mate': {
    label: 'Allowed a forced mate',
    habit: 'When their queen and another piece point at your king, defence comes before everything else.',
    theme: 'mateIn2',
  },
  'missed-capture': {
    label: 'Left a free piece on the board',
    habit: 'Start every turn by looking at every capture, even the silly ones.',
    theme: 'hangingPiece',
  },
  'missed-tactic': {
    label: 'Missed a winning tactic',
    habit: 'Checks, captures, threats, in that order, every single move.',
    theme: 'mix',
  },
  'missed-mate': {
    label: 'Missed a forced mate',
    habit: 'When their king is exposed, calculate every check to the end before anything else.',
    theme: 'mateIn2',
  },
  stalemate: {
    label: 'Drew a won game',
    habit: "When you're far ahead, check that their king still has a legal move before you play yours.",
    theme: 'mateIn1',
  },
  'king-safety': {
    label: 'Weakened your king',
    habit: 'Castle early, and leave the pawns in front of your king alone unless you must move them.',
    theme: 'exposedKing',
  },
  positional: {
    label: 'Drifted without a plan',
    habit: 'No tactics? Improve your worst-placed piece.',
    theme: 'mix',
  },
};

const motifThemes: Partial<Record<Motif['kind'], string>> = {
  fork: 'fork',
  pin: 'pin',
  skewer: 'skewer',
  discovered: 'discoveredAttack',
  doubleCheck: 'discoveredAttack',
  removesDefender: 'capturingDefender',
  traps: 'trappedPiece',
  promotion: 'promotion',
};

/** Who the explanation talks to. `you` is null when neither side is the reader. */
type Voice = { you: Color | null };

const sideName = (color: Color) => (color === 'w' ? 'White' : 'Black');
const subject = (color: Color, { you }: Voice) => (you === null ? sideName(color) : color === you ? 'you' : 'they');
const owner = (color: Color, { you }: Voice) => (you === null ? `${sideName(color)}'s` : color === you ? 'your' : 'their');
const object = (color: Color, { you }: Voice) => (you === null ? sideName(color) : color === you ? 'you' : 'them');
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
/** "wins" for White/Black, "win" for you/they. */
const verb = (base: string, { you }: Voice, third = `${base}s`) => (you === null ? third : base);

const onSquare = (board: Board, square: number) => `${pieceName(board[square]!)} on ${squareName(square)}`;

function listed(items: string[]): string {
  return items.length < 2 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

/** "king and rook", or "two rooks". */
function forked(names: string[]): string {
  const [first] = names;
  return names.length > 1 && names.every((name) => name === first) ? `${names.length === 2 ? 'two' : 'three'} ${first}s` : listed(names);
}

/**
 * Names what a line wins, the way a player would: "a knight", "a queen for a bishop".
 * Falls back to "material" when the pieces that came off don't add up to the amount.
 */
export function materialName(amount: number, taken: Pieces, given: Pieces = []): string {
  const { won, paid } = settle(taken, given);
  if (won.length > 0 && won.length <= 2 && won.length + paid.length <= 3 && worth(won) - worth(paid) === amount) {
    return `${pieceList(won)}${paid.length > 0 ? ` for ${pieceList(paid)}` : ''}`;
  }
  return amount < 1.5 ? 'a little material' : amount < 6.5 ? 'material' : 'a lot of material';
}

/** What each side is left having won once even trades cancel out: the same piece first, then a knight for a bishop. */
function settle(taken: Pieces, given: Pieces): Settled {
  const letters = (pieces: Pieces) => pieces.flatMap((piece) => (piece ? [piece.toLowerCase()] : []));
  const won = letters(taken);
  const paid: string[] = [];
  const unmatched = letters(given).filter((piece) => !cancel(won, (other) => other === piece));
  for (const piece of unmatched) if (!cancel(won, (other) => pieceValue(other) === pieceValue(piece))) paid.push(piece);
  const byValue = (a: string, b: string) => pieceValue(b) - pieceValue(a);
  return { won: won.sort(byValue), paid: paid.sort(byValue) };
}

const worth = (pieces: string[]) => pieces.reduce((sum, piece) => sum + pieceValue(piece), 0);

type Settled = { won: string[]; paid: string[] };
type Pieces = Array<string | null | undefined>;

function cancel(pieces: string[], matches: (piece: string) => boolean): boolean {
  const index = pieces.findIndex(matches);
  if (index >= 0) pieces.splice(index, 1);
  return index >= 0;
}

const pieceList = (pieces: string[]) =>
  pieces.length === 2 && pieces[0] === pieces[1] ? `two ${pieceNames[pieces[0]]}s` : listed(pieces.map((piece) => `a ${pieceNames[piece]}`));

const takenBy = (steps: LineStep[], color: Color) => steps.filter((step) => step.color === color).map((step) => step.captured);

/** Index of the move that takes the most valuable thing the line wins, or -1. */
function decisiveCapture(steps: LineStep[], won: string[]): number {
  return steps.findIndex((step) => step.color === steps[0].color && step.captured && pieceValue(step.captured) === pieceValue(won[0]));
}

/** Spells out the moves up to a capture that can't be played straight away. */
const shownLine = (steps: LineStep[], end: number) => `The line runs ${steps.slice(0, end + 1).map((step) => step.san).join(' ')}.`;

/** The line goes on to win what the motif was aimed at. Otherwise something else is doing the winning. */
function paysOff(motif: Motif, steps: LineStep[], { won, paid }: Settled): boolean {
  const [first, answer, next] = steps;
  const start = (step: LineStep) => squareIndex(step.uci.slice(0, 2));
  const end = (step: LineStep) => squareIndex(step.uci.slice(2, 4));
  // Taking a piece only counts if it wasn't an even trade.
  const wins = (step: LineStep) => step.captured !== undefined && won.some((piece) => pieceValue(piece) === pieceValue(step.captured));
  const takes = (targets: number[]) => {
    // Follow the targets around: running to a square where it's lost anyway still counts.
    let hunted = targets;
    return steps.slice(1).some((step) => {
      if (step.color === first.color) return hunted.includes(end(step)) && wins(step);
      hunted = hunted.map((square) => (square === start(step) ? end(step) : square));
      return false;
    });
  };
  // A piece that gets taken straight back isn't there to carry out its own threats, unless its target did that and was lost for it.
  const attacked = 'targets' in motif ? motif.targets : 'front' in motif ? [motif.front, motif.behind] : 'target' in motif ? [motif.target] : [];
  const survives = !answer || end(answer) !== end(first) || (attacked.includes(start(answer)) && next !== undefined && end(next) === end(first));
  switch (motif.kind) {
    case 'fork':
      return survives && takes(motif.targets);
    case 'skewer':
      return survives && takes([motif.front, motif.behind]);
    case 'pin':
      return survives && takes([motif.front]);
    case 'traps':
      return survives && takes([motif.target]);
    case 'discovered':
      return motif.check || takes([motif.target]);
    case 'removesDefender':
      return takes([motif.target]);
    case 'winsPiece':
      return wins(first) && !paid.some((piece) => pieceValue(piece) > pieceValue(first.captured));
    default:
      return true;
  }
}

/** The promotion that a gain in material comes from, when that's all there is to it. */
function winningPromotion(steps: LineStep[], color: Color, amount: number): LineStep | undefined {
  return steps.find((step) => step.color === color && step.promotion && amount - (pieceValue(step.promotion) - 1) < 0.9);
}

function mateText(moves: number): string {
  return moves <= 1 ? 'mate next move' : `mate in ${moves}`;
}

export function explainMove(move: ReviewMove, you: Color | null): Explanation {
  const voice: Voice = { you };
  if (isError(move) || move.classification === 'inaccuracy') return explainError(move, voice);
  return explainGoodMove(move, voice);
}

function explainGoodMove(move: ReviewMove, voice: Voice): Explanation {
  const idea = describeIdea(move.before, move.uci, voice, [move.uci, ...move.replyPv]);
  const body: string[] = [];
  const focus = idea?.focus ?? [];
  let headline: string;

  switch (move.classification) {
    case 'book':
      headline = 'Opening theory';
      break;
    case 'forced':
      headline = 'The only legal move';
      break;
    case 'brilliant':
      headline = 'A sacrifice that works';
      break;
    case 'great':
      headline = 'The only move that keeps it';
      break;
    case 'best':
      headline = idea?.title ?? 'Best move';
      break;
    default:
      headline = move.classification === 'excellent' ? 'Nearly perfect' : 'Good enough';
  }

  if (move.classification === 'brilliant') body.push(...explainSacrifice(move.before, [move.uci, ...move.replyPv], voice));
  else if (idea) body.push(`${move.san} ${idea.text}.`);
  if (move.classification === 'great') body.push('Everything else gives up a big part of the position.');
  // The better move being a brilliant one is worth finding for yourself.
  const keepQuiet = move.chance?.uci === move.bestUci;
  if ((move.classification === 'excellent' || move.classification === 'good') && move.bestSan && move.bestSan !== move.san && !keepQuiet) {
    const better = describeIdea(move.before, move.bestUci, voice, move.bestPv);
    body.push(`${move.bestSan} was slightly better${better ? `: it ${better.text}` : ''}.`);
  }
  if (body.length === 0) {
    body.push(
      move.classification === 'forced'
        ? 'There was no choice here.'
        : move.uci === move.bestUci
          ? "The engine's choice too. It keeps everything under control."
          : move.classification === 'book'
            ? 'A known move in this opening.'
            : 'As good as anything else here.',
    );
  }
  return { headline, body, tag: null, theme: null, focus };
}

/** What a sacrifice gives up, and what happens to whoever takes it. `pv` starts with the sacrifice. */
export function explainSacrifice(fen: string, pv: string[], voice: Voice): string[] {
  const [uci, reply] = pv;
  const san = uciToSan(fen, uci);
  const offer = sacrificeOf(fen, uci, pv.slice(1));
  if (!offer) return [`${san} gives up material for a stronger position.`];
  const me = parseBoard(fen)[squareIndex(uci.slice(0, 2))]! < 'a' ? 'w' : 'b';
  const enemy = opposite(me);
  const piece = pieceName(offer.piece);
  const moved = offer.square === uci.slice(2, 4);
  const story = [moved ? `${san} puts ${owner(me, voice)} ${piece} where it can be taken, on purpose.` : `${san} leaves ${owner(me, voice)} ${piece} on ${offer.square} to be taken, on purpose.`];

  if (reply?.slice(2, 4) !== offer.square) {
    story.push(`Taking it is no better for ${object(enemy, voice)} than leaving it alone.`);
    return story;
  }
  const steps = materialLine(fen, pv);
  const all = readLine(fen, pv);
  const gain = lastingGain(fen, pv, me);
  if (all.at(-1)?.san.endsWith('#')) {
    story.push(`Take it, and it's mate: ${all.slice(1).map((step) => step.san).join(' ')}.`);
  } else if (gain >= 0.9) {
    const name = materialName(gain, takenBy(steps, me), takenBy(steps, enemy));
    story.push(`Take it, and ${subject(me, voice)} ${verb('come', voice)} out ahead by ${name}.`);
  } else {
    story.push(`If ${subject(enemy, voice)} ${verb('take', voice)} it, the position ${subject(me, voice)} ${verb('get', voice)} is worth more than what ${subject(me, voice)} gave up.`);
  }
  return story;
}

function explainError(move: ReviewMove, voice: Voice): Explanation {
  const me = move.color;
  const enemy = opposite(me);
  const before = parseBoard(move.before);
  const after = parseBoard(move.after);
  // Counted from the move itself, so what it captured is part of the balance.
  const played = [move.uci, ...move.replyPv];
  const line = materialLine(move.before, played);
  const punish = line.slice(1);
  const best = materialLine(move.before, move.bestPv);
  const captured = line[0]?.captured;
  const lost = lastingGain(move.before, played, enemy);
  const gain = lastingGain(move.before, move.bestPv, me);
  const hadMate = mateIn(me, move.evalBefore);
  const nowMated = mateIn(enemy, move.evalAfter);
  const better = betterMove(move, best, gain, hadMate, voice);

  let found: Explanation;
  if (move.repetition) {
    found = {
      headline: 'Drew by repetition',
      body: [`That's the same position for the third time, so the game is a draw. ${capital(subject(me, voice))} ${verb('were', voice, 'was')} better.`, better],
      tag: 'stalemate',
      theme: 'mix',
      focus: [],
    };
  } else if (move.evalAfter === 0 && move.winBefore > 60 && isStalemate(move.after)) {
    found = {
      headline: 'Stalemate',
      body: [
        `${capital(owner(enemy, voice))} king isn't in check but has no legal move, so the game is a draw. ${capital(subject(me, voice))} ${verb('were', voice, 'was')} winning.`,
        better,
      ],
      tag: 'stalemate',
      theme: errorTags.stalemate.theme,
      focus: [squareName(kingSquare(after, enemy))],
    };
  } else if (hadMate !== null && mateIn(me, move.evalAfter) === null) {
    const backRank = isBackRankMateLine(readLine(move.before, move.bestPv));
    found = {
      headline: `Missed ${mateText(hadMate)}`,
      body: [
        `${capital(subject(me, voice))} had a forced mate starting with ${move.bestSan}.`,
        ...(nowMated !== null && punish.length > 0 ? [mateReply(move.san, punish[0].san, nowMated)] : []),
      ],
      tag: 'missed-mate',
      theme: backRank ? 'backRankMate' : hadMate <= 1 ? 'mateIn1' : hadMate === 2 ? 'mateIn2' : 'mateIn3',
      focus: [move.bestUci.slice(2, 4)],
    };
  } else if (nowMated !== null && punish.length > 0 && mateIn(enemy, move.evalBefore) === null) {
    const backRank = isBackRankMateLine(readLine(move.after, move.replyPv));
    found = {
      headline: `Allowed ${mateText(nowMated)}`,
      body: [
        `${punish[0].san} ${nowMated <= 1 ? 'is checkmate' : `starts a forced ${mateText(nowMated)}`}.`,
        ...(backRank ? [`The king has no way off the back rank. A pawn move like h3 or h6 early on gives it an escape square.`] : []),
        better,
      ],
      tag: 'allowed-mate',
      theme: backRank ? 'backRankMate' : nowMated <= 1 ? 'mateIn1' : 'mateIn2',
      focus: [squareName(kingSquare(after, me)), punish[0].uci.slice(2, 4)],
    };
  } else if (move.classification === 'inaccuracy' && nowMated !== null && punish.length > 0) {
    found = {
      headline: 'Mate comes sooner',
      body: [mateReply(move.san, punish[0].san, nowMated), `Mate was coming anyway, but ${move.bestSan} holds out longer.`],
      tag: 'allowed-mate',
      theme: nowMated <= 1 ? 'mateIn1' : 'mateIn2',
      focus: [squareName(kingSquare(after, me)), punish[0].uci.slice(2, 4)],
    };
  } else if (lost >= 0.9 && punish.length > 0) {
    found = explainLoss({ move, before, after, punish, lost, captured, voice });
    found.body.push(better);
  } else if (gain + lost >= 0.9 && best.length > 0) {
    found = explainMissedWin({ move, before, best, gain, voice });
  } else {
    found = explainDrift(move, before, line, voice);
    found.body.push(better);
  }

  const time = timeNote(move, voice);
  return { ...found, body: [...found.body, ...(time ? [time] : [])].filter(Boolean) };
}

function explainLoss(context: {
  move: ReviewMove;
  before: Board;
  after: Board;
  punish: LineStep[];
  lost: number;
  captured: string | undefined;
  voice: Voice;
}): Explanation {
  const { move, before, after, punish, lost, captured, voice } = context;
  const me = move.color;
  const enemy = opposite(me);
  const from = squareIndex(move.uci.slice(0, 2));
  const to = squareIndex(move.uci.slice(2, 4));
  const reply = punish[0];
  const target = squareIndex(reply.uci.slice(2, 4));
  const takesNow = reply.captured !== undefined && after[target] !== null;
  const mine = owner(me, voice);
  const the = (square: number, board = after) => `${mine} ${onSquare(board, square)}`;
  const given = [captured, ...takenBy(punish, me)];
  const cost = materialName(lost, takenBy(punish, enemy), given);
  const settled = settle(takenBy(punish, enemy), given);
  const { won } = settled;

  const result = (tag: ErrorTag, headline: string, body: string[], focus: number[], theme?: string): Explanation => ({
    headline,
    body,
    tag,
    theme: theme ?? errorTags[tag].theme,
    focus: [...new Set(focus.map(squareName))],
  });

  if (takesNow && captureGain(after, target, enemy) > 0 && won.some((piece) => pieceValue(piece) === pieceValue(reply.captured))) {
    const victim = pieceName(after[target]!);
    const attacker = pieceNames[reply.piece];
    const defended = attackersOf(after, target, me).length > 0;

    if (target === to && move.uci[4]) {
      return result(
        'hung-piece',
        `Lost the new ${victim}`,
        [`${move.san} makes a ${victim}, but ${reply.san} takes it straight away.`],
        [to, squareIndex(reply.uci.slice(0, 2))],
      );
    }
    if (target === to && captured) {
      return result(
        'bad-trade',
        `Lost out in the trade on ${squareName(to)}`,
        [`${move.san} takes a ${pieceNames[captured]}, but ${owner(enemy, voice)} ${reply.san} takes back and ${subject(me, voice)} ${verb('end', voice)} up losing ${cost}.`],
        [to],
      );
    }
    if (target === to) {
      return result(
        'hung-piece',
        `Hung the ${victim}`,
        [
          `The ${victim} isn't safe on ${squareName(to)}: ${owner(enemy, voice)} ${attacker} can take it.`,
          ...(defended && pieceValue(reply.piece) < pieceValue(victimLetter(after, target))
            ? [`It's defended, but a ${victim} for a ${attacker} is a bad deal.`]
            : []),
        ],
        [to, squareIndex(reply.uci.slice(0, 2))],
      );
    }
    if (captureGain(before, target, enemy) > 0 && before[target] === after[target]) {
      return result(
        'ignored-threat',
        `Left the ${victim} hanging`,
        [`${capital(the(target))} was already under attack from the ${attacker}, and ${move.san} doesn't do anything about it. ${reply.san} takes it.`],
        [target, squareIndex(reply.uci.slice(0, 2))],
      );
    }
    if (attacksFrom(before, from).includes(target) && !attacksFrom(after, to).includes(target)) {
      return result(
        'undefended',
        `Stopped defending the ${victim}`,
        [`${capital(mine)} ${pieceName(before[from]!)} was guarding ${the(target)}. Once it moves, ${reply.san} wins ${cost}.`],
        [target, from],
      );
    }
    const attackerFrom = squareIndex(reply.uci.slice(0, 2));
    if ('brq'.includes(reply.piece) && squareBetween(attackerFrom, target, from)) {
      return result(
        'undefended',
        `Opened a line onto the ${victim}`,
        [`Moving the ${pieceName(before[from]!)} off ${squareName(from)} clears the way for ${owner(enemy, voice)} ${attacker}. ${reply.san} wins ${cost}.`],
        [target, attackerFrom],
      );
    }
    return result(
      'allowed-tactic',
      `Loses ${cost}`,
      [`After ${move.san}, ${reply.san} takes ${the(target)} and ${subject(me, voice)} ${verb('end', voice)} up losing ${cost}.`],
      [target],
    );
  }

  const queened = winningPromotion(punish, enemy, lost);
  if (queened) {
    const square = squareIndex(queened.uci.slice(2, 4));
    return result(
      'allowed-tactic',
      'Let a pawn through',
      [
        queened === reply
          ? `${reply.san} makes a new ${pieceNames[queened.promotion!]}.`
          : `After ${reply.san}, best play ends with ${owner(enemy, voice)} pawn becoming a ${pieceNames[queened.promotion!]} on ${squareName(square)}.`,
      ],
      [square],
      'promotion',
    );
  }

  const motif = mainMotif(findMotifs(move.after, reply.uci).filter((motif) => paysOff(motif, punish, settled)));
  const story = motif ? motifText(motif, applyUci(after, reply.uci), enemy, voice) : null;
  if (motif?.kind === 'fork' && story) {
    return result('allowed-fork', 'Walked into a fork', [`${reply.san} ${story}. It costs ${object(me, voice)} ${cost}.`], motif.targets);
  }
  if (motif && story) {
    return result(
      'allowed-tactic',
      `Allowed ${motifTitle(motif)}`,
      [`${reply.san} ${story}. It costs ${object(me, voice)} ${cost}.`],
      [target],
      motifThemes[motif.kind],
    );
  }

  const capture = decisiveCapture(punish, won);
  const quiet = !reply.captured && !/[+#]/.test(reply.san);
  return result(
    'allowed-tactic',
    `Loses ${cost} by force`,
    [
      capture === 2
        ? `${reply.san} is the problem. ${quiet ? 'It looks quiet, but ' : ''}${punish[2].san} comes next and ${subject(me, voice)} ${verb('lose', voice)} ${cost}.`
        : `${reply.san} wins ${cost} for ${object(enemy, voice)}.${capture > 2 ? ` ${shownLine(punish, capture)}` : ''}`,
    ],
    [target],
  );
}

/** What the opponent's mating reply does, for a move that allowed it. */
export function mateReply(played: string, reply: string, moves: number): string {
  return moves <= 1 ? `After ${played}, ${reply} is checkmate.` : `After ${played}, ${reply} starts a forced ${mateText(moves)}.`;
}

function isStalemate(fen: string): boolean {
  return new Chess(fen).isStalemate();
}

function victimLetter(board: Board, square: number): string {
  return board[square]!.toLowerCase();
}

function explainMissedWin(context: {
  move: ReviewMove;
  before: Board;
  best: LineStep[];
  gain: number;
  voice: Voice;
}): Explanation {
  const { move, before, best, gain, voice } = context;
  const me = move.color;
  const first = best[0];
  const target = squareIndex(first.uci.slice(2, 4));
  const settled = settle(takenBy(best, me), takenBy(best, opposite(me)));
  const enemyPiece = before[target];
  if (enemyPiece && move.uci.slice(2, 4) === first.uci.slice(2, 4)) {
    return {
      headline: 'Took with the wrong piece',
      body: [`Taking the ${pieceName(enemyPiece)} on ${squareName(target)} is right, but ${first.san} is the way to do it.`],
      tag: 'bad-trade',
      theme: errorTags['bad-trade'].theme,
      focus: [move.bestUci.slice(0, 2), squareName(target)],
    };
  }

  const motif = mainMotif(findMotifs(move.before, first.uci).filter((motif) => paysOff(motif, best, settled)));

  if (enemyPiece && motif?.kind === 'winsPiece') {
    return {
      headline: `Missed a free ${pieceName(enemyPiece)}`,
      body: [
        motif.free
          ? `${capital(owner(opposite(me), voice))} ${onSquare(before, target)} had no defender. ${first.san} just takes it.`
          : `${first.san} wins ${materialName(motif.gain, [enemyPiece])}: ${owner(opposite(me), voice)} ${onSquare(before, target)} wasn't defended well enough.`,
      ],
      tag: 'missed-capture',
      theme: 'hangingPiece',
      focus: [squareName(target)],
    };
  }

  const queened = winningPromotion(best, me, gain);
  if (queened) {
    const square = queened.uci.slice(2, 4);
    return {
      headline: 'Missed a way to promote',
      body: [
        queened === first
          ? `${first.san} makes a new ${pieceNames[queened.promotion!]}.`
          : `After ${first.san}, best play ends with ${owner(me, voice)} pawn becoming a ${pieceNames[queened.promotion!]} on ${square}.`,
      ],
      tag: 'missed-tactic',
      theme: 'promotion',
      focus: [square],
    };
  }

  const prize = materialName(gain, takenBy(best, me), takenBy(best, opposite(me)));
  const story = motif ? motifText(motif, applyUci(before, first.uci), me, voice) : null;
  const capture = decisiveCapture(best, settled.won);
  return {
    headline: motif ? `Missed ${motifTitle(motif)}` : `Missed a way to win ${prize}`,
    body: [
      story
        ? `${first.san} ${story}, winning ${prize}.`
        : capture === 2
          ? `${first.san} wins ${prize}, because ${best[2].san} comes next.`
          : `${first.san} wins ${prize}.${capture > 2 ? ` ${shownLine(best, capture)}` : ''}`,
    ],
    tag: 'missed-tactic',
    theme: (motif && motifThemes[motif.kind]) ?? 'mix',
    focus: motif?.kind === 'fork' ? motif.targets.map(squareName) : [squareName(target)],
  };
}

function explainDrift(move: ReviewMove, before: Board, line: LineStep[], voice: Voice): Explanation {
  const me = move.color;
  const from = squareIndex(move.uci.slice(0, 2));
  const type = before[from]!.toLowerCase();
  const reply = line[1];
  const early = fullMoveNumber(move.before) <= 12;
  const rights = move.before.split(' ')[2];
  const couldCastle = (me === 'w' ? /[KQ]/ : /[kq]/).test(rights);
  const king = kingSquare(before, me);
  const nearKing = Math.abs((from & 7) - (king & 7)) <= 1 && Math.abs((from >> 3) - (king >> 3)) <= 2;

  if (type === 'k' && couldCastle && !move.san.startsWith('O-O') && early) {
    return {
      headline: 'Gave up castling',
      body: [`Moving the king now means it can't castle, so it stays in the middle where the action is.`],
      tag: 'king-safety',
      theme: errorTags['king-safety'].theme,
      focus: [move.uci.slice(2, 4)],
    };
  }
  if (type === 'p' && nearKing && !couldCastle && !isEndgame(before)) {
    return {
      headline: 'Loosened the king',
      body: [`${move.san} moves a pawn that was covering ${owner(me, voice)} king${reply ? `. ${reply.san} is the strongest answer` : ''}.`],
      tag: 'king-safety',
      theme: errorTags['king-safety'].theme,
      focus: [squareName(king), move.uci.slice(0, 2)],
    };
  }

  const [was, now] = [Math.round(move.winBefore), Math.round(move.winAfter)];
  const cost = was > now ? `${owner(me, voice)} winning chances drop from ${was}% to ${now}%` : `${owner(me, voice)} position gets harder`;
  const quiet = !reply?.captured && !line[0]?.captured;
  // Pieces that come off without adding up to an even trade aren't worth summing up.
  const start = quiet ? 'Nothing falls straight away, but ' : materialSwing(line, me) === 0 ? 'The material evens out, but ' : '';
  const opening = start ? start + cost : capital(cost);
  const takesBack = Boolean(line[0]?.captured) && reply?.uci.slice(2, 4) === move.uci.slice(2, 4);
  const answer = !reply ? null : takesBack ? { text: 'takes back' } : describeIdea(move.after, reply.uci, voice, move.replyPv);
  return {
    headline: move.classification === 'inaccuracy' ? 'A bit loose' : 'Gave up the initiative',
    body: [
      `${opening}${reply ? `. The answer is ${reply.san}${answer ? `, which ${answer.text}` : ''}` : ''}.`,
    ],
    tag: 'positional',
    theme: isEndgame(before) ? (hasRooks(before) ? 'rookEndgame' : 'pawnEndgame') : errorTags.positional.theme,
    focus: [],
  };
}

function betterMove(move: ReviewMove, best: LineStep[], gain: number, hadMate: number | null, voice: Voice): string {
  if (!move.bestSan || move.bestUci === move.uci) return '';
  const still = subject(move.color, voice);
  if (hadMate !== null) return `${move.bestSan} was ${mateText(hadMate)}.`;
  const idea = describeIdea(move.before, move.bestUci, voice, move.bestPv);
  if (idea) return `Better was ${move.bestSan}, which ${idea.text}.`;
  if (gain >= 0.9 && best.length > 1) {
    if (winningPromotion(best, move.color, gain)) return `Better was ${move.bestSan}, and with best play ${owner(move.color, voice)} pawn promotes.`;
    return `Better was ${move.bestSan}, and ${still} ${verb('win', voice)} ${materialName(gain, takenBy(best, move.color), takenBy(best, opposite(move.color)))}.`;
  }
  return `Better was ${move.bestSan}.`;
}

/** Calls out moves that were rushed with time to spare, and ones forced by the clock. */
function timeNote(move: ReviewMove, voice: Voice): string {
  if (move.spent === undefined || move.clock === undefined || move.classification === 'inaccuracy') return '';
  const who = capital(subject(move.color, voice));
  if (move.clock < 20) return `${who} had ${Math.round(move.clock)} seconds left.`;
  if (move.spent <= 3 && move.clock >= 60) {
    return `${who} spent ${Math.max(1, Math.round(move.spent))} ${Math.round(move.spent) <= 1 ? 'second' : 'seconds'} on it with ${clockText(move.clock)} on the clock.`;
  }
  return '';
}

export function clockText(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)} seconds`;
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
}

type Idea = { title: string | null; text: string; focus: string[] };

/** What a sound move is for, phrased to follow the move itself: "Nxe5 takes a free pawn". */
export function describeIdea(fen: string, uci: string, voice: Voice, line: string[] = []): Idea | null {
  const before = parseBoard(fen);
  const from = squareIndex(uci.slice(0, 2));
  const to = squareIndex(uci.slice(2, 4));
  const mover = before[from];
  if (!mover) return null;
  const color: Color = mover < 'a' ? 'w' : 'b';
  const enemy = opposite(color);
  const after = applyUci(before, uci);
  const type = mover.toLowerCase();
  const their = owner(enemy, voice);
  const mine = owner(color, voice);

  // What looks like a free piece can be one half of a trade, which only shows further down the line.
  const steps = materialLine(fen, line);
  const { won } = settle(takenBy(steps, color), takenBy(steps, enemy));
  const traded = steps.length > 1 && (lastingGain(fen, line, color) <= 0 || !won.some((piece) => pieceValue(piece) === pieceValue(before[to])));
  const motif = mainMotif(findMotifs(fen, uci).filter(({ kind }) => kind !== 'winsPiece' || !traded));
  if (motif) {
    const focus = motif.kind === 'fork' ? motif.targets.map(squareName) : [squareName(to)];
    const text =
      motif.kind === 'winsPiece'
        ? motif.free
          ? `takes ${their} undefended ${pieceName(before[to]!)}`
          : `wins ${motif.gain >= pieceValue(before[to]) ? `${their} ${pieceName(before[to]!)}` : materialName(motif.gain, [before[to]])}`
        : motifText(motif, after, color, voice);
    return { title: capital(motifTitle(motif)), text, focus };
  }

  if (type === 'k' && Math.abs((from & 7) - (to & 7)) === 2) {
    return { title: 'Castled', text: `gets ${mine} king safe and brings a rook into play`, focus: [] };
  }
  const inCheck = attackersOf(before, kingSquare(before, color), enemy).length > 0;
  if (type === 'p' && !before[to] && (from & 7) !== (to & 7)) {
    return { title: null, text: `takes ${their} pawn en passant`, focus: [squareName(to)] };
  }
  if (before[to]) {
    const even = pieceValue(before[to]) === pieceValue(mover);
    return {
      title: null,
      text: even ? `trades off ${their} ${pieceName(before[to]!)}` : `takes ${their} ${pieceName(before[to]!)}`,
      focus: [squareName(to)],
    };
  }
  const givesCheck = attackersOf(after, kingSquare(after, enemy), color).length > 0;
  if (givesCheck && !inCheck) return { title: null, text: 'gives check and keeps the pressure on', focus: [] };
  if (inCheck) return { title: null, text: type === 'k' ? 'steps out of check' : 'blocks the check', focus: [] };

  const wasHanging = hangingPieces(before, color).filter(({ gain }) => gain >= 1);
  const stillHanging = hangingPieces(after, color);
  const moved = wasHanging.find(({ square }) => square === from);
  if (moved && !stillHanging.some(({ square }) => square === to)) {
    return { title: null, text: `gets ${mine} ${pieceName(mover)} out of danger`, focus: [squareName(from)] };
  }
  const saved = wasHanging.find(({ square, gain }) => square !== from && !stillHanging.some((item) => item.square === square && item.gain >= gain));
  if (saved) {
    return { title: null, text: `protects ${mine} ${onSquare(before, saved.square)}`, focus: [squareName(saved.square)] };
  }

  const threatened = hangingPieces(after, enemy).find(
    ({ square, piece, gain }) =>
      gain >= 2 && pieceValue(piece) >= 3 && attacksFrom(after, to).includes(square) && captureGain(before, square, color) < gain,
  );
  if (threatened && captureGain(after, to, enemy) === 0) {
    return { title: null, text: `threatens ${their} ${onSquare(after, threatened.square)}`, focus: [squareName(threatened.square)] };
  }

  const homeRow = color === 'w' ? 7 : 0;
  if ('nb'.includes(type) && from >> 3 === homeRow && to >> 3 !== homeRow) {
    return { title: null, text: `brings the ${pieceName(mover)} into the game`, focus: [] };
  }
  const central = [27, 28, 35, 36];
  if (type === 'p' && central.includes(to) && fullMoveNumber(fen) <= 12) return { title: null, text: 'claims space in the centre', focus: [] };
  if (type === 'r' && isOpenFile(after, to & 7) && (from & 7) !== (to & 7)) {
    return { title: null, text: 'puts the rook on an open file', focus: [] };
  }
  if (type === 'k' && isEndgame(before)) return { title: null, text: 'brings the king into the endgame', focus: [] };
  if (type === 'p' && isPassed(after, to, color)) return { title: null, text: 'pushes the passed pawn', focus: [] };
  return null;
}

/** Order in which a motif is the most useful thing to say about a move. */
const motifPriority: Motif['kind'][] = [
  'mate',
  'winsPiece',
  'fork',
  'doubleCheck',
  'discovered',
  'skewer',
  'traps',
  'removesDefender',
  'promotion',
  'pin',
];

function mainMotif(motifs: Motif[]): Motif | null {
  const rank = (motif: Motif) =>
    // Winning a pawn is worth less of a mention than a fork that wins a rook.
    motif.kind === 'winsPiece' && motif.gain < 2 ? motifPriority.length : motifPriority.indexOf(motif.kind);
  return [...motifs].sort((a, b) => rank(a) - rank(b))[0] ?? null;
}

function motifTitle(motif: Motif): string {
  switch (motif.kind) {
    case 'mate':
      return motif.backRank ? 'back-rank mate' : 'checkmate';
    case 'winsPiece':
      return `a chance to win ${materialName(motif.gain, [motif.piece])}`;
    case 'fork':
      return 'a fork';
    case 'doubleCheck':
      return 'a double check';
    case 'discovered':
      return motif.check ? 'a discovered check' : 'a discovered attack';
    case 'skewer':
      return 'a skewer';
    case 'pin':
      return 'a pin';
    case 'removesDefender':
      return 'a defender being taken';
    case 'traps':
      return 'a trapped piece';
    case 'promotion':
      return 'a promotion';
  }
}

/** Describes a motif on the board after `color` played it. */
function motifText(motif: Motif, after: Board, color: Color, voice: Voice): string {
  const their = owner(opposite(color), voice);
  switch (motif.kind) {
    case 'mate':
      return motif.backRank ? 'is mate on the back rank' : 'is checkmate';
    case 'winsPiece':
      return `wins ${materialName(motif.gain, [motif.piece])}`;
    case 'fork':
      return `forks ${their} ${forked(motif.targets.slice(0, 3).map((square) => pieceName(after[square]!)))}`;
    case 'doubleCheck':
      return 'gives check with two pieces at once, so the king has to move';
    case 'discovered':
      return motif.check
        ? `uncovers a check from the ${onSquare(after, motif.by)}`
        : `uncovers an attack on ${their} ${onSquare(after, motif.target)}`;
    case 'skewer':
      return `skewers ${their} ${pieceName(after[motif.front]!)} to the ${pieceName(after[motif.behind]!)} behind it`;
    case 'pin':
      return `pins ${their} ${pieceName(after[motif.front]!)} to the ${pieceName(after[motif.behind]!)}`;
    case 'removesDefender':
      return `takes the piece guarding ${their} ${onSquare(after, motif.target)}`;
    case 'traps':
      return `traps ${their} ${onSquare(after, motif.target)}`;
    case 'promotion':
      return 'promotes the pawn';
  }
}

export function isEndgame(board: Board): boolean {
  const pieces = board.filter((piece) => piece && !'kp'.includes(piece.toLowerCase()));
  return pieces.reduce((sum, piece) => sum + pieceValue(piece), 0) <= 26;
}

function hasRooks(board: Board): boolean {
  return board.some((piece) => piece?.toLowerCase() === 'r');
}

function isOpenFile(board: Board, file: number): boolean {
  return !board.some((piece, square) => (square & 7) === file && piece?.toLowerCase() === 'p');
}

function isPassed(board: Board, square: number, color: Color): boolean {
  const enemyPawn = color === 'w' ? 'p' : 'P';
  const row = square >> 3;
  return !board.some(
    (piece, index) =>
      piece === enemyPawn &&
      Math.abs((index & 7) - (square & 7)) <= 1 &&
      (color === 'w' ? index >> 3 < row : index >> 3 > row),
  );
}

export type Phase = 'opening' | 'middlegame' | 'endgame';

export function phaseOf(fen: string): Phase {
  const board = parseBoard(fen);
  if (isEndgame(board)) return 'endgame';
  return fullMoveNumber(fen) <= 10 ? 'opening' : 'middlegame';
}
