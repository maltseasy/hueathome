import { Center, Loader, UnstyledButton } from '@mantine/core';
import { useHash } from '@mantine/hooks';
import { IconAdjustmentsHorizontal, IconClock, IconHome } from '@tabler/icons-react';
import { createElement, useEffect, useRef, useState } from 'react';
import { useLive } from './api.js';
import { Automations } from './Automations.jsx';
import { useWide } from './controls.jsx';
import { cx } from './look.jsx';
import { Home, Room } from './Home.jsx';
import { LightSheet } from './LightSheet.jsx';
import { Settings } from './Settings.jsx';

const TABS = { home: 'Home', automations: 'Automations', settings: 'Settings' };
const ICONS = { home: IconHome, automations: IconClock, settings: IconAdjustmentsHorizontal };

/** The page: three tabs, a room's own view at `#room/<id>`, and the one sheet over them. */
export function App() {
  const snap = useLive();
  const [hash, setHash] = useHash();
  const [sheet, setSheet] = useState(null); // {device: id} or {group: id}: what the sheet shows
  const inside = useRef(false); // whether "back" leads to this page's own Home
  const wide = useWide();
  const picked = sheet?.device ?? sheet?.group; // the card the panel is about
  // The panel takes room from the cards, which then move: the one it is about stays in view.
  useEffect(() => {
    document.querySelector('.card.picked')?.scrollIntoView({ block: 'nearest' });
  }, [picked]);
  if (!snap) {
    return (
      <Center h="100dvh">
        <Loader />
      </Center>
    );
  }
  const [place, id] = hash.slice(1).split('/');
  const tab = place in TABS ? place : 'home';
  const go = (next) => {
    inside.current = true;
    setHash(next);
  };
  const back = () => (inside.current ? window.history.back() : setHash(''));
  return (
    <div className={cx('page', sheet && 'beside', tab !== 'home' && 'narrow')}>
      {place === 'room' && <Room snap={snap} id={id} open={setSheet} back={back} picked={picked} />}
      {place !== 'room' && tab === 'home' && (
        <Home snap={snap} open={setSheet} go={go} wide={wide} picked={picked} />
      )}
      {tab === 'automations' && <Automations snap={snap} />}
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
