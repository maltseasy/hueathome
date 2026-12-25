import { Add, ChevronRight } from '@carbon/icons-react';
import {
  Button,
  ContainedList,
  ContainedListItem,
  InlineLoading,
  InlineNotification,
  Layer,
  TextInput,
} from '@carbon/react';
import { useContext, useEffect, useId, useRef, useState } from 'react';
import { alsoDeletes, byDoor, call, count, isLight, isLit, isPresence } from './api.js';
import { Confirm, Offline } from './controls.jsx';
import { doing as humidifierDoing } from './Humidifier.jsx';
import { told, when } from './LightSheet.jsx';
import { cx, glow } from './look.jsx';
import { headline, presenceText } from './Sensor.jsx';
import './settings.scss';

/** A connection's status: how its square shows, the word for it, and the kind of note its message is. */
const STATUS = {
  ok: ['ok', 'Working', 'info'],
  setup: ['warn', 'Needs setting up', 'warning'],
  unreachable: ['error', 'Unreachable', 'error'],
};
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
const top = (device) => !device.parent;

/** What a device is doing now, in words, how that shows, and the colour of its light when it is on. */
function now(device) {
  if (!device.reachable) return ['Unreachable', 'status error'];
  if (device.kind === 'sensor') {
    return [headline(device), device.state.occupied ? 'status ok' : isPresence(device) && 'quiet'];
  }
  if (device.kind === 'humidifier') {
    return isLit(device)
      ? [humidifierDoing(device), 'status', glow([device])['--solid']]
      : [humidifierDoing(device), 'quiet'];
  }
  if (!isLit(device)) return ['Off', 'quiet'];
  const { brightness } = device.state;
  const words = typeof brightness === 'number' ? `On · ${Math.round(brightness)}%` : 'On';
  return [words, 'status', glow([device])['--solid']];
}

/** What something is doing, at the right of its row. */
const Doing = ({ words, look, colour }) => (
  <span className={cx('doing num', look)} style={colour ? { '--colour': colour } : undefined}>
    {words}
  </span>
);

/** A device on one line: its name, room and model, and what it is doing. A tap opens it. */
function DeviceItem({ snap, device, open }) {
  const room = snap.groups.find((group) => group.deviceIds.includes(device.id));
  const [words, look, colour] = now(device);
  return (
    <ContainedListItem onClick={() => open({ device: device.id })}>
      <span className="row">
        <span className="what">
          <span className="name">{device.name}</span>
          <span className="about">
            {[room?.name ?? 'In no room', device.model].filter(Boolean).join(' · ')}
          </span>
        </span>
        <Doing words={words} look={look} colour={colour} />
        <ChevronRight className="go" />
      </span>
    </ContainedListItem>
  );
}

/** An action of a connection: a button, one that asks again, or the fields it needs and a button. */
function Action({ action, fields, setFields, run }) {
  const id = useId();
  const button = action.confirm ? (
    <Confirm armedLabel={action.confirm} onConfirm={() => run(action)}>
      {action.label}
    </Confirm>
  ) : (
    <Button
      kind="tertiary"
      size="md"
      type={action.fields ? 'submit' : 'button'}
      onClick={action.fields ? undefined : () => run(action)}
    >
      {action.label}
    </Button>
  );
  if (!action.fields) return button;
  return (
    <form
      className="ask"
      onSubmit={(event) => {
        event.preventDefault();
        run(action);
      }}
    >
      {action.fields.map((field) => (
        <TextInput
          key={field.name}
          id={`${id}-${field.name}`}
          labelText={field.label}
          type={field.secret ? 'password' : 'text'}
          value={fields[field.name] ?? ''}
          onChange={(event) => setFields({ ...fields, [field.name]: event.currentTarget.value })}
        />
      ))}
      {button}
    </form>
  );
}

