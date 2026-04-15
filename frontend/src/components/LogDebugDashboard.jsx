import React from "react";

export default function LogDebugDashboard({ datasets, onDatasetClick }) {
  return (
    <div className="dataset-dashboard">
      <div style={{ marginBottom: '2rem' }}>
        <h2 style={{ fontSize: '1.5rem', fontWeight: 700, color: '#fff' }}>Log Debug Center</h2>
        <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
          Real-time accuracy tracking and error management for your datasets.
        </p>
      </div>

      <div className="dashboard-grid">
        {datasets.map((ds) => (
          <div 
            key={ds.id} 
            className={`dataset-card ${ds.status === 'processing' ? 'processing' : ''}`}
            onClick={() => onDatasetClick(ds)}
            style={{ 
              display: 'flex', 
              flexDirection: 'column',
              border: '1px solid rgba(255,255,255,0.05)',
              background: 'rgba(255,255,255,0.02)'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '1rem' }}>
              <h3 style={{ fontSize: '1.1rem', fontWeight: 700, color: '#818cf8' }}>
                {ds.name}
              </h3>
              <div style={{ 
                padding: '4px 8px', borderRadius: '6px', fontSize: '0.65rem', fontWeight: 700,
                background: ds.status === 'processing' ? 'rgba(56, 189, 248, 0.1)' : 'rgba(16, 185, 129, 0.1)',
                color: ds.status === 'processing' ? '#38bdf8' : '#10b981',
                textTransform: 'uppercase'
              }}>
                {ds.status}
              </div>
            </div>

            <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', flex: 1 }}>
              <div style={{ display: 'flex', gap: '8px', marginBottom: '4px' }}>
                <span style={{ opacity: 0.5 }}>Method:</span>
                <span style={{ color: '#fff' }}>{ds.config?.method}</span>
              </div>
              <div style={{ display: 'flex', gap: '8px', marginBottom: '4px' }}>
                <span style={{ opacity: 0.5 }}>Files:</span>
                <span style={{ color: '#fff' }}>{ds.expectedFiles?.length || 0} files</span>
              </div>
            </div>

            <div style={{ 
              marginTop: '1.5rem', paddingTop: '1rem', borderTop: '1px solid rgba(255,255,255,0.05)',
              display: 'flex', justifyContent: 'space-between', alignItems: 'center'
            }}>
              <span style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', opacity: 0.5 }}>
                {new Date(ds.createdAt).toLocaleDateString()}
              </span>
              <span style={{ fontSize: '0.8rem', fontWeight: 600, color: '#818cf8' }}>
                Analytics →
              </span>
            </div>
          </div>
        ))}

        {datasets.length === 0 && (
          <div style={{ 
            gridColumn: '1 / -1', padding: '4rem', textAlign: 'center', 
            background: 'rgba(255,255,255,0.02)', borderRadius: '16px',
            border: '1px dashed rgba(255,255,255,0.1)'
          }}>
            <div style={{ fontSize: '2rem', marginBottom: '1rem' }}>📉</div>
            <div style={{ color: 'var(--text-secondary)' }}>No datasets available for debug. Create one in the "Debug Dataset" tab.</div>
          </div>
        )}
      </div>
    </div>
  );
}
