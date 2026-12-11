import { Center, Loader, UnstyledButton } from '@mantine/core';
import { useHash } from '@mantine/hooks';
import { IconAdjustmentsHorizontal, IconClock, IconHome } from '@tabler/icons-react';
import { createElement, useEffect, useState } from 'react';
import { useLive } from './api.js';
import { Automations } from './Automations.jsx';
import { cx } from './look.jsx';
import { Home } from './Home.jsx';
import { LightSheet } from './LightSheet.jsx';
import { Settings } from './Settings.jsx';

const TABS = { home: 'Home', automations: 'Automations', settings: 'Settings' };
const ICONS = { home: IconHome, automations: IconClock, settings: IconAdjustmentsHorizontal };

/** The page: three tabs, and the one sheet over them. */
export function App() {
  const snap = useLive();
  const [hash, setHash] = useHash();
  const [sheet, setSheet] = useState(null); // {device: id} or {group: id}: what the sheet shows
  const picked = sheet?.device ?? sheet?.group; // the tile the panel is about
  // The panel takes room from the tiles, which then move: the one it is about stays in view.
  useEffect(() => {
    document.querySelector('.picked')?.scrollIntoView({ block: 'nearest' });
  }, [picked]);
  if (!snap) {
    return (
      <Center h="100dvh">
        <Loader />
      </Center>
    );
  }
  const place = hash.slice(1);
  const tab = place in TABS ? place : 'home';
  return (
    <div className={cx('page', sheet && 'beside', tab !== 'home' && 'narrow')}>
      {tab === 'home' && <Home snap={snap} open={setSheet} picked={picked} />}
      {tab === 'automations' && <Automations snap={snap} open={setSheet} />}
      {tab === 'settings' && <Settings snap={snap} open={setSheet} />}
      <nav className="tabs">
        {Object.entries(TABS).map(([key, label]) => (
          <UnstyledButton
            key={key}
            aria-current={key === tab ? 'page' : undefined}
            onClick={() => setHash(key)}
          >
            {createElement(ICONS[key], { size: 22 })}
            {label}
          </UnstyledButton>
        ))}
      </nav>
      <LightSheet snap={snap} target={sheet} onClose={() => setSheet(null)} />
    </div>
  );
}