/** One connection: whether it works and what it has, each device with its state, and what it can do. */
function Integration({ snap, integration, open }) {
  const [fields, setFields] = useState({});
  const [progress, setProgress] = useState(); // 'active' while an action is on its way, then 'finished'
  const note = useRef(null);
  const run = async (action) => {
    if (progress === 'active') return;
    setProgress('active');
    const done = await call(
      'POST',
      `/integrations/${integration.id}/${action.name}`,
      action.fields ? fields : {},
    );
    if (done && action.fields) setFields({});
    setProgress(done ? 'finished' : undefined);
  };
  // What came of it is the connection's message, where it has one, brought into view; else it is just done,
  // and said to be for a moment: not later, when a message that was there goes.
  useEffect(() => {
    if (progress !== 'finished') return undefined;
    note.current?.scrollIntoView({ block: 'nearest' });
    const timer = setTimeout(() => setProgress(), 5000);
    return () => clearTimeout(timer);
  }, [progress]);
  const devices = snap.devices.filter((device) => device.integration === integration.id && top(device));
  const lights = devices.filter(isLight);
  const sensors = devices.filter((device) => device.kind === 'sensor').length;
  const humidifiers = devices.filter((device) => device.kind === 'humidifier').length;
  const answering = devices.filter((device) => device.reachable).length;
  const [look, word, kind] = STATUS[integration.status];
  const counts = [
    lights.length > 0 && plural(lights.length, 'light'),
    sensors > 0 && plural(sensors, 'sensor'),
    humidifiers > 0 && plural(humidifiers, 'humidifier'),
    devices.length > 0 && (answering === devices.length ? 'all answering' : `${answering} answering`),
    lights.length > 0 && `${lights.filter(isLit).length} on`,
  ].filter(Boolean);
  return (
    <Layer withBackground className="block">
      <ContainedList
        label={
          <>
            <h3>{integration.name}</h3>
            <p className="counts">
              {counts.join(' · ') || (integration.id === 'claude' ? 'Writes scenes' : 'No devices yet')}
            </p>
          </>
        }
        action={<span className={cx('status', look)}>{word}</span>}
      >
        {integration.message && (
          <ContainedListItem className="note">
            <div ref={note}>
              <InlineNotification kind={kind} lowContrast hideCloseButton subtitle={integration.message} />
            </div>
          </ContainedListItem>
        )}
        {devices.map((device) => (
          <DeviceItem key={device.id} snap={snap} device={device} open={open} />
        ))}
      </ContainedList>
      {(integration.actions.length > 0 || progress) && (
        <div className="actions">
          {integration.actions.map((action) => (
            <Action key={action.name} action={action} fields={fields} setFields={setFields} run={run} />
          ))}
          {progress === 'active' && <InlineLoading description="Working…" />}
          {progress === 'finished' && !integration.message && (
            <InlineLoading status="finished" description="Done" />
          )}
        </div>
      )}
    </Layer>
  );
}

/** A room on one line: its lights, its presence rule and how many lights are on; a tap opens it. */
function RoomItem({ snap, room, open }) {
  const inside = snap.devices.filter((device) => room.deviceIds.includes(device.id));
  const lights = inside.filter(isLight);
  const watched = inside.some(isPresence);
  return (
    <ContainedListItem
      className="room"
      onClick={() => open({ group: room.id })}
      action={
        <Confirm
          size="sm"
          kind="danger--ghost"
          armedLabel={alsoDeletes(snap.automations, [room.id])}
          onConfirm={() => call('DELETE', `/groups/${room.id}`)}
        >
          Delete room
        </Confirm>
      }
    >
      <span className="row">
        <span className="what">
          <span className="name">{room.name}</span>
          <span className="about">{lights.map((light) => light.name).join(', ') || count(lights)}</span>
          {watched && (
            <span className="about">Sensor: {presenceText(room.presence, byDoor(room, inside))}</span>
          )}
        </span>
        {lights.length > 0 && (
          <Doing
            words={count(lights)}
            look={lights.some(isLit) ? 'status' : 'quiet'}
            colour={glow(lights)['--solid']}
          />
        )}
      </span>
    </ContainedListItem>
  );
}

/** The latest ten things that happened anywhere at home, asked for on opening Settings and again when a lost
 *  server is back; "Show more": fifty. */
