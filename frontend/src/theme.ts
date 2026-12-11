/** Colours, fonts and text sizes from the Figma file "Campus Ride Finder". */
export const colors = {
  paper: '#faf9f6',
  white: '#ffffff',
  ink: '#0b0d12',
  muted: '#64748b',
  line: '#e4e4e7',
  /** Dividers inside a card, and the grey blocks shown while something loads. */
  divider: '#eeece7',
  taxi: '#facc15',
  taxiEdge: '#eabe13',
  /** Too light for text; use `tintInk` there. */
  orange: '#d97736',
  orangeEdge: '#a94b22',
  track: '#e8e4dc',
  /** A switch that is off. */
  off: '#918d86',
  rust: '#a8382b',
  rustTint: '#f5dfdc',
  /** Whatever is selected. */
  tint: '#fff0e5',
  tintEdge: '#efc8ad',
  tintInk: '#913c1e',
  /** Small icon tiles and fare panels. */
  tile: '#fff7e9',
  tileEdge: '#f1e2cf',
  green: '#4a6b53',
  greenTint: '#d9e6dc',
  amber: '#92400e',
  amberTint: '#fef3c7',
  slate: '#475569',
};

export const fonts = {
  regular: 'Inter_400Regular',
  medium: 'Inter_500Medium',
  semibold: 'Inter_600SemiBold',
  bold: 'Inter_700Bold',
  extra: 'Inter_800ExtraBold',
};

export const text = {
  title: { fontFamily: fonts.extra, fontSize: 28, lineHeight: 33, letterSpacing: -1.1, color: colors.ink },
  heading: { fontFamily: fonts.bold, fontSize: 20, lineHeight: 25, letterSpacing: -0.8, color: colors.ink },
  strong: { fontFamily: fonts.bold, fontSize: 15, lineHeight: 20, color: colors.ink },
  body: { fontFamily: fonts.regular, fontSize: 14, lineHeight: 20, color: colors.muted },
  error: { fontFamily: fonts.medium, fontSize: 14, lineHeight: 20, color: colors.rust },
} as const;

/** The white box everything sits in. */
export const card = {
  padding: 14,
  borderWidth: 1,
  borderColor: colors.line,
  borderRadius: 20,
  backgroundColor: colors.white,
  boxShadow: '0px 2px 4px #26180604',
} as const;

/** Holds the main button of a screen, under the scrolling part. */
export const footer = { paddingTop: 10, paddingHorizontal: 18, borderTopWidth: 1, borderColor: colors.line, backgroundColor: colors.white } as const;
