export type Theme = {
  key: string;
  name: string;
  /** One line on what it is. */
  what: string;
  /** How to notice it during a game. */
  spot: string[];
};

/**
 * Indexes match the theme list in scripts/build-puzzles.mjs, because puzzle
 * files store themes as numbers. Append only.
 */
export const themes: Theme[] = [
  {
    key: 'hangingPiece',
    name: 'Free pieces',
    what: 'A piece with too few defenders. Below 1400 this decides more games than anything else.',
    spot: ['After every opponent move, ask what it stopped defending.', 'Count attackers and defenders on each contested square.', 'Look at every capture, including ones that seem silly.'],
  },
  {
    key: 'fork',
    name: 'Forks',
    what: 'One piece attacks two things at once, and they can only save one.',
    spot: ['Look for loose pieces and a king on the same colour squares: that is knight-fork territory.', 'Queen checks from the side often hit an undefended piece as well.', 'Check whether the forking square is really safe.'],
  },
  {
    key: 'pin',
    name: 'Pins',
    what: "A piece can't move because something more valuable stands behind it.",
    spot: ['Trace the lines out from their king and queen. Is anything alone on one?', "Once it's pinned, attack it again, ideally with a pawn.", "A pinned piece often can't recapture. What was it guarding? (Your king still can't step onto a square it attacks.)"],
  },
  {
    key: 'skewer',
    name: 'Skewers',
    what: 'A pin in reverse: the valuable piece is in front, and moves away to reveal the prize.',
    spot: ['Look for a king and another piece on the same open line.', 'Common in endgames, where kings walk about.', 'Checks along ranks, files and diagonals are the ones to try.'],
  },
  {
    key: 'discoveredAttack',
    name: 'Discovered attacks',
    what: 'Move one piece out of the way and the one behind it attacks.',
    spot: ['Find your bishops, rooks and queen with only your own piece in the way.', 'The front piece gets a free move, so make it a check or a capture.', 'If the piece behind gives check, the front one can take almost anything.'],
  },
  {
    key: 'mateIn1',
    name: 'Mate in 1',
    what: 'Checkmate on the board right now. The aim is to see it instantly.',
    spot: ['Look at every check. There are rarely more than three or four.', "For each one: can the king move, can they block, can they take?", 'Look for squares your other pieces already cover.'],
  },
  {
    key: 'mateIn2',
    name: 'Mate in 2',
    what: 'A forcing first move, then mate whatever they do.',
    spot: ['Start with checks. The first move is usually one.', 'Which squares does the king still have? Take them away.', "Don't be put off by giving up a piece."],
  },
  {
    key: 'mateIn3',
    name: 'Mate in 3',
    what: 'The same idea, one step deeper. Good for training calculation.',
    spot: ['Only follow lines where every move forces a reply.', 'Drive the king towards your pieces, not away from them.', 'Picture the final mate first, then work out how to get there.'],
  },
  {
    key: 'backRankMate',
    name: 'Back-rank mates',
    what: "A rook or queen lands on the last rank and the king is stuck behind its own pawns.",
    spot: ['Is their king behind three unmoved pawns?', 'How many pieces guard the back rank? Can you trade or distract them?', 'Check your own back rank too. A pawn move like h3 fixes it.'],
  },
  {
    key: 'trappedPiece',
    name: 'Trapped pieces',
    what: 'A piece with no safe squares. Attack it and it is yours.',
    spot: ['Bishops and queens that grabbed a pawn on the edge are prime targets.', 'Count its safe squares. If there is one, can you cover it?', "Attack with a pawn, so they can't trade it off."],
  },
  {
    key: 'deflection',
    name: 'Deflections',
    what: 'Force a defender to leave its job.',
    spot: ['Find what stops your threat, then ask what could drag it away.', 'Pieces doing two jobs at once are the ones to hit.', 'A sacrifice next to the defender is the usual way.'],
  },
  {
    key: 'capturingDefender',
    name: 'Taking the defender',
    what: 'Capture the piece holding everything together, then take what it was guarding.',
    spot: ['For each piece you attack, ask what defends it.', 'An even trade that removes the only defender wins material.', "Knights on f6 and f3 are the usual defenders of a castled king."],
  },
  {
    key: 'sacrifice',
    name: 'Sacrifices',
    what: 'Give something up now for mate or more material a move or two later.',
    spot: ['Only when the follow-up is forced. Checks and big threats.', 'Look for sacrifices that pull the king into the open.', 'Count it out: what do you have at the end of the line?'],
  },
  {
    key: 'promotion',
    name: 'Promoting pawns',
    what: 'A pawn close to queening is a threat of its own.',
    spot: ['With a pawn on the sixth or seventh, look for ways to clear its path.', 'A rook given up for the last blocker is often worth it.', 'Check whether promoting comes with check.'],
  },
  {
    key: 'defensiveMove',
    name: 'Defending',
    what: "Find the one move that holds. It's how you save games you'd usually lose.",
    spot: ["First work out exactly what they threaten.", 'Look for a defence that also makes a threat.', 'Trading the attacking piece is often simplest.'],
  },
  {
    key: 'exposedKing',
    name: 'Exposed kings',
    what: "The king's pawns are gone. Turn that into something.",
    spot: ['Check, and keep checking, as long as the king has fewer squares each time.', 'Bring another piece in when the checks run out.', 'A loose piece will often drop to a double attack.'],
  },
  {
    key: 'pawnEndgame',
    name: 'Pawn endgames',
    what: 'Kings and pawns only. Exact, and worth a lot of half points.',
    spot: ['Count the race: who queens first, and is it with check?', 'Get your king in front of your pawn.', "Facing kings with one square between them: whoever moves loses ground."],
  },
  {
    key: 'rookEndgame',
    name: 'Rook endgames',
    what: 'The most common endgame there is.',
    spot: ['Rooks belong behind passed pawns, yours or theirs.', 'Keep the rook active, even if it costs a pawn.', "Cut the enemy king off along a rank or file."],
  },
  {
    key: 'intermezzo',
    name: 'In-between moves',
    what: "Before the obvious recapture, there's something stronger.",
    spot: ['Whenever a recapture feels automatic, stop.', 'Is there a check or bigger threat first?', 'They have the same trick, so look for theirs too.'],
  },
  {
    key: 'attraction',
    name: 'Luring the king',
    what: 'Force a king or queen onto a square where the next move hurts.',
    spot: ['Which square would you love the king to be on?', 'Can you give something up there with check?', 'Often sets up a knight fork or a discovered check.'],
  },
];

const byKey = new Map(themes.map((theme) => [theme.key, theme]));

export const themeByKey = (key: string | undefined) => (key ? byKey.get(key) : undefined);
export const themeIndex = (key: string) => themes.findIndex((theme) => theme.key === key);
/** Where to practise a theme. 'mix' means no single one. */
export const drillPath = (key: string) => (byKey.has(key) ? `/puzzles/theme/${key}` : '/puzzles/mix');
export const themeName = (key: string) => byKey.get(key)?.name ?? 'Mixed tactics';
