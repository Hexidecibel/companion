import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const snapshot = { serverId: 's', serverName: 'Studio', state: { status: 'connected' }, gitEnabled: true };
vi.mock('../../services/ConnectionManager', () => ({ connectionManager: { getSnapshots: () => [snapshot], onChange: () => () => {}, connectAll: () => {} } }));

import { ConnectionProvider, useConnectionContext } from '../ConnectionContext';

function Probe() {
  const { snapshots, connectedCount } = useConnectionContext();
  return <span>{snapshots.map((s) => s.serverName).join()} {connectedCount}</span>;
}

describe('ConnectionProvider', () => {
  it('knows the connections that are there already when it is mounted again (Try Again on the error page)', () => {
    render(<ConnectionProvider><Probe /></ConnectionProvider>);
    expect(screen.getByText('Studio 1')).toBeTruthy();
  });
});
