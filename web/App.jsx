import { Home as HomeIcon, Settings as SettingsIcon, Time } from '@carbon/icons-react';
import {
  Content,
  Header,
  HeaderMenuButton,
  HeaderName,
  Loading,
  SideNav,
  SideNavItems,
  SideNavLink,
  ToastNotification,
} from '@carbon/react';
import { useHash } from '@mantine/hooks';
import { useEffect, useRef, useState } from 'react';
import { forget, useLive, useTold } from './api.js';
import { Automations } from './Automations.jsx';
import { Live, Lost, Offline, useWide } from './controls.jsx';
import { Home } from './Home.jsx';
import { LightSheet } from './LightSheet.jsx';
import { Settings } from './Settings.jsx';

const TABS = [
  ['home', 'Home', HomeIcon],
  ['automations', 'Automations', Time],
  ['settings', 'Settings', SettingsIcon],
];

/** What went wrong, until closed, at the top right (on a phone at the foot): Carbon's toast notifications. */
function Told() {
  const list = useTold();
  return (
    <div className="told" aria-live="polite">
      {list.map(({ id, message }) => (
        <ToastNotification
          key={id}
          kind="error"
          title={message}
          timeout={8000}
          onClose={() => forget(id)}
          onCloseButtonClick={() => forget(id)}
        />
      ))}
    </div>
  );
}

/** The page: Carbon's header and side navigation (a menu on a phone), three pages, and the one panel. */
export function App() {
  const { snap, offline } = useLive();
  const [hash, setHash] = useHash();
  const wide = useWide();
  const [menu, setMenu] = useState(false);
  const [sheet, setSheet] = useState(null); // {device: id}, {group: id} or {scene: id}: what the panel shows
  const picked = sheet?.device ?? sheet?.group ?? sheet?.scene; // the tile the panel is about
  const opener = useRef(null); // what opened the panel, for the keyboard to go back to
  const open = (target, from = document.activeElement) => {
    opener.current = from;
    setSheet(target);
  };
  // The panel takes room from the tiles, which then move: the one it is about stays in view. Beside the page
  // it narrows the page over a moment, so look again once that is done.
  useEffect(() => {
    const content = document.querySelector('#main-content');
    const show = () => document.querySelector('.picked')?.scrollIntoView({ block: 'nearest' });
    const narrowed = (event) => event.target === content && show(); // not a tile's own transition
    show();
    content?.addEventListener('transitionend', narrowed);
    return () => content?.removeEventListener('transitionend', narrowed);
  }, [picked]);
  const place = hash.slice(1);
  const tab = TABS.some(([key]) => key === place) ? place : 'home';
  const go = (key) => (event) => {
    event.preventDefault();
    setHash(key);
    setMenu(false);
  };
  // Another page, another subject: the panel closes, and the page starts at its top.
  useEffect(() => {
    setSheet(null);
    window.scrollTo(0, 0);
  }, [tab]);
  return (
    <>
      <Header aria-label="Lights">
        <HeaderMenuButton
          aria-label={menu ? 'Close the menu' : 'Open the menu'}
          aria-expanded={menu}
          isActive={menu}
          onClick={() => setMenu(!menu)}
        />
        <HeaderName href="#home" prefix="" onClick={go('home')}>
          Lights
        </HeaderName>
        <SideNav aria-label="Pages" expanded={wide || menu} onOverlayClick={() => setMenu(false)}>
          <SideNavItems>
            {TABS.map(([key, label, Icon]) => (
              <SideNavLink
                key={key}
                href={`#${key}`}
                renderIcon={Icon}
                isActive={key === tab}
                aria-current={key === tab ? 'page' : undefined}
                onClick={go(key)}
              >
                {label}
              </SideNavLink>
            ))}
          </SideNavItems>
        </SideNav>
      </Header>
      <Offline value={offline}>
        <Content id="main-content">
          {offline && <Lost />}
          {!snap ? (
            <Loading withOverlay={false} description="Connecting to the lights" />
          ) : (
            <>
              {tab === 'home' && (
                <Live>
                  <Home snap={snap} open={open} picked={picked} />
                </Live>
              )}
              {tab === 'automations' && <Automations snap={snap} open={open} />}
              {tab === 'settings' && (
                <Live>
                  <Settings snap={snap} open={open} />
                </Live>
              )}
            </>
          )}
        </Content>
        {snap && (
          <LightSheet snap={snap} target={sheet} onClose={() => setSheet(null)} from={opener} open={open} />
        )}
      </Offline>
      <Told />
    </>
  );
}
