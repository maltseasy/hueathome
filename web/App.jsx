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
import { useEffect, useState } from 'react';
import { forget, useLive, useTold } from './api.js';
import { Automations } from './Automations.jsx';
import { useWide } from './controls.jsx';
import { Home } from './Home.jsx';
import { LightSheet } from './LightSheet.jsx';
import { Settings } from './Settings.jsx';

const TABS = [
  ['home', 'Home', HomeIcon],
  ['automations', 'Automations', Time],
  ['settings', 'Settings', SettingsIcon],
];

/** What went wrong, at the top right until closed: Carbon's toast notifications. */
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
  const snap = useLive();
  const [hash, setHash] = useHash();
  const wide = useWide();
  const [menu, setMenu] = useState(false);
  const [sheet, setSheet] = useState(null); // {device: id} or {group: id}: what the panel shows
  const picked = sheet?.device ?? sheet?.group; // the tile the panel is about
  // The panel takes room from the tiles, which then move: the one it is about stays in view.
  useEffect(() => {
    document.querySelector('.picked')?.scrollIntoView({ block: 'nearest' });
  }, [picked]);
  const place = hash.slice(1);
  const tab = TABS.some(([key]) => key === place) ? place : 'home';
  const go = (key) => (event) => {
    event.preventDefault();
    setHash(key);
    setMenu(false);
  };
  // Another page, another subject: the panel closes.
  useEffect(() => setSheet(null), [tab]);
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
      <Content id="main-content">
        {!snap ? (
          <Loading withOverlay={false} description="Connecting to the lights" />
        ) : (
          <>
            {tab === 'home' && <Home snap={snap} open={setSheet} picked={picked} />}
            {tab === 'automations' && <Automations snap={snap} open={setSheet} />}
            {tab === 'settings' && <Settings snap={snap} open={setSheet} />}
          </>
        )}
      </Content>
      {snap && <LightSheet snap={snap} target={sheet} onClose={() => setSheet(null)} />}
      <Told />
    </>
  );
}
