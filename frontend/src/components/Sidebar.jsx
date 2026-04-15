export default function Sidebar({ activeTab, onTabChange }) {
  return (
    <div className="sidebar">
      <div style={{ marginBottom: '2.5rem', padding: '0.5rem' }}>
        <h1 style={{ 
          fontSize: '1.25rem', fontWeight: 800, 
          background: 'linear-gradient(to right, #38bdf8, #818cf8)',
          WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent',
          letterSpacing: '0.5px'
        }}>
          DEBUGGER STUDIO
        </h1>
      </div>

      <nav style={{ flex: 1 }}>
        <div 
          className={`nav-item ${activeTab === 'debug' ? 'active' : ''}`}
          onClick={() => onTabChange('debug')}
        >
          <span style={{ fontSize: '1.2rem' }}>📊</span>
          <span>Debug Dataset</span>
        </div>

        <div 
          className={`nav-item ${activeTab === 'log-debug' ? 'active' : ''}`}
          onClick={() => onTabChange('log-debug')}
        >
          <span style={{ fontSize: '1.2rem' }}>📈</span>
          <span>Log Debug</span>
        </div>
        
        <div className="nav-item">
          <span style={{ fontSize: '1.2rem' }}>⚙️</span>
          <span>Settings</span>
        </div>
      </nav>

      <div style={{ 
        padding: '1rem', background: 'rgba(255,255,255,0.03)', 
        borderRadius: '12px', fontSize: '0.75rem', color: 'var(--text-secondary)' 
      }}>
        <div style={{ marginBottom: '0.25rem', fontWeight: 600 }}>System Status</div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <div style={{ width: '6px', height: '6px', borderRadius: '50%', background: 'var(--success-color)' }}></div>
          Backend Online
        </div>
      </div>
    </div>
  )
}