function Recent({ snap }) {
  const [past, setPast] = useState(); // { rows, history }
  // A lamp that stops answering is an entry for it and one for each part, which are not shown: ask for enough
  // to have `rows` without those.
  const ask = (rows) =>
    call('GET', `/history?limit=${rows * 4}`).then((answer) => answer && setPast({ rows, ...answer }));
  const offline = useContext(Offline);
  useEffect(() => {
    if (!offline) ask(past?.rows ?? 10);
  }, [offline]);
  // "Show more" goes once it has brought more: if it had the keyboard, the first of the new rows takes it.
  const further = useRef(null);
  useEffect(() => {
    if (past?.rows === 50 && document.activeElement === document.body)
      further.current?.focus({ preventScroll: true });
  }, [past?.rows]);
  const devices = new Map(snap.devices.map((device) => [device.id, device]));
  // A lamp's parts stop and start answering only with it: that is said once, as in its own History.
  const entries = past?.history.filter(
    ({ device, what }) => !((what === 'away' || what === 'back') && devices.get(device)?.parent),
  );
  return (
    <Layer withBackground className="block recent">
      <ContainedList aria-label="Recent activity">
        {entries?.slice(0, past.rows).map((entry, n) => {
          const device = devices.get(entry.device);
          return (
            <ContainedListItem key={`${entry.at}-${n}`}>
              <span className="row" ref={n === 10 ? further : null} tabIndex={n === 10 ? -1 : undefined}>
                <span className="what">
                  <span className="name">{device?.name ?? 'A removed device'}</span>
                  <span className="about">
                    {entry.set?.color && !entry.set.kelvin && (
                      <span className="dot" style={{ '--swatch': entry.set.color }} />
                    )}
                    {told(entry, device?.capabilities ?? {})}
                  </span>
                </span>
                <span className="doing quiet num">{when(entry.at)}</span>
              </span>
            </ContainedListItem>
          );
        })}
        {entries?.length === 0 && (
          <ContainedListItem>
            <span className="quiet">Nothing yet</span>
          </ContainedListItem>
        )}
      </ContainedList>
      {/* More were fetched than are shown, or the fetch came back full: there may be older ones. */}
      {past?.rows === 10 && (entries.length > 10 || past.history.length === 4 * past.rows) && (
        <div className="actions">
          <Button kind="tertiary" size="md" onClick={() => ask(50)}>
            Show more
          </Button>
        </div>
      )}
    </Layer>
  );
}

/** The connections with what each has and its state, the rooms, this server, and what happened lately. */
export function Settings({ snap, open }) {
  const id = useId();
  const [name, setName] = useState('');
  const field = useRef(null);
  // The new room opens, to put its lights in it.
  const add = () =>
    call('POST', '/groups', { name: name.trim() }).then((room) => {
      if (!room) return;
      setName('');
      open({ group: room.id }, field.current);
    });
  const devices = snap.devices.filter(top);
  const away = devices.filter((device) => !device.reachable).length;
  const facts = [
    ['Version', snap.home.version],
    ['Devices', devices.length],
    ['Rooms', snap.groups.length],
    ['Automations', snap.automations.length],
    ['Unreachable', away || 'None'],
  ];
  return (
    <div className="narrow settings">
      <div className="page-head">
        <h1>Settings</h1>
      </div>

      <div className="section-head">
        <h2>Connections</h2>
      </div>
      {snap.integrations.map((integration) => (
        <Integration key={integration.id} snap={snap} integration={integration} open={open} />
      ))}

      <div className="section-head">
        <h2>Rooms</h2>
      </div>
      <Layer withBackground className="block">
        <ContainedList aria-label="Rooms">
          {snap.groups.map((room) => (
            <RoomItem key={room.id} snap={snap} room={room} open={open} />
          ))}
        </ContainedList>
        <form
          className="actions"
          onSubmit={(event) => {
            event.preventDefault();
            if (name.trim()) add();
          }}
        >
          <TextInput
            id={id}
            ref={field}
            labelText="New room"
            maxLength={32}
            value={name}
            onChange={(event) => setName(event.currentTarget.value)}
          />
          <Button type="submit" size="md" renderIcon={Add} disabled={!name.trim()}>
            Add room
          </Button>
        </form>
      </Layer>

      <div className="section-head">
        <h2>This server</h2>
      </div>
      <Layer withBackground className="block">
        <ContainedList aria-label="This server">
          {facts.map(([label, value]) => (
            <ContainedListItem key={label}>
              <span className="fact">
                <span className="quiet">{label}</span>
                <span className="num">{value}</span>
              </span>
            </ContainedListItem>
          ))}
        </ContainedList>
      </Layer>

      <div className="section-head">
        <h2>Recent activity</h2>
      </div>
      <Recent snap={snap} />
    </div>
  );
}
