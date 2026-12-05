// How two Changes for one light become one when they meet before either is sent. The server's
// mergeChange (src/change.js) and the page's copy must both pass every case.

export const MERGE_CASES = [
  {
    name: 'the newer value of a key wins',
    older: { brightness: 20 },
    newer: { brightness: 80 },
    merged: { brightness: 80 },
  },
  {
    name: 'keys only the older one names are kept',
    older: { on: true, brightness: 20 },
    newer: { brightness: 80 },
    merged: { on: true, brightness: 80 },
  },
  {
    name: 'a newer colour source drops the older one',
    older: { on: true, kelvin: 2700 },
    newer: { color: '#ff0000' },
    merged: { on: true, color: '#ff0000' },
  },
  {
    name: 'a newer gradient drops the older colour, effect and gradient style',
    older: { color: '#ff0000', effect: 'candle', gradientStyle: 'mirror' },
    newer: { gradient: ['#ff0000', '#0000ff'] },
    merged: { gradient: ['#ff0000', '#0000ff'] },
  },
  {
    name: 'a change without a colour source keeps the older one',
    older: { color: '#ff0000' },
    newer: { brightness: 50 },
    merged: { color: '#ff0000', brightness: 50 },
  },
  {
    name: 'ending an effect is not a colour source',
    older: { color: '#ff0000' },
    newer: { effect: 'none' },
    merged: { color: '#ff0000', effect: 'none' },
  },
  {
    name: 'transitionMs is the newer one, or absent',
    older: { brightness: 20, transitionMs: 2000 },
    newer: { brightness: 80 },
    merged: { brightness: 80 },
  },
  {
    name: 'the newer transitionMs is kept',
    older: { brightness: 20, transitionMs: 2000 },
    newer: { on: false, transitionMs: 500 },
    merged: { brightness: 20, on: false, transitionMs: 500 },
  },
];
