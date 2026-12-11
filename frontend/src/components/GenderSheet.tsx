import { Sheet } from '@/components/Sheet';
import { SheetOption } from '@/components/SheetOption';
import { GENDERS } from '@/lib/profile';

type Props = { open: boolean; value: string; onClose: () => void; onPick: (gender: string) => void };

export function GenderSheet({ open, value, onClose, onPick }: Props) {
  return (
    <Sheet title="Gender" open={open} onClose={onClose}>
      {GENDERS.map((g) => (
        <SheetOption
          key={g.value}
          label={g.label}
          chosen={g.value === value}
          onPress={() => {
            onPick(g.value);
            onClose();
          }}
        />
      ))}
    </Sheet>
  );
}
