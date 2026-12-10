import { Center, Container, Loader, Tabs } from '@mantine/core';
import { useState } from 'react';
import { useLive } from './api.js';
import { Automations } from './Automations.jsx';
import { Home } from './Home.jsx';
import { LightSheet } from './LightSheet.jsx';
import { Settings } from './Settings.jsx';

const BAR = {
  position: 'fixed',
  insetInline: 0,
  bottom: 0,
  zIndex: 100,
  background: 'var(--mantine-color-body)',
  paddingBottom: 'env(safe-area-inset-bottom)',
};

const TABS = ['home', 'automations', 'settings'];
const hash = window.location.hash.slice(1);

export function App() {
  const snap = useLive();
  const [sheet, setSheet] = useState(null); // {device: id} or {group: id}: what the sheet shows
  if (!snap) {
    return (
      <Center h="100dvh">
        <Loader />
      </Center>
    );
  }
  return (
    <Container size="sm" p="sm" pb={90}>
      <Tabs defaultValue={TABS.includes(hash) ? hash : 'home'} inverted keepMounted={false}>
        <Tabs.Panel value="home">
          <Home snap={snap} open={setSheet} />
        </Tabs.Panel>
        <Tabs.Panel value="automations">
          <Automations snap={snap} />
        </Tabs.Panel>
        <Tabs.Panel value="settings">
          <Settings snap={snap} open={setSheet} />
        </Tabs.Panel>
        <Tabs.List grow style={BAR}>
          {TABS.map((tab) => (
            <Tabs.Tab key={tab} value={tab} py="md" tt="capitalize">
              {tab}
            </Tabs.Tab>
          ))}
        </Tabs.List>
      </Tabs>
      <LightSheet snap={snap} target={sheet} onClose={() => setSheet(null)} />
    </Container>
  );
}
