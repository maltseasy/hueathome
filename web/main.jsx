import '@mantine/core/styles.css';
import '@mantine/notifications/styles.css';
import '@mantine/charts/styles.css';
import './look.css';
import { createTheme, MantineProvider } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { createRoot } from 'react-dom/client';
import { App } from './App.jsx';

// Mantine fills with shade 6 on light and 8 on dark, and steps one darker when pressed.
const amber = '#fff7e6 #ffecc7 #ffdc97 #ffcb63 #ffbc38 #ffb01c #f5a300 #e39200 #ffb01c #e39200'.split(' ');
const dark = '#ececf0 #b4b4bb #85858d #63636b #3f3f46 #33333a #26262b #1a1a1e #131316 #0b0b0d'.split(' ');
const theme = createTheme({
  colors: { amber, dark },
  primaryColor: 'amber',
  autoContrast: true,
  defaultRadius: 0, // square everywhere: the owner's look
  cursorType: 'pointer',
  headings: { fontWeight: '750' },
  components: {
    Switch: { defaultProps: { withThumbIndicator: false, radius: 0 } },
    Chip: { defaultProps: { radius: 0 } },
    ColorSwatch: { defaultProps: { radius: 0 } },
  },
});

createRoot(document.getElementById('root')).render(
  <MantineProvider theme={theme} defaultColorScheme="auto">
    <Notifications position="top-center" />
    <App />
  </MantineProvider>,
);
