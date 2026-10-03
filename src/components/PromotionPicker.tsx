const pieces = [
  { piece: 'q', name: 'Queen', white: '♕', black: '♛' },
  { piece: 'r', name: 'Rook', white: '♖', black: '♜' },
  { piece: 'b', name: 'Bishop', white: '♗', black: '♝' },
  { piece: 'n', name: 'Knight', white: '♘', black: '♞' },
];

export function PromotionPicker({
  color,
  onPick,
  onCancel,
}: {
  color: 'w' | 'b';
  onPick: (piece: string) => void;
  onCancel: () => void;
}) {
  return (
    <div className="promotion-overlay" role="dialog" aria-label="Choose promotion piece" onClick={onCancel}>
      <div className="promotion-picker" onClick={(event) => event.stopPropagation()}>
        {pieces.map((option) => (
          <button
            key={option.piece}
            type="button"
            onClick={() => onPick(option.piece)}
            aria-label={`Promote to ${option.name}`}
            title={option.name}
          >
            {color === 'w' ? option.white : option.black}
          </button>
        ))}
      </div>
    </div>
  );
}
