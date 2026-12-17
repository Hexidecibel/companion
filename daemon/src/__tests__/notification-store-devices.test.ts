import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { NotificationStore } from '../notification-store';

function tmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'companion-notif-store-'));
}

function writeState(dir: string, state: unknown): void {
  fs.writeFileSync(path.join(dir, 'notification-state.json'), JSON.stringify(state));
}

function readState(dir: string): any {
  return JSON.parse(fs.readFileSync(path.join(dir, 'notification-state.json'), 'utf-8'));
}

describe('NotificationStore devices', () => {
  let dir: string;
  beforeEach(() => {
    dir = tmpDir();
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('keeps only the newest deviceId when the same token registers again', () => {
    const store = new NotificationStore(dir);
    store.setDevice({ token: 'tok-A', deviceId: 'phone-1', registeredAt: 1, lastSeen: 1 });
    store.setDevice({ token: 'tok-B', deviceId: 'web-1', registeredAt: 2, lastSeen: 2 });
    store.setDevice({ token: 'tok-A', deviceId: 'phone-2', registeredAt: 3, lastSeen: 3 });
    const ids = store
      .getDevices()
      .map((d) => d.deviceId)
      .sort();
    expect(ids).toEqual(['phone-2', 'web-1']);
    store.flush();
  });

  it('collapses duplicate tokens already on disk at load (newest registration wins)', () => {
    writeState(dir, {
      escalation: { pushDelaySeconds: 45, rateLimitSeconds: 60 },
      devices: [
        { token: 'tok-A', deviceId: 'android-1', registeredAt: 100, lastSeen: 100 },
        { token: 'tok-A', deviceId: 'android-3', registeredAt: 300, lastSeen: 300 },
        { token: 'tok-A', deviceId: 'android-2', registeredAt: 200, lastSeen: 200 },
        { token: 'tok-B', deviceId: 'web-1', registeredAt: 50, lastSeen: 50 },
      ],
      mutedSessions: [],
    });
    const store = new NotificationStore(dir);
    const ids = store
      .getDevices()
      .map((d) => d.deviceId)
      .sort();
    expect(ids).toEqual(['android-3', 'web-1']);
    store.flush();
    // The collapsed list is written back right away.
    expect(
      readState(dir)
        .devices.map((d: { deviceId: string }) => d.deviceId)
        .sort()
    ).toEqual(['android-3', 'web-1']);
  });

  it('writes history and state only under its own directory', () => {
    const store = new NotificationStore(dir);
    store.addHistoryEntry({
      eventType: 'waiting_for_input',
      sessionId: 's',
      sessionName: 's',
      preview: 'p',
      tier: 'browser',
      acknowledged: false,
    });
    store.flush();
    expect(fs.existsSync(path.join(dir, 'notification-history.json'))).toBe(true);
  });

  it('migrates the old escalation timings once (push delay 0 -> 45 s, rate limit capped at 60 s)', () => {
    writeState(dir, {
      escalation: { pushDelaySeconds: 0, rateLimitSeconds: 300 },
      devices: [],
      mutedSessions: [],
    });
    const store = new NotificationStore(dir);
    expect(store.getEscalation()).toMatchObject({
      pushDelaySeconds: 45,
      rateLimitSeconds: 60,
      pushOnDone: false,
    });
    expect(store.getEscalation().events.needs_input).toBe(true);
    store.flush();
    expect(readState(dir).schemaVersion).toBeGreaterThanOrEqual(2);
    // Once migrated, a deliberate 0 s delay stays.
    store.setEscalation({ pushDelaySeconds: 0 });
    store.flush();
    expect(new NotificationStore(dir).getEscalation().pushDelaySeconds).toBe(0);
  });
});

describe('NotificationStore session bells', () => {
  let dir: string;
  beforeEach(() => {
    dir = tmpDir();
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('migrates muted sessions to bell off (schema v3) and keeps the legacy list in sync', () => {
    writeState(dir, {
      schemaVersion: 2,
      escalation: { pushDelaySeconds: 45, rateLimitSeconds: 60 },
      devices: [],
      mutedSessions: ['quiet'],
    });
    const store = new NotificationStore(dir);
    expect(store.getSessionBell('quiet')).toEqual({ mode: 'off' });
    expect(store.getSessionBell('other')).toEqual({ mode: 'auto' });
    expect(store.isSessionMuted('quiet')).toBe(true);
    store.flush();
    const state = readState(dir);
    expect(state.schemaVersion).toBe(3);
    expect(state.sessionBells).toEqual({ quiet: { mode: 'off' } });
    expect(state.mutedSessions).toEqual(['quiet']);
  });

  it('arms auto bells, persists them while armed, and maps the legacy mute API', () => {
    const store = new NotificationStore(dir);
    const until = Date.now() + 60_000;
    expect(store.armSessionBell('s1', until)).toEqual({ mode: 'auto', armedUntil: until });
    store.setSessionBell('s2', 'on');
    store.setSessionMuted('s3', true);
    expect(store.getMutedSessions()).toEqual(['s3']);
    store.setSessionMuted('s3', false);
    expect(store.getSessionBell('s3')).toEqual({ mode: 'auto' });
    // An expired arm window is not persisted.
    store.armSessionBell('old', Date.now() - 1);
    store.flush();
    const reloaded = new NotificationStore(dir);
    expect(reloaded.getSessionBells()).toEqual({
      s1: { mode: 'auto', armedUntil: until },
      s2: { mode: 'on' },
    });
    // Switching an armed session to auto keeps its window.
    reloaded.setSessionBell('s1', 'on');
    expect(reloaded.setSessionBell('s1', 'auto')).toEqual({ mode: 'auto', armedUntil: until });
    reloaded.flush();
  });

  it('defaults the auto window to 120 minutes and accepts updates', () => {
    const store = new NotificationStore(dir);
    expect(store.getEscalation().bellAutoWindowMinutes).toBe(120);
    expect(store.setEscalation({ bellAutoWindowMinutes: 30 }).bellAutoWindowMinutes).toBe(30);
    store.flush();
  });

  it('round-trips the push token type / APNs env and patches a device', () => {
    const store = new NotificationStore(dir);
    store.setDevice({
      token: 'ab'.repeat(32),
      deviceId: 'ipad',
      registeredAt: 1,
      lastSeen: 1,
      tokenType: 'apns',
      apnsEnv: 'production',
      platform: 'ios',
    });
    expect(store.updateDevice('ipad', { apnsEnv: 'sandbox' })).toBe(true);
    expect(store.updateDevice('nope', { apnsEnv: 'sandbox' })).toBe(false);
    store.flush();
    const reloaded = new NotificationStore(dir);
    expect(reloaded.getDevice('ipad')).toMatchObject({
      tokenType: 'apns',
      apnsEnv: 'sandbox',
      platform: 'ios',
    });
    reloaded.flush();
  });
});
