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
});
