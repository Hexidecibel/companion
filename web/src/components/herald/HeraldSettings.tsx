import { useHeraldUi } from '../../context/HeraldContext';
import { eventBus } from '../../utils/eventBus';

/** Settings > Herald: optional, so this is where it is turned on, changed or turned off per server. */
export function HeraldSettings({ servers }: { servers: Array<{ serverId: string; serverName: string }> }) {
  const { hostId, off, setHostId } = useHeraldUi();
  return (
    <section className="settings-section">
      <h3 className="settings-section-title">Herald</h3>
      {servers.map(({ serverId, serverName }) => {
        const here = serverId === hostId;
        return (
          <div key={serverId} className="settings-card settings-card-row">
            <div className="settings-card-row-info">
              <span className="settings-card-label">{serverName}</span>
              {here && <span className="settings-card-detail">{off ? 'Off' : 'On, used by this device'}</span>}
            </div>
            {!here && (
              <button className="settings-action-btn" onClick={() => setHostId(serverId)}>
                Use on this device
              </button>
            )}
            <button className="settings-action-btn" onClick={() => eventBus.emit('open-setup', { serverId, step: 'herald' })}>
              {here && !off ? 'Change' : 'Set up'}
            </button>
          </div>
        );
      })}
      <div className="settings-card-detail">
        An optional assistant for all your sessions, by text or voice. It needs a Claude API key or a local model.
      </div>
    </section>
  );
}
