import { createLightTheme, BrandVariants, Theme } from '@fluentui/react-components';

const milkvBrand: BrandVariants = {
  10: '#03170B',
  20: '#062614',
  30: '#08361C',
  40: '#0A4624',
  50: '#0C572D',
  60: '#0E6937',
  70: '#107C41',
  80: '#138E4B',
  90: '#16A34A',
  100: '#22C55E',
  110: '#4ADE80',
  120: '#86EFAC',
  130: '#BBF7D0',
  140: '#DCFCE7',
  150: '#F0FDF4',
  160: '#F7FEF9',
};

export const milkvLightTheme: Theme = {
  ...createLightTheme(milkvBrand),
  colorNeutralBackground1: '#FFFFFF',
  colorNeutralBackground2: '#F8FAFC',
  colorNeutralBackground3: '#F0FDF4',
  colorNeutralStroke1: '#E2E8F0',
  colorNeutralStroke2: '#CBD5E1',
  colorNeutralForeground1: '#0F172A',
  colorNeutralForeground2: '#334155',
  colorNeutralForeground3: '#64748B',
  fontFamilyBase: '"DM Sans", system-ui, -apple-system, sans-serif',
  fontFamilyMonospace: '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace',
};
